# Attach a dedicated helper environment to keep functions off .GlobalEnv
if (!is.element("MetadataPublisher", search())) {
    attach(NULL, name = "MetadataPublisher")
}

env <- as.environment("MetadataPublisher")

env$undot_element_names <- function(el) {
    # xml2::as_list() produces unique names like `catgry`, `catgry.1`, `catgry.2`, ...
    # DDIwR expects repeated children to share the same base name so indexChildren/getChildren work.
    if (is.null(el) || !is.list(el)) {
        return(el)
    }
    nms <- names(el)
    if (!is.null(nms) && length(nms) > 0) {
        base <- sub("\\.\\d+$", "", nms, perl = TRUE)
        names(el) <- base
        attrbs <- attributes(el)
        if (!is.null(attrbs)) {
            attrbs$names <- base
            attributes(el) <- attrbs
        }
    }
    for (i in seq_along(el)) {
        if (is.list(el[[i]])) {
            el[[i]] <- undot_element_names(el[[i]])
        }
    }
    el
}

env$keep_attributes <- function(x) {
    # if it's a list or atomic with attributes
    attrs <- attributes(x)
    if (!is.null(attrs)) {
        # remove names that cause circularity
        attrs <- attrs[setdiff(names(attrs), c("names", "class"))]
    }

    if (is.list(x)) {
        # recurse into list children
        x <- lapply(x, keep_attributes)
        nms <- names(x)
        names(x)[nms == ""] <- "value"
        if (length(attrs)) {
            x$.attributes <- attrs
        }
        # Drop empty value nodes (attributes-only)
        if (length(x) == 0) {
            return(list(.attributes = attrs))
        }
        return(x)
    }

    # atomic value
    if (length(attrs)) {
        return(list(value = x, .attributes = attrs))
    }

    return(x)
}

# Normalize a codebook-like nested list into an explicit children-array shape
# Output node shape:
#   list(
#     name = <element name>,
#     attributes = list(...)?,
#     value = <string>? ,
#     children = list(childNode, ...)?
#   )

env$normalize_element <- function(name, x) {
    # Extract and drop meta
    attrs <- NULL
    if (is.list(x)) {
        if (!is.null(x$.attributes)) {
            attrs <- x$.attributes;
            x$.attributes <- NULL
        }

        if (!is.null(x$.extra)) {
            x$.extra <- NULL
        }
    }

    node <- list(name = name)
    if (!is.null(attrs)) {
        node$attributes <- attrs
    }

    if (is.list(x)) {
        # Treat `value` as element content, not as a child node.
        if (!is.null(x$value)) {
            if (is.atomic(x$value) && length(x$value) == 1) {
                node$value <- x$value
            } else if (is.atomic(x$value) && length(x$value) > 1) {
                node$value <- paste(as.character(x$value), collapse = "\n")
            }
        }

        # Leaf if x is a list with only `value` (after meta removed)
        nn <- names(x)
        non_meta <- setdiff(nn, c("value"))
        if (length(non_meta) == 0 && is.element("value", nn)) {
            return(node)
        }

        # Otherwise, treat remaining entries as children
        node$children <- normalize_children(x)
        return(node)
    }

    # Fallback: atomic
    node$value <- x
    node
}

env$normalize_children <- function(x) {
    if (!is.list(x)) {
        return(list())
    }
    keys <- names(x)
    # Remove meta keys
    keys <- keys[!(is.element(keys, c(".attributes", ".extra", "value")))]
    out <- list()
    used <- rep(FALSE, length(keys))

    # Helper to escape regex
    esc <- function(s) gsub("([.^$|()*+?{}\\[\\]\\\\])", "\\\\\\1", s, perl = TRUE)

    for (i in seq_along(keys)) {
        if (used[i]) {
            next
        }
        k <- keys[i]
        base <- sub("\\.\\d+$", "", k, perl = TRUE)
        # all keys with same base or base.N
        rx <- paste0("^", esc(base), "(\\\\.\\\\d+)?$")
        idx <- which(grepl(rx, keys, perl = TRUE))
        used[idx] <- TRUE
        for (j in idx) {
            child_name <- base
            child_val <- x[[ j ]]
            out[[length(out) + 1]] <- normalize_element(child_name, child_val)
        }
    }

    return(out)
}

env$normalize_codebook <- function(cb) {
    # cb is expected from keep_attributes(codeBook)
    cb <- keep_attributes(cb)
    attrs <- NULL
    extra <- NULL

    if (is.list(cb) && !is.null(cb$.attributes)) {
        attrs <- cb$.attributes
        cb$.attributes <- NULL
    }

    if (is.list(cb) && !is.null(cb$.extra)) {
        extra <- cb$.extra
        cb$.extra <- NULL
    }

    node <- list(name = "codeBook")

    if (!is.null(extra)) {
        node$dataset_missing <- isTRUE(extra$dataset_missing)
    }

    if (!is.null(attrs)) {
        node$attributes <- attrs
    }

    node$children <- normalize_children(cb)
    return(node)
}

env$mp_debug_log <- function(...) {
    # Lightweight append-only debug logger for hard-to-reproduce XML transform issues.
    # Writes to tempdir() so users can inspect without polluting project files.
    tc <- admisc::tryCatchWEM({
        log_path <- file.path(path.expand("~"), "MetadataPublisher-doc-debug.log")
        msg <- paste0(format(Sys.time(), "%Y-%m-%d %H:%M:%S"), " | ", paste(..., collapse = ""))
        cat(msg, "\n", file = log_path, append = TRUE)
        invisible(log_path)
    }, capture = TRUE)
    invisible(NULL)
}

env$set_dataset_origin <- function(origin = "unknown") {
    mp_env <- as.environment("MetadataPublisher")
    o <- tolower(trimws(as.character(origin)[1]))
    if (!nzchar(o)) o <- "unknown"
    if (!o %in% c("xml", "foreign", "unknown")) o <- "unknown"
    assign("dataset_origin", o, envir = mp_env)
    invisible(TRUE)
}

env$get_dataset_origin <- function() {
    mp_env <- as.environment("MetadataPublisher")
    if (!exists("dataset_origin", envir = mp_env, inherits = FALSE)) return("unknown")
    o <- tolower(trimws(as.character(get("dataset_origin", envir = mp_env, inherits = FALSE))[1]))
    if (!nzchar(o)) return("unknown")
    if (!o %in% c("xml", "foreign", "unknown")) return("unknown")
    o
}

env$apply_cmd <- function(cmd_json) {
    if (
        missing(cmd_json) ||
        is.null(cmd_json) ||
        !is.character(cmd_json)
    ) {
        admisc::stopError("Command JSON is missing.")
    }

    mp_env <- as.environment("MetadataPublisher")
    if (!exists("codeBook", envir = mp_env, inherits = FALSE)) {
        admisc::stopError("No codeBook loaded.")
    }

    # Work on a local copy and re-assign into mp_env at the end.
    codeBook <- get("codeBook", envir = mp_env, inherits = FALSE)

    `%||%` <- function(a, b) {
        if (!is.null(a)) {
            a
        } else {
            b
        }
    }

    parse_segment <- function(s) {
        m <- regexec("^([^\\[]+)(\\[(\\d+)\\])?$", s)
        r <- regmatches(s, m)[[1]]
        if (length(r) == 0) {
            return(NULL)
        }
        name <- r[2]
        idx <- NA_integer_
        if (length(r) >= 4 && nchar(r[4]) > 0) {
            idx <- as.integer(r[4])
        }
        list(name = name, index = idx)
    }

    # DDIwR stores repeated children as unique names like `catgry`, `catgry.1`, `catgry.2`, ...
    # DDIwR::indexChildren() matches exact names only, so for xpath segments with indexes (catgry[4])
    # we must match by the base name.
    index_children_positions <- function(element, child_name) {
        if (is.null(element) || !is.list(element)) {
            return(numeric(0))
        }
        nms <- names(element)
        if (is.null(nms) || length(nms) == 0) {
            return(numeric(0))
        }
        base <- sub("\\.\\d+$", "", nms, perl = TRUE)
        which(base == child_name)
    }

    resolve_path <- function(root, xpath) {
        segs <- unlist(strsplit(xpath, split = "/"))
        segs <- segs[nzchar(segs)]
        if (length(segs) == 0) {
            admisc::stopError("Argument 'xpath' is empty.")
        }

        if (identical(segs[1], root$.extra$name)) {
            segs <- segs[-1]
        }

        current <- root
        full <- root$.extra$name
        stack <- list()

        for (seg in segs) {
            info <- parse_segment(seg)
            if (is.null(info) || is.na(info$name)) {
                admisc::stopError("Invalid xpath segment.")
            }
            positions <- index_children_positions(current, info$name)
            if (length(positions) == 0) {
                admisc::stopError("No such child element in xpath.")
            }
            idx <- info$index
            if (is.na(idx)) {
                # Default to the first matching element
                idx <- 1L
            }
            if (idx < 1 || idx > length(positions)) {
                admisc::stopError("Index out of range in path.")
            }
            slot <- positions[idx]
            stack[[length(stack) + 1]] <- list(parent = current, slot = slot)
            current <- current[[slot]]
            current$.extra$index <- idx
            full <- paste0(full, "/", info$name, "[", idx, "]")
        }

        list(node = current, canonical = full, stack = stack)
    }

    build_element <- function(node) {
        if (is.null(node) || !is.list(node)) {
            admisc::stopError("Child element should be an object.")
        }
        name <- node$name
        if (is.null(name) || !is.character(name) || length(name) != 1) {
            admisc::stopError("Child element name is missing.")
        }
        name <- trimws(as.character(name)[1])
        if (!nzchar(name)) {
            admisc::stopError("Child element name is empty.")
        }
        attrs <- node$attrs
        if (is.list(attrs) && !is.atomic(attrs)) {
            attrs <- unlist(attrs, recursive = FALSE, use.names = TRUE)
        }
        if (!is.null(attrs) && !is.atomic(attrs)) {
            admisc::stopError("Child attributes should be a named vector.")
        }
        value <- node$value
        children <- node$children
        el <- DDIwR::makeElement(name, content = value, attributes = attrs)
        if (!is.null(children) && is.list(children)) {
            ch <- lapply(children, build_element)
            el <- DDIwR::addChildren(ch, to = el, overwrite = FALSE)
        }
        return(el)
    }

    append_child_unchecked <- function(parent, child) {
        if (is.null(parent) || !is.list(parent)) {
            admisc::stopError("Invalid parent element.")
        }
        idx <- length(parent) + 1
        parent[[idx]] <- child
        # Keep list slot names aligned with element names; unnamed slots serialize as <>...</>.
        nm <- NULL
        tc_nm <- admisc::tryCatchWEM(nm <- child$.extra$name, capture = TRUE)
        if (!is.null(tc_nm$error) || is.null(nm) || !is.character(nm) || length(nm) != 1 || !nzchar(trimws(nm))) {
            nm <- "node"
        }
        nms <- names(parent)
        if (is.null(nms) || length(nms) < idx) {
            nms <- c(nms, rep("", idx - length(nms)))
        }
        nms[idx] <- as.character(nm)[1]
        names(parent) <- nms
        attrbs <- attributes(parent)
        attrbs$names <- names(parent)
        attributes(parent) <- attrbs
        parent
    }

    child_coexistence_allowed <- function(parent, child_name) {
        if (
            is.null(parent) ||
            !is.list(parent) ||
            is.null(parent$.extra) ||
            is.null(parent$.extra$name) ||
            is.null(child_name) ||
            !is.character(child_name) ||
            length(child_name) != 1
        ) {
            return(FALSE)
        }

        parent_name <- as.character(parent$.extra$name)[1]
        DDIC <- get("DDIC", envir = DDIwR::getEnv())
        if (!is.list(DDIC) || is.null(DDIC[[parent_name]])) {
            return(FALSE)
        }
        spec <- DDIC[[parent_name]]
        lineages <- spec$children
        if (is.null(lineages) || length(lineages) == 0) {
            return(FALSE)
        }

        # Existing direct child names (without DDIwR uniqueness suffixes).
        nms <- names(parent)
        if (is.null(nms)) {
            existing <- character()
        } else {
            existing <- sub("\\.\\d+$", "", nms, perl = TRUE)
            existing <- existing[!grepl("^\\.", existing)]
            existing <- existing[nzchar(existing)]
        }

        required <- unique(c(existing, as.character(child_name)[1]))
        required <- required[nzchar(required)]
        if (length(required) == 0) {
            return(FALSE)
        }

        # Coexistence is allowed if at least one lineage contains all required names.
        for (lin in lineages) {
            if (is.null(lin)) {
                next
            }
            ln <- unique(as.character(unlist(lin, use.names = FALSE)))
            if (all(required %in% ln)) {
                return(TRUE)
            }
        }

        FALSE
    }

    update_root <- function(resolved, updated_node) {
        if (is.null(resolved) || !is.list(resolved)) {
            admisc::stopError("Invalid resolved path.")
        }
        stack <- resolved$stack
        if (is.null(stack) || length(stack) == 0) {
            return(updated_node)
        }
        updated <- updated_node
        for (i in seq(length(stack), 1)) {
            entry <- stack[[i]]
            parent <- entry$parent
            slot <- entry$slot
            parent[[slot]] <- updated
            attrbs <- attributes(parent)
            attrbs$names <- names(parent)
            attributes(parent) <- attrbs
            updated <- parent
        }
        updated
    }

    apply_one <- function(cmd) {
        op <- cmd$op %||% cmd$fn
        if (is.null(op) || !is.character(op) || length(op) != 1) {
            admisc::stopError("Command op is missing.")
        }

        xpath <- cmd$xpath %||% cmd$path
        value <- cmd$value
        attrs <- cmd$attrs
        if (is.list(attrs) && !is.atomic(attrs)) {
            attrs <- unlist(attrs, recursive = FALSE, use.names = TRUE)
        }
        with <- cmd$with
        child <- cmd$child
        from <- cmd$from
        to <- cmd$to

        if (identical(op, "makePath")) {
            codeBook <<- DDIwR::makePath(xpath, from = codeBook, overwrite = FALSE)
            return(NULL)
        }

        if (identical(op, "moveChild")) {
            if (is.null(xpath) || !is.character(xpath) || length(xpath) != 1) {
                admisc::stopError("Command xpath is missing.")
            }
            if (is.null(to) || !is.atomic(to) || length(to) != 1) {
                admisc::stopError("Target position is missing for moveChild.")
            }
            target <- as.integer(to)
            if (is.na(target)) {
                admisc::stopError("Target position is invalid for moveChild.")
            }
            segs <- unlist(strsplit(xpath, split = "/"))
            segs <- segs[nzchar(segs)]
            if (length(segs) < 2) {
                admisc::stopError("Argument 'xpath' should include a root and a child.")
            }
            last <- segs[length(segs)]
            info <- parse_segment(last)
            if (is.null(info) || is.null(info$name)) {
                admisc::stopError("Invalid xpath segment for moveChild.")
            }
            if (is.na(info$index)) {
                admisc::stopError("Missing index for moveChild xpath segment.")
            }
            parent_path <- paste(segs[-length(segs)], collapse = "/")
            parent_res <- resolve_path(codeBook, parent_path)
            parent <- parent_res$node
            positions <- index_children_positions(parent, info$name)
            if (length(positions) == 0) {
                admisc::stopError("No such child element in xpath.")
            }
            if (info$index < 1 || info$index > length(positions)) {
                admisc::stopError("Index out of range for moveChild.")
            }
            if (target < 1 || target > length(positions)) {
                admisc::stopError("Target position out of range for moveChild.")
            }
            if (target != info$index) {
                group <- parent[positions]
                moved <- group[[info$index]]
                group[[info$index]] <- NULL
                if (target == 1) {
                    group <- c(list(moved), group)
                } else if (target > length(group)) {
                    group <- c(group, list(moved))
                } else {
                    group <- append(group, list(moved), after = target - 1)
                }
                for (k in seq_along(positions)) {
                    parent[[positions[k]]] <- group[[k]]
                }
                attrbs <- attributes(parent)
                attrbs$names <- names(parent)
                attributes(parent) <- attrbs
                codeBook <<- update_root(parent_res, parent)
            }
            return(NULL)
        }

        if (identical(op, "replaceChild")) {
            target <- with %||% child
            el <- build_element(target)
            resolved <- resolve_path(codeBook, xpath)
            codeBook <<- update_root(resolved, el)
            return(NULL)
        }

        if (is.null(xpath) || !is.character(xpath) || length(xpath) != 1) {
            admisc::stopError("Command xpath is missing.")
        }

        resolved <- resolve_path(codeBook, xpath)
        node <- resolved$node

        if (identical(op, "addChildren")) {
            target <- with %||% child %||% value
            el <- build_element(target)
            parent <- node
            tc_add <- admisc::tryCatchWEM(
                parent <- DDIwR::addChildren(el, to = parent, overwrite = FALSE),
                capture = TRUE
            )
            if (!is.null(tc_add$error)) {
                child_name <- NULL
                if (is.list(target) && !is.null(target$name)) {
                    child_name <- as.character(target$name)[1]
                }
                msg <- as.character(tc_add$error)[1]
                is_choice_error <- grepl("Choice restriction", msg, ignore.case = TRUE)
                if (
                    is_choice_error &&
                    !is.null(child_name) &&
                    child_coexistence_allowed(parent, child_name)
                ) {
                    parent <- append_child_unchecked(parent, el)
                } else {
                    admisc::stopError(msg)
                }
            }
            codeBook <<- update_root(resolved, parent)
            return(NULL)
        }

        if (identical(op, "removeChildren")) {
            # if xpath points to a specific child, remove only that one
            segs <- unlist(strsplit(xpath, split = "/"))
            segs <- segs[nzchar(segs)]
            last <- segs[length(segs)]
            info <- parse_segment(last)
            if (!is.null(info) && !is.na(info$index)) {
                parent_path <- paste(segs[-length(segs)], collapse = "/")
                parent_res <- resolve_path(codeBook, parent_path)
                parent <- parent_res$node
                positions <- index_children_positions(parent, info$name)
                if (info$index < 1 || info$index > length(positions)) {
                    admisc::stopError("Index out of range for removeChildren.")
                }
                parent[[positions[info$index]]] <- NULL
                attrbs <- attributes(parent)
                attrbs$names <- names(parent)
                attributes(parent) <- attrbs
                codeBook <<- update_root(parent_res, parent)
            } else {
                if (is.null(info) || is.null(info$name)) {
                    admisc::stopError("Child name is missing for removeChildren.")
                }
                parent <- node
                parent <- DDIwR::removeChildren(info$name, from = parent, overwrite = FALSE)
                codeBook <<- update_root(resolved, parent)
            }
            return(NULL)
        }

        if (identical(op, "addAttributes")) {
            if (is.null(attrs)) {
                admisc::stopError("Attributes are missing.")
            }
            updated <- DDIwR::addAttributes(attrs, to = node, overwrite = FALSE)
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "changeAttributes")) {
            if (is.null(attrs)) {
                admisc::stopError("Attributes are missing.")
            }
            updated <- DDIwR::changeAttributes(attrs, from = node, overwrite = FALSE)
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "removeAttributes")) {
            if (is.null(attrs)) {
                admisc::stopError("Attributes are missing.")
            }
            if (!is.null(names(attrs))) {
                attrs <- names(attrs)
            }
            updated <- DDIwR::removeAttributes(attrs, from = node, overwrite = FALSE)
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "addContent")) {
            updated <- DDIwR::addContent(value, to = node, overwrite = FALSE)
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "changeContent")) {
            # DDIwR DDIwR::changeContent() fails when the element has no existing text node.
            # This happens for newly-created elements (e.g. var/catgry/catValu, var/catgry/labl)
            # that exist in the tree but don't yet have content.
            updated <- NULL
            tc2 <- admisc::tryCatchWEM(updated <- DDIwR::changeContent(value, to = node, overwrite = FALSE))
            if (!is.null(tc2$error)) {
                msg <- as.character(tc2$error)[1]
                if (grepl("does not have a content to change", msg, ignore.case = TRUE)) {
                    updated <- DDIwR::addContent(value, to = node, overwrite = FALSE)
                } else {
                    admisc::stopError(msg)
                }
            }
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "removeContent")) {
            updated <- DDIwR::removeContent(from = node, overwrite = FALSE)
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        admisc::stopError(sprintf("Unknown op: %s", op))
    }

    cmd <- NULL
    cmd <- NULL
    tc <- admisc::tryCatchWEM(cmd <- jsonlite::fromJSON(cmd_json, simplifyVector = FALSE))
    if (!is.null(tc$error) || is.null(cmd)) {
        admisc::stopError("Failed to parse command JSON.")
    }

    backup <- unserialize(serialize(codeBook, NULL))

    tc <- admisc::tryCatchWEM({
        apply_one(cmd)
        TRUE
    })
    if (!is.null(tc$error)) {
        assign("codeBook", backup, envir = mp_env)
        err <- tc$error
        admisc::stopError(as.character(err)[1])
    }

    assign("codeBook", codeBook, envir = mp_env)
}

env$make_DDI_tree <- function(root = "codeBook") {
    DDIC <- get("DDIC", envir = DDIwR::getEnv())

    if (!is.list(DDIC) || is.null(DDIC[[root]])) {
        admisc::stopError(sprintf("Root element '%s' not found in DDIC.", root))
    }

    # Build a uniform node: list(name = <element>, children = <list-of-nodes>)
    build_node <- function(name, visited) {
        spec <- DDIC[[name]]
        ch <- spec$children

        child_names <- NULL
        if (!is.null(ch) && length(ch) > 0) {
            child_names <- unique(unlist(ch, use.names = FALSE))
        }

        # Build children nodes, skipping visited and unknown elements
        children <- list()
        if (!is.null(child_names) && length(child_names) > 0) {
            for (cn in child_names) {
                if (is.element(cn, visited) || is.null(DDIC[[cn]])) {
                    next
                }
                node <- build_node(cn, c(visited, name))
                if (!is.null(node)) {
                    children[[length(children) + 1]] <- node
                }
            }
        }

        if (length(children) == 0) {
            return(list(name = name, title = spec$title))
        } else {
            return(list(name = name, title = spec$title, children = children))
        }
    }

    # Return the node rooted at `root`
    build_node(root, visited = character())
}

env$ddi_tree_elements <- function() {
    list(
        tree = make_DDI_tree()
        , elements = get(
            "DDIC"
            , envir = DDIwR::getEnv()
        )
        , global_attributes = get(
            "DDIC_global_attributes"
            , envir = DDIwR::getEnv()
        )
    )
}

env$get_loaded_codebook <- function() {
    mp_env <- as.environment("MetadataPublisher")
    if (!exists("codeBook", envir = mp_env, inherits = FALSE)) {
        admisc::stopError("R codeBook path is disabled in JS-first mode.")
    }
    cb <- get("codeBook", envir = mp_env)
    if (is.null(cb) || !is.list(cb)) {
        admisc::stopError("R codeBook is invalid.")
    }
    cb
}

env$get_element_content <- function(x) {
    if (is.null(x) || !is.list(x)) {
        return(NA_character_)
    }
    nms <- names(x)
    if (is.null(nms) || !any(nms == "")) {
        return(NA_character_)
    }
    val <- x[[which(nms == "")[1]]]
    if (is.null(val)) {
        return(NA_character_)
    }
    as.character(val)[1]
}

# Normalize DDIwR DDIwR::getChildren() output for repeatables.
# When exactly one child exists, DDIwR::getChildren("a/b") returns the element "b" (a list with .extra),
# not a list of elements. When multiple exist it returns a list of elements.
env$as_children_list <- function(x) {
    if (is.null(x) || !is.list(x)) {
        return(list())
    }
    nms <- names(x)
    if (!is.null(nms) && is.element(".extra", nms)) {
        return(list(x))
    }
    x
}

env$get_var_child_by_index <- function(cb, idx) {
    if (is.null(cb) || !is.list(cb) || is.null(idx) || is.na(as.integer(idx)[1])) {
        return(NULL)
    }
    idx <- as.integer(idx)[1]
    if (idx < 1) return(NULL)
    vars <- as_children_list(DDIwR::getChildren("dataDscr/var", from = cb))
    if (is.null(vars) || !is.list(vars) || length(vars) < idx) {
        return(NULL)
    }
    vars[[idx]]
}

env$variable_names <- function() {
    if (exists("dataset", envir = .GlobalEnv)) {
        return(names(dataset))
    }
    # JS-first XML flow: R should expose variable names only from dataset.
    character()
}

env$list_variables <- function() {
    # on.exit("sink()")
    # sink("~/log.txt")
    # cat("Listing variables...\n")
    if (!exists("dataset", envir = .GlobalEnv)) {
        # JS-first XML flow: when no dataset is mounted, metadata rows are provided by JS.
        return(list())
    }
    ds_origin <- get_dataset_origin()

    # cat("Dataset found with", ncol(dataset), "variables.\n")

    sample_non_na <- function(x, n = 512L) {
        if (length(x) == 0L) return(x)
        idx <- which(!is.na(x))
        if (!length(idx)) return(x[0])
        if (length(idx) > n) idx <- idx[seq_len(n)]
        x[idx]
    }

    normalize_measure <- function(x) {
        if (is.null(x) || !length(x)) return(NA_character_)
        v <- tolower(trimws(as.character(x)[1]))
        if (!nzchar(v) || v %in% c("na", "null", "undefined", "unspecified")) return(NA_character_)
        if (v %in% c("nominal", "ordinal", "interval", "ratio", "percent", "other")) return(v)
        NA_character_
    }

    measure_width <- function(x) {
        xs <- sample_non_na(x, 512L)
        if (!length(xs)) return(NA_integer_)
        if (admisc::possibleNumeric(xs)) {
            xsn <- suppressWarnings(admisc::asNumeric(xs))
            xsn <- xsn[!is.na(xsn)]
            if (length(xsn)) {
                w <- suppressWarnings(max(nchar(as.character(floor(abs(xsn)))), na.rm = TRUE))
                if (is.finite(w)) return(as.integer(w))
            }
            return(NA_integer_)
        }
        w <- suppressWarnings(max(nchar(as.character(xs)), na.rm = TRUE))
        if (!is.finite(w)) return(NA_integer_)
        as.integer(w)
    }

    measure_decimals <- function(x) {
        xs <- sample_non_na(x, 512L)
        if (!length(xs)) return(NA_integer_)
        if (!admisc::possibleNumeric(xs)) return(NA_integer_)
        y <- suppressWarnings(admisc::asNumeric(xs))
        y <- y[!is.na(y)]
        if (!length(y)) return(NA_integer_)
        k <- 0L
        # Limit the loop so it can't run forever with floating-point noise
        while (!admisc::wholeNumeric(y) && k < 20L) {
            y <- y * 10
            k <- k + 1L
        }
        as.integer(k)
    }

    vars <- names(dataset)

    result <- lapply(vars, function(v) {

        variable <- dataset[[v]]
        # pnvar <- admisc::possibleNumeric(variable)

        # "char" just character
        # "catchar": categorical with character codes
        # "num": pure numeric
        # "numcat": numeric with few values, can be interpreted as categorical
        # "cat": pure categorical
        # "catnum": categorical with many numeric codes, can be interpreted as numeric
        ctype <- DDIwR::checkType(variable)
        tc_meas <- admisc::tryCatchWEM(declared::measurement(variable), capture = TRUE)
        if (is.null(tc_meas$error)) {
            measure <- tc_meas$value
        } else {
            measure <- NULL
        }
        if (is.null(measure) || !length(measure) || grepl("^Unspecified", as.character(measure)[1])) {
            measure <- attr(variable, "measurement", exact = TRUE)
            if (is.null(measure) || !length(measure)) measure <- attr(variable, "nature", exact = TRUE)
        }
        labels <- attr(variable, "labels", exact = TRUE)
        possible_weight <- FALSE

        if (grepl("num", ctype)) {
            vs <- sample_non_na(variable, 512L)
            vn <- suppressWarnings(admisc::asNumeric(vs))
            vn <- vn[!is.na(vn)]
            possible_weight <- length(labels) == 0 &&
                length(vn) > 0 &&
                all(vn >= 0)
        }

        measure <- normalize_measure(measure)
        if (is.na(measure) && identical(ctype, "catchar")) {
            measure <- "nominal"
        }

        # Allow UI-set overrides for display/export metadata
        width_override <- attr(variable, "width", exact = TRUE)
        decimals_override <- attr(variable, "decimals", exact = TRUE)

        if (all(is.na(variable))) {
            labels <- attr(variable, "labels", exact = TRUE)
            if (length(labels)) {
                type <- ifelse(admisc::possibleNumeric(labels), "Numeric", "String")
            } else {
                type <- NA
            }

            if (!is.null(width_override)) {
                width <- width_override
            } else {
                width <- NA
            }
            if (!is.null(decimals_override)) {
                decimals <- decimals_override
            } else {
                decimals <- NA
            }
        } else {
            type <- ifelse(
                is.character(variable)
                , "String"
                , ifelse(
                    inherits(variable, c("Date", "POSIXct", "POSIXlt"))
                    , "Date"
                    , "Numeric"
                )
            )

            if (!is.null(width_override)) {
                width <- width_override
            } else if (!identical(ds_origin, "foreign")) {
                width <- NA
            } else {
                width <- measure_width(variable)
            }
            if (!is.null(decimals_override)) {
                decimals <- decimals_override
            } else if (!identical(ds_origin, "foreign")) {
                decimals <- NA
            } else {
                decimals <- measure_decimals(variable)
            }
        }


        list(
            name = v
            , label = attr(variable, "label", exact = TRUE)
            , type = type
            , measure = measure
            , width = width
            , decimals = decimals
            , possible_weight = possible_weight
            , has_more_doc = {
                h <- attr(variable, "xml_more_doc", exact = TRUE)
                isTRUE(h)
            }
        )
    })

    return(result)
}

env$get_variable_meta <- function(name) {
    if (is.null(name) || !nzchar(as.character(name)[1])) return(NULL)
    name <- as.character(name)[1]

    if (!exists("dataset", envir = .GlobalEnv)) {
        # JS-first XML flow: when no dataset is mounted, variable metadata comes from JS.
        return(NULL)
    }
    ds_origin <- get_dataset_origin()

    if (!is.element(name, names(dataset))) return(NULL)
    variable <- dataset[[name]]

    sample_non_na <- function(x, n = 512L) {
        if (length(x) == 0L) return(x)
        idx <- which(!is.na(x))
        if (!length(idx)) return(x[0])
        if (length(idx) > n) idx <- idx[seq_len(n)]
        x[idx]
    }

    measure_width <- function(x) {
        xs <- sample_non_na(x, 512L)
        if (!length(xs)) return(NA_integer_)
        if (admisc::possibleNumeric(xs)) {
            xsn <- suppressWarnings(admisc::asNumeric(xs))
            xsn <- xsn[!is.na(xsn)]
            if (length(xsn)) {
                w <- suppressWarnings(max(nchar(as.character(floor(abs(xsn)))), na.rm = TRUE))
                if (is.finite(w)) return(as.integer(w))
            }
            return(NA_integer_)
        }
        w <- suppressWarnings(max(nchar(as.character(xs)), na.rm = TRUE))
        if (!is.finite(w)) return(NA_integer_)
        as.integer(w)
    }

    measure_decimals <- function(x) {
        xs <- sample_non_na(x, 512L)
        if (!length(xs)) return(NA_integer_)
        if (!admisc::possibleNumeric(xs)) return(NA_integer_)
        y <- suppressWarnings(admisc::asNumeric(xs))
        y <- y[!is.na(y)]
        if (!length(y)) return(NA_integer_)
        k <- 0L
        while (!admisc::wholeNumeric(y) && k < 20L) {
            y <- y * 10
            k <- k + 1L
        }
        as.integer(k)
    }

    ctype <- DDIwR::checkType(variable)
    normalize_measure <- function(x) {
        if (is.null(x) || !length(x)) return(NA_character_)
        v <- tolower(trimws(as.character(x)[1]))
        if (!nzchar(v) || v %in% c("na", "null", "undefined", "unspecified")) return(NA_character_)
        if (v %in% c("nominal", "ordinal", "interval", "ratio", "percent", "other")) return(v)
        NA_character_
    }
    tc_meas <- admisc::tryCatchWEM(declared::measurement(variable), capture = TRUE)
    if (is.null(tc_meas$error)) {
        measure <- tc_meas$value
    } else {
        measure <- NULL
    }
    if (is.null(measure) || !length(measure) || grepl("^Unspecified", as.character(measure)[1])) {
        measure <- attr(variable, "measurement", exact = TRUE)
        if (is.null(measure) || !length(measure)) measure <- attr(variable, "nature", exact = TRUE)
    }
    labels <- attr(variable, "labels", exact = TRUE)
    possible_weight <- FALSE
    if (grepl("num", ctype)) {
        vs <- sample_non_na(variable, 512L)
        vn <- suppressWarnings(admisc::asNumeric(vs))
        vn <- vn[!is.na(vn)]
        possible_weight <- length(labels) == 0 && length(vn) > 0 && all(vn >= 0)
    }

    measure <- normalize_measure(measure)
    if (is.na(measure) && identical(ctype, "catchar")) {
        measure <- "nominal"
    }

    width_override <- attr(variable, "width", exact = TRUE)
    decimals_override <- attr(variable, "decimals", exact = TRUE)

    if (all(is.na(variable))) {
        labels <- attr(variable, "labels", exact = TRUE)
        if (length(labels)) {
            type <- ifelse(admisc::possibleNumeric(labels), "Numeric", "String")
        } else {
            type <- NA
        }
        if (!is.null(width_override)) width <- width_override else width <- NA
        if (!is.null(decimals_override)) decimals <- decimals_override else decimals <- NA
    } else {
        type <- ifelse(
            is.character(variable),
            "String",
            ifelse(inherits(variable, c("Date", "POSIXct", "POSIXlt")), "Date", "Numeric")
        )
        if (!is.null(width_override)) width <- width_override else width <- measure_width(variable)
        if (is.null(width_override) && !identical(ds_origin, "foreign")) width <- NA
        if (!is.null(decimals_override)) decimals <- decimals_override else decimals <- measure_decimals(variable)
        if (is.null(decimals_override) && !identical(ds_origin, "foreign")) decimals <- NA
    }

    list(
        name = name,
        label = attr(variable, "label", exact = TRUE),
        type = type,
        measure = measure,
        width = width,
        decimals = decimals,
        possible_weight = possible_weight,
        has_more_doc = {
            h <- attr(variable, "xml_more_doc", exact = TRUE)
            isTRUE(h)
        }
    )
}

env$get_variable_measure_map <- function() {
    if (!exists("dataset", envir = .GlobalEnv)) return(list())

    normalize_measure <- function(x) {
        if (is.null(x) || !length(x)) return(NA_character_)
        v <- tolower(trimws(as.character(x)[1]))
        if (!nzchar(v) || v %in% c("na", "null", "undefined", "unspecified")) return(NA_character_)
        if (v %in% c("nominal", "ordinal", "interval", "ratio", "percent", "other")) return(v)
        NA_character_
    }

    out <- lapply(names(dataset), function(nm) {
        variable <- dataset[[nm]]
        ctype <- DDIwR::checkType(variable)
        tc <- admisc::tryCatchWEM(declared::measurement(variable), capture = TRUE)
        if (is.null(tc$error)) {
            measure <- tc$value
        } else {
            measure <- NULL
        }
        if (is.null(measure) || !length(measure) || grepl("^Unspecified", as.character(measure)[1])) {
            measure <- attr(variable, "measurement", exact = TRUE)
            if (is.null(measure) || !length(measure)) measure <- attr(variable, "nature", exact = TRUE)
        }
        measure <- normalize_measure(measure)
        if (is.na(measure) && identical(ctype, "catchar")) measure <- "nominal"
        list(name = nm, measure = ifelse(is.na(measure), "", as.character(measure)))
    })
    out
}

env$describe_variable <- function(name, wt = NULL) {

    # on.exit(sink())

    # sink("~/log.txt")
    if (!exists("dataset", envir = .GlobalEnv)) {
        cb <- get_loaded_codebook()
        vars <- as_children_list(DDIwR::getChildren("dataDscr/var", from = cb))
        if (is.null(vars) || !is.list(vars) || length(vars) == 0) {
            admisc::stopError("Variable not found.")
        }

        idx <- NA_integer_
        for (i in seq_along(vars)) {
            nm <- attr(vars[[i]], "name", exact = TRUE)
            if (!is.null(nm) && identical(as.character(nm)[1], name)) {
                idx <- i
                break
            }
        }
        if (is.na(idx)) {
            admisc::stopError("Variable not found.")
        }

        v <- vars[[idx]]

        measurement <- attr(v, "nature", exact = TRUE)
        if (is.null(measurement) || !is.character(measurement) || length(measurement) != 1) {
            measurement <- NULL
        }

        # Missing range: invalrng/range @min/@max
        na_range <- NULL
        rng <- DDIwR::getChildren("invalrng/range", from = v)
        if (!is.null(rng) && is.list(rng)) {
            mn <- admisc::asNumeric(attr(rng, "min", exact = TRUE))
            mx <- admisc::asNumeric(attr(rng, "max", exact = TRUE))
            if (is.na(mn) && is.na(mx)) {
                na_range <- NULL
            } else {
                if (is.na(mn)) {
                    mn <- -Inf
                }
                if (is.na(mx)) {
                    mx <- Inf
                }
                na_range <- c(mn, mx)
            }
        }

        # Categories and missing values: catgry elements
        catgry <- DDIwR::etChildren("catgry", from = v)
        values <- character()
        labels <- character()
        na_values <- character()
        if (!is.null(catgry) && is.list(catgry) && length(catgry) > 0) {
            for (cg in catgry) {
                cv <- DDIwR::getChildren("catValu", from = cg)
                lv <- DDIwR::getChildren("labl", from = cg)
                val <- get_element_content(cv)
                lab <- get_element_content(lv)
                miss <- attr(cg, "missing", exact = TRUE)
                if (!is.null(miss) && grepl("Y", as.character(miss)[1])) {
                    if (!is.na(val) && nzchar(val)) {
                        na_values <- c(na_values, val)
                    }
                }
                if (!is.na(val) && !is.na(lab)) {
                    values <- c(values, val)
                    labels <- c(labels, lab)
                }
            }
        }
        if (length(na_values) == 0) {
            na_values <- NULL
        } else {
            na_values <- unique(na_values)
        }

        vf <- DDIwR::getChildren("varFormat", from = v)
        vftype <- NULL
        if (!is.null(vf) && is.list(vf)) {
            vftype <- attr(vf, "type", exact = TRUE)
            if (!is.null(vftype)) {
                vftype <- as.character(vftype)[1]
            }
        }

        typesplit <- NULL
        if (!is.null(vftype) && identical(vftype, "character")) {
            typesplit <- c(typesplit, "character")
        } else if (!is.null(vftype) && identical(vftype, "numeric")) {
            typesplit <- c(typesplit, "numeric")
        }
        if (length(values) > 0) {
            typesplit <- unique(c(typesplit, "categorical"))
        }

        result <- list(
            type = typesplit,
            na_values = na_values,
            na_range = na_range,
            measurement = measurement,
            numeric = is.element("numeric", typesplit),
            possible_weight = FALSE
        )

        if (length(values) > 0) {
            result$categories <- list(values = values, labels = labels)
        }

        return(result)
    }

    if (identical(wt, name) || identical(wt, "")) {
        wt <- NULL
    }

    if (!is.null(wt)) {
        wt <- dataset[[wt]]
    }

    variable <- dataset[[name]]

    # "char" just character
    # "catchar": categorical with character codes
    # "num": pure numeric
    # "numcat": numeric with few values, can be interpreted as categorical
    # "cat": pure categorical
    # "catnum": categorical with many numeric codes, can be interpreted as numeric
    ctype <- DDIwR::checkType(variable)

    typesplit <- NULL

    if (grepl("char", ctype)) {
        typesplit <- c(typesplit, "character")
    }

    if (grepl("num", ctype)) {
        typesplit <- c(typesplit, "numeric")
    }

    if (grepl("cat", ctype)) {
        typesplit <- c(typesplit, "categorical")
    }

    # declared or inferred measurement level, possible values:
    # "nominal", "ordinal", "interval", "ratio", "discrete", "continuous", "metric", "quantitative", "categorical"
    # or any valid combination of both, e.g., "categorical, nominal"
    # measmnt <- declared::measurement(variable)

    result <- list(
        type = typesplit
        , na_values = declared::missing_values(variable)
        , na_range = declared::missing_range(variable)
        , measurement = declared::measurement(variable)
        , numeric = admisc::possibleNumeric(variable)
        , possible_weight = FALSE
    )

    labels_attr <- attr(variable, "labels", exact = TRUE)

    tc_labels <- admisc::tryCatchWEM(labels(variable), capture = TRUE)
    labels_fun <- if (is.null(tc_labels$error)) tc_labels$value else NULL

    # Prefer the raw declared attribute order, which preserves user/XML order.
    labels <- labels_attr
    if (is.null(labels) || length(labels) == 0) {
        if (!is.null(labels_fun) && length(labels_fun) > 0) {
            labels <- labels_fun
        }
    }

    if (length(labels) > 0) {
        if (is.data.frame(labels)) {
            # Keep row order exactly as provided by labels().
            vals_col <- NULL
            labs_col <- NULL
            nms <- tolower(names(labels))
            if (is.element("value", nms)) vals_col <- labels[[which(nms == "value")[1]]]
            if (is.element("values", nms)) vals_col <- labels[[which(nms == "values")[1]]]
            if (is.element("label", nms)) labs_col <- labels[[which(nms == "label")[1]]]
            if (is.element("labels", nms)) labs_col <- labels[[which(nms == "labels")[1]]]
            if (is.null(vals_col) && ncol(labels) >= 1) vals_col <- labels[[1]]
            if (is.null(labs_col) && ncol(labels) >= 2) labs_col <- labels[[2]]
            vals_out <- as.character(unname(vals_col))
            labs_out <- as.character(unname(labs_col))
            result$categories <- list(values = vals_out, labels = labs_out)
        } else {
            vals_out <- as.character(unname(labels))
            labs_out <- as.character(names(labels))
            result$categories <- list(
                values = vals_out,
                labels = labs_out
            )
        }
    }

    if (is.element("categorical", typesplit)) {
        unweighted_table <- declared::wtable(variable)
        output <- capture.output(print(unweighted_table, force = TRUE))
        toprint <- attr(
            unweighted_table
            , "toprint"
            , exact = TRUE
        )

        attr(toprint, "labels") <- rep("", length(unweighted_table))
        attr(unweighted_table, "toprint") <- toprint
        outputnolab <- capture.output(print(unweighted_table, force = TRUE))

        result$unweighted_table = c(
            list(
                output = paste(
                    output[-range(seq(length(output)))]
                    , collapse = "\n"
                )
                , output_nolabels = paste(
                    outputnolab[-range(seq(length(outputnolab)))]
                    , collapse = "\n"
                )
                , values = attr(toprint, "values")
                , names = names(unweighted_table)
            )
            , as.list(toprint)
        )

        if (!is.null(wt)) {
            weighted_table <- declared::wtable(
                variable
                , wt = wt
            )
            output <- capture.output(print(weighted_table, force = TRUE))
            toprint <- attr(
                weighted_table
                , "toprint"
                , exact = TRUE
            )

            attr(toprint, "labels") <- rep("", length(weighted_table))
            attr(weighted_table, "toprint") <- toprint
            outputnolab <- capture.output(print(weighted_table, force = TRUE))

            result$weighted_table = c(
                list(
                    output = paste(
                        output[-range(seq(length(output)))]
                        , collapse = "\n"
                    )
                    , output_nolabels = paste(
                        outputnolab[-range(seq(length(outputnolab)))]
                        , collapse = "\n"
                    )
                    , values = attr(toprint, "values")
                    , names = names(weighted_table)
                )
                , as.list(toprint)
            )
        }
    }

    if (is.element("numeric", typesplit)) {
        unweighted_summary <- c(
            declared::wsummary(variable)[c(1:3, 5, 6, 4)]
            , St.Dev. = declared::wsd(variable)
        )

        result$unweighted_summary = list(
            values = as.vector(unweighted_summary)
            , names = names(unweighted_summary)
        )

        if (!is.null(wt)) {
            weighted_summary <- c(
                declared::wsummary(variable, wt = wt)[c(1:3, 5, 6, 4)]
                , St.Dev. = declared::wsd(variable, wt = wt)
            )

            result$weighted_summary = list(
                values = as.vector(weighted_summary)
                , names = names(weighted_summary)
            )
        }

        result$possible_weight <- !anyNA(variable) &&
                                length(labels) == 0 &&
                                all(variable >= 0)
    }

    return(result)
}

env$update_variable_meta <- function(name, patch_json) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }
    if (
        missing(patch_json) ||
        is.null(patch_json) ||
        !is.character(patch_json) ||
        length(patch_json) != 1
    ) {
        admisc::stopError("Patch JSON is missing.")
    }
    if (!exists("dataset", envir = .GlobalEnv)) {
        admisc::stopError("No dataset loaded.")
    }

    patch <- NULL
    tc <- admisc::tryCatchWEM(patch <- jsonlite::fromJSON(patch_json, simplifyVector = TRUE))
    if (!is.null(tc$error) || !is.list(patch)) {
        admisc::stopError("Invalid patch JSON.")
    }

    ds <- get("dataset", envir = .GlobalEnv)
    if (!(is.list(ds) || is.data.frame(ds))) {
        admisc::stopError("Invalid dataset.")
    }

    old_name <- as.character(name)[1]
    if (!is.element(old_name, names(ds))) {
        admisc::stopError("Variable not found.")
    }

    new_name <- patch$name
    if (is.null(new_name)) {
        new_name <- patch$new_name
    }
    if (!is.null(new_name)) {
        if (!is.character(new_name) || length(new_name) != 1) {
            admisc::stopError("New variable name must be a string.")
        }
        new_name <- trimws(new_name)
        if (!nzchar(new_name)) {
            admisc::stopError("New variable name cannot be empty.")
        }
    } else {
        new_name <- old_name
    }
    if (!identical(new_name, old_name) && is.element(new_name, names(ds))) {
        admisc::stopError("A variable with the new name already exists.")
    }

    variable <- ds[[old_name]]

    keep_meta <- function(x) {
        tc <- NULL
        list(
            label = attr(x, "label", exact = TRUE),
            labels = attr(x, "labels", exact = TRUE),
            na_values = {
                tc <- admisc::tryCatchWEM(declared::missing_values(x), capture = TRUE)
                if (!is.null(tc$error)) attr(x, "na_values", exact = TRUE) else tc$value
            },
            na_range = {
                tc <- admisc::tryCatchWEM(declared::missing_range(x), capture = TRUE)
                if (!is.null(tc$error)) attr(x, "na_range", exact = TRUE) else tc$value
            },
            measurement = {
                tc <- admisc::tryCatchWEM(declared::measurement(x), capture = TRUE)
                if (!is.null(tc$error)) attr(x, "measurement", exact = TRUE) else tc$value
            },
            width = attr(x, "width", exact = TRUE),
            decimals = attr(x, "decimals", exact = TRUE),
            mp_doc_state = attr(x, "mp_doc_state", exact = TRUE)
        )
    }

    restore_meta <- function(x, meta) {
        if (!is.null(meta$label)) attr(x, "label") <- meta$label
        if (!is.null(meta$labels)) attr(x, "labels") <- meta$labels
        if (!is.null(meta$width)) attr(x, "width") <- meta$width
        if (!is.null(meta$decimals)) attr(x, "decimals") <- meta$decimals
        if (!is.null(meta$mp_doc_state)) attr(x, "mp_doc_state") <- meta$mp_doc_state

        tc <- admisc::tryCatchWEM(declared::missing_values(x) <- meta$na_values)
        if (!is.null(tc$error)) attr(x, "na_values") <- meta$na_values
        tc <- admisc::tryCatchWEM(declared::missing_range(x) <- meta$na_range)
        if (!is.null(tc$error)) attr(x, "na_range") <- meta$na_range
        tc <- admisc::tryCatchWEM(declared::measurement(x) <- meta$measurement)
        if (!is.null(tc$error)) attr(x, "measurement") <- meta$measurement
        x
    }

    if (!is.null(patch$type)) {
        t <- tolower(trimws(as.character(patch$type)[1]))
        meta <- keep_meta(variable)
        converted <- variable
        if (identical(t, "string") || identical(t, "character")) {
            converted <- as.character(variable)
        } else if (identical(t, "numeric") || identical(t, "double") || identical(t, "number")) {
            converted <- suppressWarnings(admisc::asNumeric(variable))
        } else if (identical(t, "date")) {
            tc <- admisc::tryCatchWEM(as.Date(variable), capture = TRUE)
            if (is.null(tc$error)) converted <- tc$value
        }
        variable <- restore_meta(converted, meta)
    }

    if (!is.null(patch$label)) {
        lab <- patch$label
        if (is.null(lab)) lab <- ""
        if (!is.character(lab)) lab <- as.character(lab)
        attr(variable, "label") <- lab[1]
    }

    if (!is.null(patch$measure)) {
        meas <- patch$measure
        if (is.null(meas) || identical(meas, "")) {
            tc <- admisc::tryCatchWEM(declared::measurement(variable) <- NULL)
            if (!is.null(tc$error)) attr(variable, "measurement") <- NULL
            attr(variable, "measurement") <- NULL
            attr(variable, "nature") <- NULL
        } else {
            if (!is.character(meas)) meas <- as.character(meas)
            mv <- tolower(trimws(meas[1]))
            if (!mv %in% c("nominal", "ordinal", "interval", "ratio", "percent", "other")) {
                mv <- ""
            }
            if (nzchar(mv)) {
                tc <- admisc::tryCatchWEM(declared::measurement(variable) <- mv)
                if (!is.null(tc$error)) attr(variable, "measurement") <- mv
                attr(variable, "measurement") <- mv
                attr(variable, "nature") <- mv
            } else {
                tc <- admisc::tryCatchWEM(declared::measurement(variable) <- NULL)
                if (!is.null(tc$error)) attr(variable, "measurement") <- NULL
                attr(variable, "measurement") <- NULL
                attr(variable, "nature") <- NULL
            }
        }
    }

    if (!is.null(patch$width)) {
        w <- patch$width
        if (is.null(w) || identical(w, "")) {
            attr(variable, "width") <- NULL
        } else {
            wn <- suppressWarnings(as.integer(w[1]))
            if (!is.na(wn) && wn >= 0) attr(variable, "width") <- wn
        }
    }

    if (!is.null(patch$decimals)) {
        d <- patch$decimals
        if (is.null(d) || identical(d, "")) {
            attr(variable, "decimals") <- NULL
        } else {
            dn <- suppressWarnings(as.integer(d[1]))
            if (!is.na(dn) && dn >= 0) attr(variable, "decimals") <- dn
        }
    }

    if (!identical(new_name, old_name)) {
        names(ds)[names(ds) == old_name] <- new_name
    }
    ds[[new_name]] <- variable
    assign("dataset", ds, envir = .GlobalEnv)

    return(list(ok = TRUE, name = new_name))
}

env$update_variable_categories <- function(name, categories_json) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }
    if (
        missing(categories_json) ||
        is.null(categories_json) ||
        !is.character(categories_json) ||
        length(categories_json) != 1
    ) {
        admisc::stopError("Categories JSON is missing.")
    }

    payload <- NULL
    tc <- admisc::tryCatchWEM(payload <- jsonlite::fromJSON(categories_json, simplifyVector = FALSE))
    if (!is.null(tc$error) || !is.list(payload)) {
        admisc::stopError("Invalid categories JSON.")
    }
    if (!exists("dataset", envir = .GlobalEnv)) {
        admisc::stopError("No dataset loaded.")
    }

    ds <- get("dataset", envir = .GlobalEnv)
    if (!(is.list(ds) || is.data.frame(ds))) {
        admisc::stopError("Invalid dataset.")
    }

    var_name <- as.character(name)[1]
    if (!is.element(var_name, names(ds))) {
        admisc::stopError("Variable not found.")
    }

    # Normalize values + labels
    values <- payload$values
    labels <- payload$labels
    if (!is.null(values) && !is.list(values) && !is.atomic(values)) values <- NULL
    if (!is.null(labels) && !is.list(labels) && !is.atomic(labels)) labels <- NULL
    values <- if (is.null(values)) character() else as.character(unlist(values, use.names = FALSE))
    labels <- if (is.null(labels)) character() else as.character(unlist(labels, use.names = FALSE))
    if (length(values) != length(labels)) {
        n <- max(length(values), length(labels))
        length(values) <- n
        length(labels) <- n
        values[is.na(values)] <- ""
        labels[is.na(labels)] <- ""
    }
    keep <- nzchar(trimws(values))
    values <- values[keep]
    labels <- labels[keep]

    mv <- payload$missing_values
    if (!is.null(mv) && !is.list(mv) && !is.atomic(mv)) mv <- NULL
    mv <- if (is.null(mv)) character() else as.character(unlist(mv, use.names = FALSE))
    mv <- mv[nzchar(trimws(mv))]

    mr <- payload$missing_range
    na_range <- NULL
    if (!is.null(mr) && is.list(mr) && !is.null(mr$min) && !is.null(mr$max)) {
        mn <- suppressWarnings(admisc::asNumeric(mr$min))
        mx <- suppressWarnings(admisc::asNumeric(mr$max))
        if (length(mn) && length(mx) && is.finite(mn[1]) && is.finite(mx[1])) {
            na_range <- c(mn[1], mx[1])
        }
    }

    variable <- ds[[var_name]]

    if (length(values) > 0) {
        vals <- values
        if (admisc::possibleNumeric(vals)) {
            vals <- suppressWarnings(admisc::asNumeric(vals))
        }
        labvec <- vals
        names(labvec) <- labels
        attr(variable, "labels") <- labvec
    } else {
        attr(variable, "labels") <- NULL
    }

    tc <- admisc::tryCatchWEM(declared::missing_values(variable) <- mv)
    if (!is.null(tc$error)) {
        attr(variable, "na_values") <- mv
    }

    if (!is.null(na_range) && length(na_range) == 2) {
        rng <- c(min = na_range[1], max = na_range[2])
        tc <- admisc::tryCatchWEM(declared::missing_range(variable) <- rng)
        if (!is.null(tc$error)) {
            attr(variable, "na_range") <- rng
        }
    } else {
        tc <- admisc::tryCatchWEM(declared::missing_range(variable) <- NULL)
        if (!is.null(tc$error)) {
            attr(variable, "na_range") <- NULL
        }
    }

    ds[[var_name]] <- variable
    assign("dataset", ds, envir = .GlobalEnv)

    return(list(ok = TRUE))
}

env$update_variable_doc_state <- function(name, doc_json) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }
    if (
        missing(doc_json) ||
        is.null(doc_json) ||
        !is.character(doc_json) ||
        length(doc_json) != 1
    ) {
        admisc::stopError("Doc JSON is missing.")
    }
    if (!exists("dataset", envir = .GlobalEnv)) {
        admisc::stopError("No dataset loaded.")
    }

    ds <- get("dataset", envir = .GlobalEnv)
    if (!(is.list(ds) || is.data.frame(ds))) {
        admisc::stopError("Invalid dataset.")
    }

    var_name <- as.character(name)[1]
    if (!is.element(var_name, names(ds))) {
        admisc::stopError("Variable not found.")
    }

    variable <- ds[[var_name]]
    attr(variable, "mp_doc_state") <- as.character(doc_json)[1]
    ds[[var_name]] <- variable
    assign("dataset", ds, envir = .GlobalEnv)

    return(list(ok = TRUE))
}

env$update_dataset_var_signals_batch <- function(batch_json) {
    if (
        missing(batch_json) ||
        is.null(batch_json) ||
        !is.character(batch_json) ||
        length(batch_json) != 1
    ) {
        admisc::stopError("Batch JSON is missing.")
    }

    if (!exists("dataset", envir = .GlobalEnv)) {
        return(list(ok = FALSE, reason = "no-dataset"))
    }
    ds <- get("dataset", envir = .GlobalEnv)
    if (!is.list(ds) && !is.data.frame(ds)) {
        return(list(ok = FALSE, reason = "invalid-dataset"))
    }

    payload <- NULL
    tc <- admisc::tryCatchWEM(payload <- jsonlite::fromJSON(as.character(batch_json)[1], simplifyVector = FALSE))
    if (!is.null(tc$error) || is.null(payload) || !is.list(payload)) {
        return(list(ok = FALSE, reason = "invalid-json"))
    }

    vars <- NULL
    if (!is.null(payload$vars) && is.list(payload$vars)) {
        vars <- payload$vars
    } else if (is.list(payload) && length(payload) > 0) {
        vars <- payload
    }
    if (is.null(vars) || !is.list(vars) || length(vars) == 0) {
        return(list(ok = TRUE, updated = 0L))
    }

    updated <- 0L
    nms <- names(ds)
    for (item in vars) {
        if (is.null(item) || !is.list(item)) next
        nm <- item$name
        if (is.null(nm)) next
        nm <- as.character(nm)[1]
        if (!nzchar(trimws(nm)) || !is.element(nm, nms)) next

        signal <- item$signal
        if (is.null(signal) || !is.list(signal)) next

        variable <- ds[[nm]]

        if (is.null(signal$label)) {
            attr(variable, "label") <- NULL
        } else {
            attr(variable, "label") <- as.character(signal$label)[1]
        }

        cats <- signal$categories
        if (!is.null(cats) && is.list(cats) && length(cats) > 0) {
            vals <- vapply(cats, function(x) as.character(x$value), character(1))
            labs <- vapply(cats, function(x) as.character(x$label), character(1))
            keep <- !is.na(vals) & nzchar(trimws(vals))
            vals <- vals[keep]
            labs <- labs[keep]
            if (length(vals) > 0) {
                vals2 <- vals
                if (admisc::possibleNumeric(vals2)) {
                    vals2 <- suppressWarnings(admisc::asNumeric(vals2))
                }
                labvec <- vals2
                names(labvec) <- labs
                attr(variable, "labels") <- labvec
            } else {
                attr(variable, "labels") <- NULL
            }
        } else {
            attr(variable, "labels") <- NULL
        }

        mv <- signal$missing_values
        if (is.null(mv) || length(mv) == 0) {
            mv <- NULL
        } else {
            mv <- as.character(unlist(mv, use.names = FALSE))
        }
        tc_mv <- admisc::tryCatchWEM(declared::missing_values(variable) <- mv)
        if (!is.null(tc_mv$error)) {
            attr(variable, "na_values") <- mv
        }

        rng <- signal$missing_range
        if (!is.null(rng) && is.list(rng) && !is.null(rng$min) && !is.null(rng$max)) {
            rr <- c(min = as.character(rng$min)[1], max = as.character(rng$max)[1])
            tc_r <- admisc::tryCatchWEM(declared::missing_range(variable) <- rr)
            if (!is.null(tc_r$error)) {
                attr(variable, "na_range") <- rr
            }
        } else {
            tc_r2 <- admisc::tryCatchWEM(declared::missing_range(variable) <- NULL)
            if (!is.null(tc_r2$error)) {
                attr(variable, "na_range") <- NULL
            }
        }

        # Boolean convenience signal for extra documentation
        attr(variable, "xml_more_doc") <- isTRUE(signal$has_more_doc)

        # Keep Width/Dec. aligned with XML varFormat, avoiding R value-based re-inference drift.
        wv <- signal$width
        if (is.null(wv) || (is.atomic(wv) && length(wv) && is.na(wv[1])) || identical(as.character(wv)[1], "")) {
            attr(variable, "width") <- NULL
        } else {
            wn <- suppressWarnings(as.integer(wv[1]))
            if (!is.na(wn) && wn >= 0) attr(variable, "width") <- wn
        }

        dv <- signal$decimals
        if (is.null(dv) || (is.atomic(dv) && length(dv) && is.na(dv[1])) || identical(as.character(dv)[1], "")) {
            attr(variable, "decimals") <- NULL
        } else {
            dn <- suppressWarnings(as.integer(dv[1]))
            if (!is.na(dn) && dn >= 0) attr(variable, "decimals") <- dn
        }

        ds[[nm]] <- variable
        updated <- updated + 1L
    }

    assign("dataset", ds, envir = .GlobalEnv)
    return(list(ok = TRUE, updated = updated))
}   

env$get_codebook_section_xml_b64 <- function(section) {
    admisc::stopError("Deprecated in JS-first mode: section XML export is handled in JS.")
}

env$load_embedded_dataset_b64 <- function(b64) {
    mp_env <- as.environment("MetadataPublisher")

    set_cb_dataset_missing <- function(flag) {
        if (!exists("codeBook", envir = mp_env, inherits = FALSE)) return(invisible(NULL))
        cb <- get("codeBook", envir = mp_env, inherits = FALSE)
        if (is.null(cb$.extra) || !is.list(cb$.extra)) cb$.extra <- list()
        cb$.extra$dataset_missing <- isTRUE(flag)
        assign("codeBook", cb, envir = mp_env)
        invisible(NULL)
    }

    if (missing(b64) || is.null(b64)) b64 <- ""
    b64 <- as.character(b64)[1]
    b64 <- gsub("\\s+", "", b64, perl = TRUE)

    if (!nzchar(b64)) {
        if (exists("dataset", envir = mp_env, inherits = FALSE)) {
            rm("dataset", envir = mp_env)
        }
        set_dataset_origin("unknown")
        set_cb_dataset_missing(TRUE)
        return(list(ok = TRUE, loaded = FALSE))
    }

    tc <- admisc::tryCatchWEM({
        data <- unserialize(
            memDecompress(
                base64enc::base64decode(b64),
                type = "gzip"
            )
        )

        if (!inherits(data, "data.frame")) {
            data <- as.data.frame(data, stringsAsFactors = FALSE)
        }

        assign("dataset", data, envir = mp_env)
        set_dataset_origin("xml")
        set_cb_dataset_missing(FALSE)

        list(ok = TRUE, loaded = TRUE, nvar = ncol(data))
    }, capture = TRUE)

    if (!is.null(tc$error)) {
        if (exists("dataset", envir = mp_env, inherits = FALSE)) {
            rm("dataset", envir = mp_env)
        }
        set_dataset_origin("unknown")
        set_cb_dataset_missing(TRUE)
        return(list(ok = TRUE, loaded = FALSE))
    }

    tc$value
}

env$load_embedded_dataset_b64_file <- function(path) {
    if (
        missing(path) ||
        is.null(path) ||
        !is.character(path) ||
        length(path) != 1
    ) {
        admisc::stopError("Path is missing.")
    }

    p <- as.character(path)[1]
    if (!nzchar(trimws(p)) || !file.exists(p)) {
        admisc::stopError("Source file not found.")
    }

    tc <- admisc::tryCatchWEM({
        con <- file(p, open = "r", encoding = "UTF-8")
        on.exit(try(close(con), silent = TRUE), add = TRUE)
        b64 <- readLines(con, warn = FALSE)
        b64 <- paste(b64, collapse = "")
        load_embedded_dataset_b64(b64)
    }, capture = TRUE)

    if (!is.null(tc$error)) {
        return(load_embedded_dataset_b64(""))
    }

    tc$value
}

env$get_embedded_dataset_b64 <- function() {
    mp_env <- as.environment("MetadataPublisher")
    if (!exists("dataset", envir = mp_env, inherits = FALSE)) {
        return("")
    }

    ds <- get("dataset", envir = mp_env, inherits = FALSE)
    tc <- admisc::tryCatchWEM({
        raw <- serialize(ds, NULL)
        gz <- memCompress(raw, type = "gzip")
        base64enc::base64encode(gz)
    }, capture = TRUE)

    if (!is.null(tc$error) || is.null(tc$value) || !length(tc$value)) {
        return("")
    }
    as.character(tc$value)[1]
}

env$get_dataDscr_payload <- function() {
    if (!exists("dataset", envir = .GlobalEnv)) {
        return(list(vars = list()))
    }

    ds <- get("dataset", envir = .GlobalEnv)
    if (is.null(ds) || !inherits(ds, "data.frame")) {
        return(list(vars = list()))
    }

    vars <- lapply(names(ds), function(nm) {
        variable <- ds[[nm]]
        ctype <- DDIwR::checkType(variable)

        lab <- attr(variable, "label", exact = TRUE)
        if (is.null(lab) || !length(lab)) lab <- ""
        lab <- as.character(lab)[1]

        w <- attr(variable, "width", exact = TRUE)
        d <- attr(variable, "decimals", exact = TRUE)
        w <- if (is.null(w) || !length(w)) NA_integer_ else suppressWarnings(as.integer(w[1]))
        d <- if (is.null(d) || !length(d)) NA_integer_ else suppressWarnings(as.integer(d[1]))

        labels_attr <- attr(variable, "labels", exact = TRUE)
        label_rows <- list()
        if (!is.null(labels_attr) && length(labels_attr) > 0) {
            vals <- unname(labels_attr)
            lbs <- names(labels_attr)
            if (is.null(lbs) || length(lbs) != length(vals)) lbs <- as.character(vals)
            for (i in seq_along(vals)) {
                label_rows[[length(label_rows) + 1L]] <- list(
                    value = as.character(vals[[i]])[1],
                    label = as.character(lbs[[i]])[1]
                )
            }
        }

        mv <- NULL
        tc_mv <- admisc::tryCatchWEM(mv <- declared::missing_values(variable), capture = TRUE)
        if (!is.null(tc_mv$error)) mv <- attr(variable, "na_values", exact = TRUE)
        if (is.null(mv)) mv <- c()
        mv <- as.character(unname(mv))

        mr <- NULL
        tc_mr <- admisc::tryCatchWEM(mr <- declared::missing_range(variable), capture = TRUE)
        if (!is.null(tc_mr$error)) mr <- attr(variable, "na_range", exact = TRUE)
        if (is.null(mr) || length(mr) < 2) mr <- c(NA, NA)
        mr <- suppressWarnings(as.numeric(mr))

        freq_rows <- list()
        # declared stores user-missing as NA in data, with metadata in attributes.
        # undeclare(..., drop=TRUE) restores original values (incl. missings) for counting.
        x_count <- admisc::tryCatchWEM(declared::undeclare(variable, drop = TRUE), capture = TRUE)
        if (!is.null(x_count$error) || is.null(x_count$value)) x_count <- list(value = variable)
        x_count <- x_count$value
        count_for_value <- function(x, val_chr) {
            if (is.null(x) || !length(x)) return(0L)
            v <- as.character(val_chr)[1]
            if (!nzchar(v) || tolower(v) %in% c("na", "nan", "null")) {
                return(as.integer(sum(is.na(x))))
            }
            xv_num <- suppressWarnings(admisc::asNumeric(x))
            vv_num <- suppressWarnings(admisc::asNumeric(v))
            if (!all(is.na(xv_num)) && !is.na(vv_num)) {
                return(as.integer(sum(!is.na(xv_num) & xv_num == vv_num)))
            }
            xv_chr <- as.character(x)
            as.integer(sum(!is.na(xv_chr) & xv_chr == v))
        }
        if (length(label_rows)) {
            for (lr in label_rows) {
                vv <- as.character(lr$value)[1]
                ff <- count_for_value(x_count, vv)
                freq_rows[[length(freq_rows) + 1L]] <- list(
                    value = vv,
                    freq = ff
                )
            }
        }

        list(
            name = nm,
            label = lab,
            type = as.character(ctype)[1],
            width = w,
            decimals = d,
            labels = label_rows,
            missing_values = mv,
            missing_range = mr,
            freqs = freq_rows
        )
    })

    list(vars = vars)
}

env$run_cmd <- local({
    mp_env <- as.environment("MetadataPublisher")
    function(cmd, return = TRUE) {
        tc <- admisc::tryCatchWEM({
            ex <- parse(text = cmd)

            # Evaluate all expressions; keep the value of the last one
            val <- NULL
            if (isTRUE(return)) {
                for (i in seq_along(ex)) {
                    val <- eval(ex[[i]], envir = mp_env)
                }

                # Heuristic: if the last top-level expression is an assignment, suppress result
                last <- ex[[length(ex)]]
                if (is.call(last) && identical(as.character(last[[1]]), "<-")) {
                    val <- NULL
                }
                # also handle "=" assignment at top-level (rare, but possible)
                if (is.call(last) && identical(as.character(last[[1]]), "=")) {
                    val <- NULL
                }
            } else {
                for (i in seq_along(ex)) {
                    eval(ex[[i]], envir = mp_env)
                }
            }

            list(ok = TRUE, result = val)
        }, capture = TRUE)
        if (!is.null(tc$error)) {
            tc <- list(ok = FALSE, error = as.character(tc$error)[1])
        } else {
            if (is.null(tc)) {
                tc <- list(ok = TRUE, result = NULL)
            } else {
                tc <- tc$value
            }
        }

        jsonlite::toJSON(
            tc,
            auto_unbox = TRUE,
            null = "null"
        )
    }
})

# Hide the helper reference symbol to avoid polluting the workspace
rm(env)
