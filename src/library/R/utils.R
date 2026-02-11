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
    # indexChildren() matches exact names only, so for xpath segments with indexes (catgry[4])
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
        el <- makeElement(name, content = value, attributes = attrs)
        if (!is.null(children) && is.list(children)) {
            ch <- lapply(children, build_element)
            el <- addChildren(ch, to = el, overwrite = FALSE)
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
            codeBook <<- makePath(xpath, from = codeBook, overwrite = FALSE)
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
                parent <- addChildren(el, to = parent, overwrite = FALSE),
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
                parent <- removeChildren(info$name, from = parent, overwrite = FALSE)
                codeBook <<- update_root(resolved, parent)
            }
            return(NULL)
        }

        if (identical(op, "addAttributes")) {
            if (is.null(attrs)) {
                admisc::stopError("Attributes are missing.")
            }
            updated <- addAttributes(attrs, to = node, overwrite = FALSE)
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "changeAttributes")) {
            if (is.null(attrs)) {
                admisc::stopError("Attributes are missing.")
            }
            updated <- changeAttributes(attrs, from = node, overwrite = FALSE)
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
            updated <- removeAttributes(attrs, from = node, overwrite = FALSE)
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "addContent")) {
            updated <- addContent(value, to = node, overwrite = FALSE)
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "changeContent")) {
            # DDIwR changeContent() fails when the element has no existing text node.
            # This happens for newly-created elements (e.g. var/catgry/catValu, var/catgry/labl)
            # that exist in the tree but don't yet have content.
            updated <- NULL
            tc2 <- admisc::tryCatchWEM(updated <- changeContent(value, to = node, overwrite = FALSE))
            if (!is.null(tc2$error)) {
                msg <- as.character(tc2$error)[1]
                if (grepl("does not have a content to change", msg, ignore.case = TRUE)) {
                    updated <- addContent(value, to = node, overwrite = FALSE)
                } else {
                    admisc::stopError(msg)
                }
            }
            codeBook <<- update_root(resolved, updated)
            return(NULL)
        }

        if (identical(op, "removeContent")) {
            updated <- removeContent(from = node, overwrite = FALSE)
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

env$ensure_codebook <- function() {
    mp_env <- as.environment("MetadataPublisher")

    if (!exists("codeBook", envir = mp_env, inherits = FALSE)) {
        assign(
            "codeBook",
            makeElement("codeBook"),
            envir = mp_env
        )
    }

    cb <- get("codeBook", envir = mp_env)
    if (is.null(cb$.extra) || !is.list(cb$.extra)) {
        cb$.extra <- list(name = "codeBook")
    }
    if (
        is.null(cb$.extra$name) ||
        !is.character(cb$.extra$name) ||
        length(cb$.extra$name) != 1
    ) {
        cb$.extra$name <- "codeBook"
    }

    # Cleanup old development-only scratch storage, if present.
    if (!is.null(cb$.extra$mp_vars)) {
        cb$.extra$mp_vars <- NULL
    }

    assign(
        "codeBook",
        cb,
        envir = mp_env
    )

    cb
}

env$reset_codebook <- function() {
    mp_env <- as.environment("MetadataPublisher")

    cb <- makeElement("codeBook")
    cb$.extra <- list(name = "codeBook")
    cb$.extra$dataset_missing <- TRUE

    assign("codeBook", cb, envir = mp_env)

    # New/untitled codebooks have no source file.
    if (exists("codeBook_source_path", envir = mp_env, inherits = FALSE)) {
        rm("codeBook_source_path", envir = mp_env)
    }
    if (exists("codeBook_source_xml", envir = mp_env, inherits = FALSE)) {
        rm("codeBook_source_xml", envir = mp_env)
    }

    invisible(list(ok = TRUE))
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

# Normalize DDIwR getChildren() output for repeatables.
# When exactly one child exists, getChildren("a/b") returns the element "b" (a list with .extra),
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
    vars <- as_children_list(getChildren("dataDscr/var", from = cb))
    if (is.null(vars) || !is.list(vars) || length(vars) < idx) {
        return(NULL)
    }
    vars[[idx]]
}

env$variable_names <- function() {
    if (exists("dataset", envir = .GlobalEnv)) {
        return(names(dataset))
    }

    cb <- ensure_codebook()
    vars <- as_children_list(getChildren("dataDscr/var", from = cb))
    if (is.null(vars) || !is.list(vars) || length(vars) == 0) {
        return(character())
    }

    out <- sapply(vars, function(v) {
        nm <- attr(v, "name", exact = TRUE)
        if (is.null(nm)) {
            ""
        } else {
            as.character(nm)[1]
        }
    })

    out <- out[nzchar(out)]
    as.character(out)
}

env$list_variables <- function() {
    # on.exit("sink()")
    # sink("~/log.txt")
    # cat("Listing variables...\n")
    if (!exists("dataset", envir = .GlobalEnv)) {
        cb <- ensure_codebook()
        vars <- as_children_list(getChildren("dataDscr/var", from = cb))
        if (is.null(vars) || !is.list(vars) || length(vars) == 0) {
            return(list())
        }

        map_type <- function(v) {
            vf <- getChildren("varFormat", from = v)
            if (is.null(vf) || !is.list(vf)) {
                return(NA_character_)
            }
            t <- attr(vf, "type", exact = TRUE)
            cat <- attr(vf, "category", exact = TRUE)
            if (!is.null(cat) && identical(as.character(cat)[1], "date")) {
                return("Date")
            }
            if (!is.null(t) && identical(as.character(t)[1], "character")) {
                return("String")
            }
            if (!is.null(t) && identical(as.character(t)[1], "numeric")) {
                return("Numeric")
            }
            NA_character_
        }

        parse_format_width <- function(v) {
            vf <- getChildren("varFormat", from = v)
            if (is.null(vf)) {
                return(NA_integer_)
            }
            fmt <- get_element_content(vf)
            if (is.na(fmt) || !nzchar(fmt)) {
                return(NA_integer_)
            }
            nums <- suppressWarnings(as.numeric(unlist(strsplit(substring(fmt, 2), split = "\\."))))
            if (length(nums) == 0 || is.na(nums[1])) {
                return(NA_integer_)
            }
            as.integer(nums[1])
        }

        parse_format_decimals <- function(v) {
            vf <- getChildren("varFormat", from = v)
            if (is.null(vf)) {
                return(NA_integer_)
            }
            fmt <- get_element_content(vf)
            if (is.na(fmt) || !nzchar(fmt)) {
                return(NA_integer_)
            }
            nums <- suppressWarnings(as.numeric(unlist(strsplit(substring(fmt, 2), split = "\\."))))
            if (length(nums) < 2 || is.na(nums[2])) {
                return(NA_integer_)
            }
            as.integer(nums[2])
        }

        cap1 <- function(s) {
            if (is.null(s) || is.na(s) || !nzchar(as.character(s)[1])) {
                return(NA_character_)
            }
            ss <- tolower(trimws(as.character(s)[1]))
            paste0(toupper(substr(ss, 1, 1)), substr(ss, 2, nchar(ss)))
        }

        result <- lapply(vars, function(v) {
            nm <- attr(v, "name", exact = TRUE)
            if (is.null(nm)) {
                nm <- NA_character_
            } else {
                nm <- as.character(nm)[1]
            }
            labl <- getChildren("labl", from = v)
            label <- get_element_content(labl)
            measure <- attr(v, "nature", exact = TRUE)

            if (is.na(label)) {
                label <- NULL
            }

            list(
                name = nm,
                label = label,
                type = map_type(v),
                measure = cap1(measure),
                width = parse_format_width(v),
                decimals = parse_format_decimals(v),
                possible_weight = FALSE
            )
        })

        return(result)
    }

    # cat("Dataset found with", ncol(dataset), "variables.\n")

    measure_width <- function(x) {
        if (admisc::possibleNumeric(x)) {
            x <- max(floor(admisc::asNumeric(x)), na.rm = TRUE)
        }

        return(max(nchar(x), na.rm = TRUE))
    }

    measure_decimals <- function(x) {
        if (admisc::possibleNumeric(x)) {
            x <- admisc::asNumeric(x)
        } else {
            return(NA)
        }

        x <- x[!is.na(x)]
        k <- 0
        y <- x

        # Limit the loop so it can't run forever with floating-point noise
        while (!admisc::wholeNumeric(y) && k < 20) {
            y <- y * 10
            k <- k + 1
        }

        k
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
        measure <- declared::measurement(variable)
        labels <- attr(variable, "labels", exact = TRUE)
        possible_weight <- FALSE

        if (grepl("num", ctype)) {
            possible_weight <- !anyNA(variable) &&
                length(labels) == 0 &&
                all(variable >= 0)
        }

        if (is.null(measure)) {
            measure <- NA
        } else if (grepl("^Unspecified", measure)) {
            if (identical(ctype, "catchar")) {
                measure <- "Nominal"
            } else {
                measure <- NA
            }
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
            } else {
                width <- measure_width(variable)
            }
            if (!is.null(decimals_override)) {
                decimals <- decimals_override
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

env$describe_variable <- function(name, wt = NULL) {

    # on.exit(sink())

    # sink("~/log.txt")

    if (!exists("dataset", envir = .GlobalEnv)) {
        cb <- ensure_codebook()
        vars <- as_children_list(getChildren("dataDscr/var", from = cb))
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
        rng <- getChildren("invalrng/range", from = v)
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
        catgry <- getChildren("catgry", from = v)
        values <- character()
        labels <- character()
        na_values <- character()
        if (!is.null(catgry) && is.list(catgry) && length(catgry) > 0) {
            for (cg in catgry) {
                cv <- getChildren("catValu", from = cg)
                lv <- getChildren("labl", from = cg)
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

        vf <- getChildren("varFormat", from = v)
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

    labels <- attr(variable, "labels", exact = TRUE)

    if (length(labels) > 0) {
        result$categories <- list(
            values = unname(labels)
            , labels = names(labels)
        )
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

    patch <- NULL
    tc <- admisc::tryCatchWEM(patch <- jsonlite::fromJSON(patch_json, simplifyVector = TRUE))
    if (!is.null(tc$error) || !is.list(patch)) {
        admisc::stopError("Invalid patch JSON.")
    }

    mp_env <- as.environment("MetadataPublisher")
    cb <- ensure_codebook()
    backup <- unserialize(serialize(cb, NULL))

    # Helpers
    replace_child_first <- function(parent, child_name, child) {
        positions <- indexChildren(parent, child_name)
        if (length(positions) == 0) {
            parent <- addChildren(child, to = parent, overwrite = FALSE)
            return(parent)
        }
        parent[[positions[1]]] <- child
        attrbs <- attributes(parent)
        attrbs$names <- names(parent)
        attributes(parent) <- attrbs
        parent
    }

    get_first_child <- function(parent, child_name) {
        positions <- indexChildren(parent, child_name)
        if (length(positions) == 0) {
            return(NULL)
        }
        parent[[positions[1]]]
    }

    parse_varformat_numbers <- function(vf) {
        fmt <- get_element_content(vf)
        if (is.na(fmt) || !nzchar(fmt)) {
            return(c(NA_integer_, NA_integer_))
        }
        nums <- suppressWarnings(as.numeric(unlist(strsplit(substring(fmt, 2), split = "\\."))))
        if (length(nums) == 0) {
            return(c(NA_integer_, NA_integer_))
        }
        w <- NA_integer_
        if (!is.na(nums[1])) {
            w <- as.integer(nums[1])
        }
        d <- NA_integer_
        if (length(nums) >= 2 && !is.na(nums[2])) {
            d <- as.integer(nums[2])
        }
        c(w, d)
    }

    old_name <- as.character(name)[1]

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

    # Ensure dataDscr exists
    cb <- makePath("codeBook/dataDscr", from = cb, overwrite = FALSE)

    vars <- as_children_list(getChildren("dataDscr/var", from = cb))
    if (is.null(vars) || !is.list(vars)) {
        vars <- list()
    }

    # Locate existing var by old_name
    idx <- NA_integer_
    for (i in seq_along(vars)) {
        nm <- attr(vars[[i]], "name", exact = TRUE)
        if (!is.null(nm) && identical(as.character(nm)[1], old_name)) {
            idx <- i
            break
        }
    }

    # Name uniqueness check when renaming or creating
    if (!identical(new_name, old_name)) {
        for (i in seq_along(vars)) {
            nm <- attr(vars[[i]], "name", exact = TRUE)
            if (!is.null(nm) && identical(as.character(nm)[1], new_name)) {
                admisc::stopError("A variable with the new name already exists in the codeBook.")
            }
        }
    }

    # Create var if missing
    if (is.na(idx)) {
        idx <- length(vars) + 1L
        cb <- makePath(
            sprintf("codeBook/dataDscr/var[%d]", idx),
            from = cb,
            overwrite = FALSE
        )
    }

    var <- get_var_child_by_index(cb, idx)
    if (is.null(var) || !is.list(var) || is.null(var$.extra)) {
        # Fallback: explicitly create a well-formed <var> node.
        var <- makeElement("var")

        dataDscr <- getChildren("dataDscr", from = cb)
        if (is.null(dataDscr) || !is.list(dataDscr) || is.null(dataDscr$.extra)) {
            assign("codeBook", backup, envir = mp_env)
            admisc::stopError("Failed to resolve dataDscr.")
        }

        positions <- indexChildren(dataDscr, "var")
        if (length(positions) < idx) {
            dataDscr <- addChildren(var, to = dataDscr, overwrite = FALSE)
        } else {
            dataDscr[[positions[idx]]] <- var
            attrbs <- attributes(dataDscr)
            attrbs$names <- names(dataDscr)
            attributes(dataDscr) <- attrbs
        }

        cb$dataDscr <- dataDscr
        attrbs2 <- attributes(cb)
        attrbs2$names <- names(cb)
        attributes(cb) <- attrbs2
    }

    # Ensure ID and name attributes on newly created vars
    if (is.null(attr(var, "ID", exact = TRUE))) {
        var <- addAttributes(
            c(
                ID = generateID(1),
                name = old_name
            ),
            to = var,
            overwrite = FALSE
        )
    }

    # Rename var@name if needed
    if (!identical(new_name, old_name)) {
        var <- changeAttributes(
            c(name = new_name),
            from = var,
            overwrite = FALSE
        )
    }

    # Variable label: var/labl content
    if (!is.null(patch$label)) {
        lab <- patch$label
        if (is.null(lab)) {
            lab <- ""
        }
        if (!is.character(lab)) {
            lab <- as.character(lab)
        }
        lab <- lab[1]
        labl_node <- get_first_child(var, "labl")
        if (is.null(labl_node)) {
            var <- addChildren(
                makeElement("labl", content = lab),
                to = var,
                overwrite = FALSE
            )
        } else {
            labl_node <- changeContent(lab, to = labl_node, overwrite = FALSE)
            var <- replace_child_first(var, "labl", labl_node)
        }
    }

    # Measurement: var@nature
    if (!is.null(patch$measure)) {
        meas <- patch$measure
        if (is.null(meas) || identical(meas, "")) {
            var <- removeAttributes("nature", from = var, overwrite = FALSE)
        } else {
            if (!is.character(meas)) {
                meas <- as.character(meas)
            }
            meas <- tolower(trimws(meas[1]))
            var <- changeAttributes(c(nature = meas), from = var, overwrite = FALSE)
        }
    }

    # Width/decimals inputs (used for varFormat content + dataset display overrides)
    width <- NULL
    if (!is.null(patch$width)) {
        w <- patch$width
        if (is.null(w) || identical(w, "")) {
            width <- NULL
        } else {
            wn <- suppressWarnings(as.integer(w[1]))
            if (!is.na(wn) && wn >= 0) {
                width <- wn
            }
        }
    }

    decimals <- NULL
    if (!is.null(patch$decimals)) {
        d <- patch$decimals
        if (is.null(d) || identical(d, "")) {
            decimals <- NULL
        } else {
            dn <- suppressWarnings(as.integer(d[1]))
            if (!is.na(dn) && dn >= 0) {
                decimals <- dn
            }
        }
    }

    # Type and varFormat
    if (
        !is.null(patch$type) ||
        !is.null(patch$width) ||
        !is.null(patch$decimals)
    ) {
        vft <- NULL
        vfmt <- NULL
        vfschema <- NULL
        vfcat <- NULL

        current_vf <- get_first_child(var, "varFormat")
        current_nums <- c(NA_integer_, NA_integer_)
        if (!is.null(current_vf)) {
            current_nums <- parse_varformat_numbers(current_vf)
        }

        if (is.null(width)) {
            if (!is.na(current_nums[1])) {
                width <- current_nums[1]
            }
        }
        if (is.null(decimals)) {
            if (!is.na(current_nums[2])) {
                decimals <- current_nums[2]
            }
        }

        t <- NULL
        if (!is.null(patch$type)) {
            t <- tolower(trimws(as.character(patch$type)[1]))
        } else if (!is.null(current_vf)) {
            tattr <- attr(current_vf, "type", exact = TRUE)
            if (!is.null(tattr)) {
                if (identical(as.character(tattr)[1], "character")) {
                    t <- "string"
                } else if (identical(as.character(tattr)[1], "numeric")) {
                    t <- "numeric"
                }
            }
        }

        if (identical(t, "string") || identical(t, "character")) {
            vft <- "character"
            if (!is.null(width)) {
                vfmt <- paste0("A", width)
            }
            var <- removeAttributes("dcml", from = var, overwrite = FALSE)
        } else if (identical(t, "date")) {
            vft <- "numeric"
            vfschema <- "ISO"
            vfcat <- "date"
            vfmt <- "ISO dates"
            var <- removeAttributes("dcml", from = var, overwrite = FALSE)
        } else if (identical(t, "numeric") || identical(t, "double") || identical(t, "number")) {
            vft <- "numeric"
            if (!is.null(width)) {
                if (is.null(decimals)) {
                    vfmt <- paste0("F", width)
                } else {
                    vfmt <- paste0("F", width, ".", decimals)
                }
            }
            if (!is.null(decimals)) {
                var <- changeAttributes(c(dcml = as.character(decimals)), from = var, overwrite = FALSE)
            } else {
                var <- removeAttributes("dcml", from = var, overwrite = FALSE)
            }
        }

        if (!is.null(vft)) {
            vf_attrs <- c(type = vft)
            if (!is.null(vfschema)) {
                vf_attrs <- c(vf_attrs, schema = vfschema)
            }
            if (!is.null(vfcat)) {
                vf_attrs <- c(vf_attrs, category = vfcat)
            }

            vf_node <- current_vf
            if (is.null(vf_node)) {
                vf_node <- makeElement("varFormat")
            }
            if (!is.null(vfmt) && nzchar(vfmt)) {
                if (is.na(get_element_content(vf_node))) {
                    vf_node <- addContent(vfmt, to = vf_node, overwrite = FALSE)
                } else {
                    vf_node <- changeContent(vfmt, to = vf_node, overwrite = FALSE)
                }
            } else {
                vf_node <- removeContent(from = vf_node, overwrite = FALSE)
            }
            vf_node <- changeAttributes(vf_attrs, from = vf_node, overwrite = FALSE)
            var <- replace_child_first(var, "varFormat", vf_node)
        }
    }

    # Write back var into codeBook
    dataDscr <- getChildren("dataDscr", from = cb)
    positions <- indexChildren(dataDscr, "var")
    if (length(positions) < idx) {
        assign("codeBook", backup, envir = mp_env)
        admisc::stopError("Failed to locate var position for update.")
    }
    dataDscr[[positions[idx]]] <- var
    attrbs <- attributes(dataDscr)
    attrbs$names <- names(dataDscr)
    attributes(dataDscr) <- attrbs
    cb$dataDscr <- dataDscr
    attrbs2 <- attributes(cb)
    attrbs2$names <- names(cb)
    attributes(cb) <- attrbs2

    assign("codeBook", cb, envir = mp_env)

    # Sync to dataset when available (best-effort)
    if (exists("dataset", envir = .GlobalEnv)) {
        ds <- get("dataset", envir = .GlobalEnv)
        if (is.list(ds) || is.data.frame(ds)) {
            if (is.element(old_name, names(ds))) {
                if (!identical(new_name, old_name)) {
                    if (!is.element(new_name, names(ds))) {
                        names(ds)[names(ds) == old_name] <- new_name
                    }
                }

                variable <- ds[[new_name]]

                # Preserve key metadata across conversions
                keep_meta <- function(x) {
                    tc <- NULL
                    list(
                        label = attr(x, "label", exact = TRUE),
                        labels = attr(x, "labels", exact = TRUE),
                        na_values = {
                            tc <- admisc::tryCatchWEM(declared::missing_values(x), capture = TRUE)
                            if (!is.null(tc$error)) {
                                attr(x, "na_values", exact = TRUE)
                            } else {
                                tc$value
                            }
                        },
                        na_range = {
                            tc <- admisc::tryCatchWEM(declared::missing_range(x), capture = TRUE)
                            if (!is.null(tc$error)) {
                                attr(x, "na_range", exact = TRUE)
                            } else {
                                tc$value
                            }
                        },
                        measurement = {
                            tc <- admisc::tryCatchWEM(declared::measurement(x), capture = TRUE)
                            if (!is.null(tc$error)) {
                                attr(x, "measurement", exact = TRUE)
                            } else {
                                tc$value
                            }
                        },
                        width = attr(x, "width", exact = TRUE),
                        decimals = attr(x, "decimals", exact = TRUE),
                        mp_doc_state = attr(x, "mp_doc_state", exact = TRUE)
                    )
                }

                restore_meta <- function(x, meta) {
                    if (!is.null(meta$label)) {
                        attr(x, "label") <- meta$label
                    }
                    if (!is.null(meta$labels)) {
                        attr(x, "labels") <- meta$labels
                    }
                    if (!is.null(meta$width)) {
                        attr(x, "width") <- meta$width
                    }
                    if (!is.null(meta$decimals)) {
                        attr(x, "decimals") <- meta$decimals
                    }
                    if (!is.null(meta$mp_doc_state)) {
                        attr(x, "mp_doc_state") <- meta$mp_doc_state
                    }
                    tc <- admisc::tryCatchWEM(declared::missing_values(x) <- meta$na_values)
                    if (!is.null(tc$error)) {
                        attr(x, "na_values") <- meta$na_values
                    }
                    tc <- admisc::tryCatchWEM(declared::missing_range(x) <- meta$na_range)
                    if (!is.null(tc$error)) {
                        attr(x, "na_range") <- meta$na_range
                    }
                    tc <- admisc::tryCatchWEM(declared::measurement(x) <- meta$measurement)
                    if (!is.null(tc$error)) {
                        attr(x, "measurement") <- meta$measurement
                    }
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
                        if (!is.null(tc$error)) {
                            converted <- variable
                        } else {
                            converted <- tc$value
                        }
                    }
                    variable <- restore_meta(converted, meta)
                }

                if (!is.null(patch$label)) {
                    lab <- patch$label
                    if (is.null(lab)) {
                        lab <- ""
                    }
                    if (!is.character(lab)) {
                        lab <- as.character(lab)
                    }
                    attr(variable, "label") <- lab[1]
                }

                if (!is.null(patch$measure)) {
                    meas <- patch$measure
                    if (is.null(meas) || identical(meas, "")) {
                        tc <- admisc::tryCatchWEM(declared::measurement(variable) <- NULL)
                        if (!is.null(tc$error)) {
                            attr(variable, "measurement") <- NULL
                        }
                    } else {
                        if (!is.character(meas)) {
                            meas <- as.character(meas)
                        }
                        tc <- admisc::tryCatchWEM(declared::measurement(variable) <- meas[1])
                        if (!is.null(tc$error)) {
                            attr(variable, "measurement") <- meas[1]
                        }
                    }
                }

                if (!is.null(patch$width)) {
                    w <- patch$width
                    if (is.null(w) || identical(w, "")) {
                        attr(variable, "width") <- NULL
                    } else {
                        wn <- suppressWarnings(as.integer(w[1]))
                        if (!is.na(wn) && wn >= 0) {
                            attr(variable, "width") <- wn
                        }
                    }
                }

                if (!is.null(patch$decimals)) {
                    d <- patch$decimals
                    if (is.null(d) || identical(d, "")) {
                        attr(variable, "decimals") <- NULL
                    } else {
                        dn <- suppressWarnings(as.integer(d[1]))
                        if (!is.na(dn) && dn >= 0) {
                            attr(variable, "decimals") <- dn
                        }
                    }
                }

                ds[[new_name]] <- variable
                assign("dataset", ds, envir = .GlobalEnv)
            }
        }
    }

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

    mp_env <- as.environment("MetadataPublisher")
    cb <- ensure_codebook()
    backup <- unserialize(serialize(cb, NULL))

    replace_child_first <- function(parent, child_name, child) {
        positions <- indexChildren(parent, child_name)
        if (length(positions) == 0) {
            parent <- addChildren(child, to = parent, overwrite = FALSE)
            return(parent)
        }
        parent[[positions[1]]] <- child
        attrbs <- attributes(parent)
        attrbs$names <- names(parent)
        attributes(parent) <- attrbs
        parent
    }

    var_name <- as.character(name)[1]

    cb <- makePath("codeBook/dataDscr", from = cb, overwrite = FALSE)

    vars <- as_children_list(getChildren("dataDscr/var", from = cb))
    if (is.null(vars) || !is.list(vars)) {
        vars <- list()
    }

    idx <- NA_integer_
    for (i in seq_along(vars)) {
        nm <- attr(vars[[i]], "name", exact = TRUE)
        if (!is.null(nm) && identical(as.character(nm)[1], var_name)) {
            idx <- i
            break
        }
    }

    if (is.na(idx)) {
        idx <- length(vars) + 1L
        cb <- makePath(
            sprintf("codeBook/dataDscr/var[%d]", idx),
            from = cb,
            overwrite = FALSE
        )
    }

    var <- get_var_child_by_index(cb, idx)
    if (is.null(var) || !is.list(var) || is.null(var$.extra)) {
        # Fallback: explicitly create a well-formed <var> node.
        # This can happen when codeBook was loaded with ignore="dataDscr" and makePath
        # creates a placeholder without the DDIwR `.extra` marker.
        var <- makeElement("var")

        dataDscr <- getChildren("dataDscr", from = cb)
        if (is.null(dataDscr) || !is.list(dataDscr) || is.null(dataDscr$.extra)) {
            assign("codeBook", backup, envir = mp_env)
            admisc::stopError("Failed to resolve dataDscr.")
        }

        positions <- indexChildren(dataDscr, "var")
        if (length(positions) < idx) {
            dataDscr <- addChildren(var, to = dataDscr, overwrite = FALSE)
        } else {
            dataDscr[[positions[idx]]] <- var
            attrbs <- attributes(dataDscr)
            attrbs$names <- names(dataDscr)
            attributes(dataDscr) <- attrbs
        }

        cb$dataDscr <- dataDscr
        attrbs2 <- attributes(cb)
        attrbs2$names <- names(cb)
        attributes(cb) <- attrbs2
    }
    if (is.null(attr(var, "ID", exact = TRUE))) {
        var <- addAttributes(
            c(
                ID = generateID(1),
                name = var_name
            ),
            to = var,
            overwrite = FALSE
        )
    }

    # Normalize values + labels
    values <- payload$values
    labels <- payload$labels

    if (!is.null(values) && !is.list(values) && !is.atomic(values)) {
        values <- NULL
    }
    if (!is.null(labels) && !is.list(labels) && !is.atomic(labels)) {
        labels <- NULL
    }

    if (is.null(values)) {
        values <- character()
    } else {
        values <- as.character(unlist(values, use.names = FALSE))
    }
    if (is.null(labels)) {
        labels <- character()
    } else {
        labels <- as.character(unlist(labels, use.names = FALSE))
    }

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
    if (!is.null(mv) && !is.list(mv) && !is.atomic(mv)) {
        mv <- NULL
    }
    if (is.null(mv)) {
        mv <- character()
    } else {
        mv <- as.character(unlist(mv, use.names = FALSE))
    }
    mv <- mv[nzchar(trimws(mv))]

    mr <- payload$missing_range
    na_range <- NULL
    if (
        !is.null(mr) &&
        is.list(mr) &&
        !is.null(mr$min) &&
        !is.null(mr$max)
    ) {
        mn <- suppressWarnings(admisc::asNumeric(mr$min))
        mx <- suppressWarnings(admisc::asNumeric(mr$max))
        if (
            length(mn) &&
            length(mx) &&
            is.finite(mn[1]) &&
            is.finite(mx[1])
        ) {
            na_range <- c(mn[1], mx[1])
        }
    }

    # Update categories without wiping multilingual labl[@xml:lang] variants.
    existing_cats <- as_children_list(getChildren("catgry", from = var))
    existing_map <- list()
    if (length(existing_cats) > 0) {
        for (cg in existing_cats) {
            cv <- getChildren("catValu", from = cg)
            key <- get_element_content(cv)
            if (!is.na(key) && nzchar(trimws(as.character(key)[1]))) {
                k <- as.character(key)[1]
                if (is.null(existing_map[[k]])) {
                    existing_map[[k]] <- cg
                }
            }
        }
    }

    label_by_value <- list()
    if (length(values) > 0) {
        for (i in seq_along(values)) {
            label_by_value[[values[i]]] <- labels[i]
        }
    }

    missing_only <- setdiff(mv, values)
    desired <- c(values, missing_only)
    keep_nodes <- list()
    missing_set <- unique(mv)

    # Helpers for catgry
    set_catvalu <- function(cg, value_text) {
        cv <- getChildren("catValu", from = cg)
        if (is.null(cv)) {
            cg <- addChildren(makeElement("catValu", content = value_text), to = cg, overwrite = FALSE)
        } else {
            # DDIwR changeContent() errors if the element has no existing text node.
            if (is.na(get_element_content(cv))) {
                cv <- addContent(value_text, to = cv, overwrite = FALSE)
            } else {
                cv <- changeContent(value_text, to = cv, overwrite = FALSE)
            }
            cg <- replace_child_first(cg, "catValu", cv)
        }
        cg
    }

    set_missing_attr <- function(cg, is_missing) {
        if (isTRUE(is_missing)) {
            # changeAttributes() errors if the attribute doesn't exist yet.
            if (is.null(attr(cg, "missing", exact = TRUE))) {
                cg <- addAttributes(c(missing = "Y"), to = cg, overwrite = FALSE)
            } else {
                cg <- changeAttributes(c(missing = "Y"), from = cg, overwrite = FALSE)
            }
        } else {
            cg <- removeAttributes("missing", from = cg, overwrite = FALSE)
        }
        cg
    }

    set_default_labl <- function(cg, txt) {
        labl_nodes <- as_children_list(getChildren("labl", from = cg))
        target <- NULL
        target_pos <- NA_integer_
        if (length(labl_nodes) > 0) {
            positions <- indexChildren(cg, "labl")
            for (i in seq_along(labl_nodes)) {
                lg <- attr(labl_nodes[[i]], "xml:lang", exact = TRUE)
                if (is.null(lg) || !nzchar(trimws(as.character(lg)[1]))) {
                    target <- labl_nodes[[i]]
                    target_pos <- positions[i]
                    break
                }
            }
        }
        if (is.null(target)) {
            cg <- addChildren(makeElement("labl", content = txt), to = cg, overwrite = FALSE)
        } else {
            # DDIwR changeContent() errors if the element has no existing text node.
            if (is.na(get_element_content(target))) {
                target <- addContent(txt, to = target, overwrite = FALSE)
            } else {
                target <- changeContent(txt, to = target, overwrite = FALSE)
            }
            if (is.finite(target_pos)) {
                cg[[target_pos]] <- target
                attrbs <- attributes(cg)
                attrbs$names <- names(cg)
                attributes(cg) <- attrbs
            }
        }
        cg
    }

    if (length(desired) > 0) {
        for (val in desired) {
            cg <- existing_map[[val]]
            if (is.null(cg)) {
                cg <- makeElement("catgry")
            }
            cg <- set_catvalu(cg, val)
            cg <- set_missing_attr(cg, val %in% missing_set)
            # Only update the default label for values managed by the Labels editor.
            if (val %in% values) {
                if (is.null(label_by_value[[val]])) {
                    cg <- set_default_labl(cg, "")
                } else {
                    cg <- set_default_labl(cg, as.character(label_by_value[[val]])[1])
                }
            }
            keep_nodes[[length(keep_nodes) + 1]] <- cg
        }
    }

    # Replace catgry children in one shot to preserve subtrees, while dropping removed codes.
    var <- removeChildren("catgry", from = var, overwrite = FALSE)
    if (length(keep_nodes) > 0) {
        var <- addChildren(keep_nodes, to = var, overwrite = FALSE)
    }

    # Missing range -> invalrng/range
    if (!is.null(na_range) && length(na_range) == 2) {
        units <- "REAL"
        if (all(is.finite(na_range)) && all(admisc::wholeNumeric(na_range))) {
            units <- "INT"
        }
        rng <- makeElement("range")
        if (!is.finite(na_range[1])) {
            rng <- addAttributes(
                c(UNITS = units, max = as.character(na_range[2])),
                to = rng,
                overwrite = FALSE
            )
        } else if (!is.finite(na_range[2])) {
            rng <- addAttributes(
                c(UNITS = units, min = as.character(na_range[1])),
                to = rng,
                overwrite = FALSE
            )
        } else {
            rng <- addAttributes(
                c(UNITS = units, min = as.character(na_range[1]), max = as.character(na_range[2])),
                to = rng,
                overwrite = FALSE
            )
        }
        inv <- makeElement("invalrng")
        inv <- addChildren(rng, to = inv, overwrite = FALSE)
        var <- replace_child_first(var, "invalrng", inv)
    } else {
        var <- removeChildren("invalrng", from = var, overwrite = FALSE)
    }

    # Write back var into codeBook
    dataDscr <- getChildren("dataDscr", from = cb)
    positions <- indexChildren(dataDscr, "var")
    if (length(positions) < idx) {
        assign("codeBook", backup, envir = mp_env)
        admisc::stopError("Failed to locate var position for update.")
    }
    dataDscr[[positions[idx]]] <- var
    attrbs <- attributes(dataDscr)
    attrbs$names <- names(dataDscr)
    attributes(dataDscr) <- attrbs
    cb$dataDscr <- dataDscr
    attrbs2 <- attributes(cb)
    attrbs2$names <- names(cb)
    attributes(cb) <- attrbs2

    assign("codeBook", cb, envir = mp_env)

    # Sync to dataset when available (best-effort)
    if (exists("dataset", envir = .GlobalEnv)) {
        ds <- get("dataset", envir = .GlobalEnv)
        if ((is.list(ds) || is.data.frame(ds)) && is.element(var_name, names(ds))) {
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
        }
    }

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
    mp_env <- as.environment("MetadataPublisher")
    cb <- ensure_codebook()
    backup <- unserialize(serialize(cb, NULL))

    var_name <- as.character(name)[1]

    cb <- makePath("codeBook/dataDscr", from = cb, overwrite = FALSE)

    vars <- as_children_list(getChildren("dataDscr/var", from = cb))
    if (is.null(vars) || !is.list(vars)) {
        vars <- list()
    }

    idx <- NA_integer_
    for (i in seq_along(vars)) {
        nm <- attr(vars[[i]], "name", exact = TRUE)
        if (!is.null(nm) && identical(as.character(nm)[1], var_name)) {
            idx <- i
            break
        }
    }

    if (is.na(idx)) {
        idx <- length(vars) + 1L
        cb <- makePath(
            sprintf("codeBook/dataDscr/var[%d]", idx),
            from = cb,
            overwrite = FALSE
        )
    }

    var <- get_var_child_by_index(cb, idx)
    if (is.null(var) || !is.list(var) || is.null(var$.extra)) {
        # Fallback: explicitly create a well-formed <var> node.
        var <- makeElement("var")

        dataDscr <- getChildren("dataDscr", from = cb)
        if (is.null(dataDscr) || !is.list(dataDscr) || is.null(dataDscr$.extra)) {
            assign("codeBook", backup, envir = mp_env)
            admisc::stopError("Failed to resolve dataDscr.")
        }

        positions <- indexChildren(dataDscr, "var")
        if (length(positions) < idx) {
            dataDscr <- addChildren(var, to = dataDscr, overwrite = FALSE)
        } else {
            dataDscr[[positions[idx]]] <- var
            attrbs <- attributes(dataDscr)
            attrbs$names <- names(dataDscr)
            attributes(dataDscr) <- attrbs
        }

        cb$dataDscr <- dataDscr
        attrbs2 <- attributes(cb)
        attrbs2$names <- names(cb)
        attributes(cb) <- attrbs2
    }
    if (is.null(attr(var, "ID", exact = TRUE))) {
        var <- addAttributes(
            c(
                ID = generateID(1),
                name = var_name
            ),
            to = var,
            overwrite = FALSE
        )
    }

    # Upsert var/notes[@type="mp_doc_state"]
    notes_nodes <- getChildren("notes", from = var)
    target <- NULL
    target_pos <- NA_integer_
    if (!is.null(notes_nodes) && is.list(notes_nodes)) {
        positions <- indexChildren(var, "notes")
        if (is.element(".extra", names(notes_nodes))) {
            notes_nodes <- list(notes_nodes)
        }
        for (i in seq_along(notes_nodes)) {
            tp <- attr(notes_nodes[[i]], "type", exact = TRUE)
            if (!is.null(tp) && identical(as.character(tp)[1], "mp_doc_state")) {
                target <- notes_nodes[[i]]
                target_pos <- positions[i]
                break
            }
        }
    }

    if (is.null(target)) {
        target <- makeElement(
            "notes",
            attributes = c(type = "mp_doc_state"),
            content = doc_json
        )
        var <- addChildren(target, to = var, overwrite = FALSE)
    } else {
        if (is.na(get_element_content(target))) {
            target <- addContent(doc_json, to = target, overwrite = FALSE)
        } else {
            target <- changeContent(doc_json, to = target, overwrite = FALSE)
        }
        if (is.finite(target_pos)) {
            var[[target_pos]] <- target
            attrbs <- attributes(var)
            attrbs$names <- names(var)
            attributes(var) <- attrbs
        }
    }

    dataDscr <- getChildren("dataDscr", from = cb)
    positions <- indexChildren(dataDscr, "var")
    if (length(positions) < idx) {
        assign("codeBook", backup, envir = mp_env)
        admisc::stopError("Failed to locate var position for update.")
    }
    dataDscr[[positions[idx]]] <- var
    attrbs <- attributes(dataDscr)
    attrbs$names <- names(dataDscr)
    attributes(dataDscr) <- attrbs
    cb$dataDscr <- dataDscr
    attrbs2 <- attributes(cb)
    attrbs2$names <- names(cb)
    attributes(cb) <- attrbs2

    assign("codeBook", cb, envir = mp_env)

    if (exists("dataset", envir = .GlobalEnv)) {
        ds <- get("dataset", envir = .GlobalEnv)
        if (is.element(name, names(ds))) {
            variable <- ds[[name]]
            attr(variable, "mp_doc_state") <- doc_json
            ds[[name]] <- variable
            assign("dataset", ds, envir = .GlobalEnv)
        }
    }

    return(list(ok = TRUE))
}

env$apply_variable_doc_cmd <- function(name, cmd_json) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }
    if (
        missing(cmd_json) ||
        is.null(cmd_json) ||
        !is.character(cmd_json) ||
        length(cmd_json) != 1
    ) {
        admisc::stopError("Command JSON is missing.")
    }

    mp_env <- as.environment("MetadataPublisher")
    cb <- ensure_codebook()
    backup <- unserialize(serialize(cb, NULL))

    var_name <- as.character(name)[1]

    # Best-effort: hydrate the full var subtree from the original XML before
    # applying Documentation commands, so XML-only content (ex. qstnLit) is not
    # lost when the in-memory codeBook was loaded with ignore = "dataDscr".
    hydrated <- NULL
    if (exists("mp_doc_hydrated_vars", envir = mp_env, inherits = FALSE)) {
        hydrated <- get("mp_doc_hydrated_vars", envir = mp_env)
    }
    if (is.null(hydrated) || !is.character(hydrated)) {
        hydrated <- character()
    }
    if (!is.element(var_name, hydrated)) {
        tc <- admisc::tryCatchWEM(hydrate_variable_from_source(var_name, overwrite = FALSE))
        hydrated <- unique(c(hydrated, var_name))
        assign("mp_doc_hydrated_vars", hydrated, envir = mp_env)
    }

    cb <- makePath("codeBook/dataDscr", from = cb, overwrite = FALSE)

    vars <- as_children_list(getChildren("dataDscr/var", from = cb))
    if (is.null(vars) || !is.list(vars)) {
        vars <- list()
    }

    idx <- NA_integer_
    for (i in seq_along(vars)) {
        nm <- attr(vars[[i]], "name", exact = TRUE)
        if (!is.null(nm) && identical(as.character(nm)[1], var_name)) {
            idx <- i
            break
        }
    }

    if (is.na(idx)) {
        idx <- length(vars) + 1L
        cb <- makePath(
            sprintf("codeBook/dataDscr/var[%d]", idx),
            from = cb,
            overwrite = FALSE
        )
    }

    var <- get_var_child_by_index(cb, idx)
    if (is.null(var) || !is.list(var) || is.null(var$.extra)) {
        # Fallback: explicitly create a well-formed <var> node.
        var <- makeElement("var")

        dataDscr <- getChildren("dataDscr", from = cb)
        if (is.null(dataDscr) || !is.list(dataDscr) || is.null(dataDscr$.extra)) {
            assign("codeBook", backup, envir = mp_env)
            admisc::stopError("Failed to resolve dataDscr.")
        }

        positions <- indexChildren(dataDscr, "var")
        if (length(positions) < idx) {
            dataDscr <- addChildren(var, to = dataDscr, overwrite = FALSE)
        } else {
            dataDscr[[positions[idx]]] <- var
            attrbs <- attributes(dataDscr)
            attrbs$names <- names(dataDscr)
            attributes(dataDscr) <- attrbs
        }

        cb$dataDscr <- dataDscr
        attrbs2 <- attributes(cb)
        attrbs2$names <- names(cb)
        attributes(cb) <- attrbs2
    }
    if (is.null(attr(var, "ID", exact = TRUE))) {
        var <- addAttributes(
            c(
                ID = generateID(1),
                name = var_name
            ),
            to = var,
            overwrite = FALSE
        )

        dataDscr <- getChildren("dataDscr", from = cb)
        positions <- indexChildren(dataDscr, "var")
        if (length(positions) < idx) {
            assign("codeBook", backup, envir = mp_env)
            admisc::stopError("Failed to locate var position for update.")
        }
        dataDscr[[positions[idx]]] <- var
        attrbs <- attributes(dataDscr)
        attrbs$names <- names(dataDscr)
        attributes(dataDscr) <- attrbs
        cb$dataDscr <- dataDscr
        attrbs2 <- attributes(cb)
        attrbs2$names <- names(cb)
        attributes(cb) <- attrbs2
        assign("codeBook", cb, envir = mp_env)
    }

    cmd <- NULL
    tc <- admisc::tryCatchWEM(cmd <- jsonlite::fromJSON(cmd_json, simplifyVector = FALSE))
    if (!is.null(tc$error) || is.null(cmd) || !is.list(cmd)) {
        admisc::stopError("Failed to parse command JSON.")
    }

    # Rewrite relative xpath (var/...) to the correct codeBook/dataDscr/var[idx]/... path.
    xp <- cmd$xpath
    if (is.null(xp) || !is.character(xp) || length(xp) != 1) {
        xp <- cmd$path
    }
    if (is.null(xp) || !is.character(xp) || length(xp) != 1) {
        admisc::stopError("Command xpath is missing.")
    }
    xp <- as.character(xp)[1]

    if (!grepl("^codeBook(/|$)", xp)) {
        xp2 <- xp
        xp2 <- sub("^/+", "", xp2)
        xp2 <- sub("^var(/|$)", "", xp2)
        if (nzchar(xp2)) {
            xp2 <- paste0("/", xp2)
        }
        xp <- sprintf("codeBook/dataDscr/var[%d]%s", idx, xp2)
    }

    cmd$xpath <- xp
    cmd$path <- NULL

    cmd2 <- jsonlite::toJSON(cmd, auto_unbox = TRUE, null = "null")

    tc <- admisc::tryCatchWEM(apply_cmd(as.character(cmd2)[1]))
    if (!is.null(tc$error)) {
        assign("codeBook", backup, envir = mp_env)
        admisc::stopError(as.character(tc$error)[1])
    }

    return(list(ok = TRUE))
}

env$apply_variable_doc_cmd_to_fragment_b64 <- function(name, var_b64, xmlns = "", cmd_json) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }
    if (
        missing(var_b64) ||
        is.null(var_b64) ||
        !is.character(var_b64) ||
        length(var_b64) != 1
    ) {
        admisc::stopError("Variable XML (base64) is missing.")
    }
    if (
        missing(cmd_json) ||
        is.null(cmd_json) ||
        !is.character(cmd_json) ||
        length(cmd_json) != 1
    ) {
        admisc::stopError("Command JSON is missing.")
    }

    mp_env <- as.environment("MetadataPublisher")

    # Decode the fragment.
    var_xml <- NULL
    tc <- admisc::tryCatchWEM(var_xml <- rawToChar(jsonlite::base64_dec(as.character(var_b64)[1])))
    if (!is.null(tc$error) || is.null(var_xml) || !nzchar(var_xml)) {
        admisc::stopError("Failed to decode var XML.")
    }

    var_name <- as.character(name)[1]
    mp_debug_log("apply_variable_doc_cmd_to_fragment_b64 start | var=", var_name)
    mp_debug_log("cmd_json=", as.character(cmd_json)[1])

    # Parse to a DDIwR standard <var> element.
    wrapper <- paste0(
        "<mpRoot",
        if (nzchar(trimws(xmlns))) paste0(" ", as.character(xmlns)[1]) else "",
        ">",
        var_xml,
        "</mpRoot>"
    )
    doc <- NULL
    tc <- admisc::tryCatchWEM(doc <- xml2::read_xml(wrapper))
    if (!is.null(tc$error) || is.null(doc)) {
        # Persist the malformed wrapper for inspection.
        tcw <- admisc::tryCatchWEM({
            dbg_path <- file.path(path.expand("~"), paste0("MetadataPublisher-var-parse-fail-", gsub("[^A-Za-z0-9_.-]", "_", var_name), "-", as.integer(Sys.time()), ".xml"))
            cat(wrapper, file = dbg_path)
            mp_debug_log("parse-fail wrapper saved at ", dbg_path)
        }, capture = TRUE)
        err_msg <- if (!is.null(tc$error)) as.character(tc$error)[1] else "unknown parse error"
        mp_debug_log("Failed to parse var XML. error=", err_msg)
        admisc::stopError(paste0("Failed to parse var XML: ", err_msg))
    }
    xmlvar <- xml2::xml_find_first(doc, "/*/*[local-name()='var']")
    if (is.null(xmlvar) || length(xmlvar) == 0) {
        mp_debug_log("No <var> node found in fragment after parse.")
        admisc::stopError("No <var> node found in fragment.")
    }
    # coerceDDI() expects the list to start at the root element; xml2::as_list(xml_node)
    # omits the node name, so parse the <var> subtree as its own document first.
    var_el <- coerceDDI(xml2::as_list(xml2::read_xml(as.character(xmlvar))))
    var_el <- undot_element_names(var_el)
    # Ensure the embedded <var> can be found by apply_variable_doc_cmd() by name.
    # (If the fragment is missing @name or it doesn't match, apply_variable_doc_cmd()
    # creates a new placeholder <var>, and the xpath won't resolve against this fragment.)
    if (is.null(attr(var_el, "name", exact = TRUE)) || !identical(as.character(attr(var_el, "name", exact = TRUE))[1], var_name)) {
        if (is.null(attr(var_el, "name", exact = TRUE))) {
            var_el <- addAttributes(c(name = var_name), to = var_el, overwrite = FALSE)
        } else {
            var_el <- changeAttributes(c(name = var_name), from = var_el, overwrite = FALSE)
        }
    }

    # Save/restore the current global codeBook (this is a transformer helper).
    old_cb <- NULL
    if (exists("codeBook", envir = mp_env, inherits = FALSE)) {
        old_cb <- get("codeBook", envir = mp_env)
    }
    old_hydrated <- NULL
    if (exists("mp_doc_hydrated_vars", envir = mp_env, inherits = FALSE)) {
        old_hydrated <- get("mp_doc_hydrated_vars", envir = mp_env)
    }

    on.exit({
        if (!is.null(old_cb)) {
            assign("codeBook", old_cb, envir = mp_env)
        }
        if (is.null(old_hydrated)) {
            if (exists("mp_doc_hydrated_vars", envir = mp_env, inherits = FALSE)) {
                rm("mp_doc_hydrated_vars", envir = mp_env)
            }
        } else {
            assign("mp_doc_hydrated_vars", old_hydrated, envir = mp_env)
        }
    }, add = TRUE)

    tmp_cb <- makeElement("codeBook")
    tmp_cb <- addChildren(makeElement("dataDscr"), to = tmp_cb, overwrite = FALSE)

    dataDscr <- getChildren("dataDscr", from = tmp_cb)
    if (is.null(dataDscr) || !is.list(dataDscr) || is.null(dataDscr$.extra)) {
        admisc::stopError("Failed to construct dataDscr.")
    }
    dataDscr <- addChildren(var_el, to = dataDscr, overwrite = FALSE)
    tmp_cb$dataDscr <- dataDscr
    attrbs <- attributes(tmp_cb)
    attrbs$names <- names(tmp_cb)
    attributes(tmp_cb) <- attrbs

    assign("codeBook", tmp_cb, envir = mp_env)

    # Prevent apply_variable_doc_cmd() from trying to hydrate from source.
    assign("mp_doc_hydrated_vars", var_name, envir = mp_env)

    # Apply the command, using the normal codeBook patch engine.
    # Do not rely on the free variable `env` being in scope; call via the attached env.
    mp_env$apply_variable_doc_cmd(var_name, as.character(cmd_json)[1])

    cb2 <- get("codeBook", envir = mp_env)
    var2 <- get_var_child_by_index(cb2, 1L)
    if (is.null(var2) || !is.list(var2) || is.null(var2$.extra)) {
        admisc::stopError("Failed to read updated <var>.")
    }

    out_doc <- xml2::as_xml_document(list(var = DDIwR::removeExtra(var2)))
    out_txt <- as.character(out_doc)
    # Strip XML declaration if present.
    lines <- unlist(strsplit(out_txt, "\n", fixed = TRUE))
    if (length(lines) > 0 && grepl("^<\\?xml\\b", lines[1])) {
        lines <- lines[-1]
    }
    out_txt <- paste(lines, collapse = "\n")
    if (grepl("<\\s*>", out_txt, perl = TRUE) || grepl("</\\s*>", out_txt, perl = TRUE)) {
        mp_debug_log("WARNING: output contains empty tag names for var=", var_name)
        tcw2 <- admisc::tryCatchWEM({
            bad_path <- file.path(path.expand("~"), paste0("MetadataPublisher-var-empty-tag-", gsub("[^A-Za-z0-9_.-]", "_", var_name), "-", as.integer(Sys.time()), ".xml"))
            cat(out_txt, file = bad_path)
            mp_debug_log("empty-tag output saved at ", bad_path)
        }, capture = TRUE)
    }
    out_b64 <- jsonlite::base64_enc(charToRaw(out_txt))
    mp_debug_log("apply_variable_doc_cmd_to_fragment_b64 ok | var=", var_name)

    return(list(ok = TRUE, var_b64 = out_b64))
}

env$apply_variable_meta_to_fragment_b64 <- function(name, var_b64, xmlns = "", patch_json) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }
    if (
        missing(var_b64) ||
        is.null(var_b64) ||
        !is.character(var_b64) ||
        length(var_b64) != 1
    ) {
        admisc::stopError("Variable XML (base64) is missing.")
    }
    if (
        missing(patch_json) ||
        is.null(patch_json) ||
        !is.character(patch_json) ||
        length(patch_json) != 1
    ) {
        admisc::stopError("Patch JSON is missing.")
    }

    patch <- NULL
    tc <- admisc::tryCatchWEM(patch <- jsonlite::fromJSON(patch_json, simplifyVector = TRUE))
    if (!is.null(tc$error) || !is.list(patch)) {
        admisc::stopError("Invalid patch JSON.")
    }

    var_xml <- NULL
    tc <- admisc::tryCatchWEM(var_xml <- rawToChar(jsonlite::base64_dec(as.character(var_b64)[1])))
    if (!is.null(tc$error) || is.null(var_xml) || !nzchar(var_xml)) {
        admisc::stopError("Failed to decode var XML.")
    }

    wrapper <- paste0(
        "<mpRoot",
        if (nzchar(trimws(xmlns))) paste0(" ", as.character(xmlns)[1]) else "",
        ">",
        var_xml,
        "</mpRoot>"
    )
    doc <- NULL
    tc <- admisc::tryCatchWEM(doc <- xml2::read_xml(wrapper))
    if (!is.null(tc$error) || is.null(doc)) {
        admisc::stopError("Failed to parse var XML.")
    }
    xmlvar <- xml2::xml_find_first(doc, "/*/*[local-name()='var']")
    if (is.null(xmlvar) || length(xmlvar) == 0) {
        admisc::stopError("No <var> node found in fragment.")
    }

    replace_child_first <- function(parent, child_name, child) {
        positions <- indexChildren(parent, child_name)
        if (length(positions) == 0) {
            parent <- addChildren(child, to = parent, overwrite = FALSE)
            return(parent)
        }
        parent[[positions[1]]] <- child
        attrbs <- attributes(parent)
        attrbs$names <- names(parent)
        attributes(parent) <- attrbs
        parent
    }

    get_first_child <- function(parent, child_name) {
        positions <- indexChildren(parent, child_name)
        if (length(positions) == 0) {
            return(NULL)
        }
        parent[[positions[1]]]
    }

    safe_set_attr <- function(el, key, value) {
        if (is.null(attr(el, key, exact = TRUE))) {
            el <- addAttributes(stats::setNames(c(value), key), to = el, overwrite = FALSE)
        } else {
            el <- changeAttributes(stats::setNames(c(value), key), from = el, overwrite = FALSE)
        }
        el
    }

    safe_remove_attr <- function(el, key) {
        if (!is.null(attr(el, key, exact = TRUE))) {
            el <- removeAttributes(key, from = el, overwrite = FALSE)
        }
        el
    }

    parse_varformat_numbers <- function(vf) {
        fmt <- get_element_content(vf)
        if (is.na(fmt) || !nzchar(fmt)) {
            return(c(NA_integer_, NA_integer_))
        }
        nums <- suppressWarnings(as.numeric(unlist(strsplit(substring(fmt, 2), split = "\\."))))
        if (length(nums) == 0) {
            return(c(NA_integer_, NA_integer_))
        }
        w <- NA_integer_
        if (!is.na(nums[1])) {
            w <- as.integer(nums[1])
        }
        d <- NA_integer_
        if (length(nums) >= 2 && !is.na(nums[2])) {
            d <- as.integer(nums[2])
        }
        c(w, d)
    }

    var_el <- coerceDDI(xml2::as_list(xml2::read_xml(as.character(xmlvar))))
    var_el <- undot_element_names(var_el)

    # Ensure basic attributes
    if (is.null(attr(var_el, "ID", exact = TRUE))) {
        var_el <- addAttributes(c(ID = generateID(1)), to = var_el, overwrite = FALSE)
    }
    if (is.null(attr(var_el, "name", exact = TRUE))) {
        var_el <- addAttributes(c(name = as.character(name)[1]), to = var_el, overwrite = FALSE)
    }

    # Variable label: var/labl content
    if (!is.null(patch$label)) {
        lab <- patch$label
        if (is.null(lab)) {
            lab <- ""
        }
        if (!is.character(lab)) {
            lab <- as.character(lab)
        }
        lab <- lab[1]
        labl_node <- get_first_child(var_el, "labl")
        if (is.null(labl_node)) {
            var_el <- addChildren(
                makeElement("labl", content = lab),
                to = var_el,
                overwrite = FALSE
            )
        } else {
            labl_node <- changeContent(lab, to = labl_node, overwrite = FALSE)
            var_el <- replace_child_first(var_el, "labl", labl_node)
        }
    }

    # Measurement: var@nature
    if (!is.null(patch$measure)) {
        meas <- patch$measure
        if (is.null(meas) || identical(meas, "")) {
            var_el <- safe_remove_attr(var_el, "nature")
        } else {
            if (!is.character(meas)) {
                meas <- as.character(meas)
            }
            meas <- tolower(trimws(meas[1]))
            var_el <- safe_set_attr(var_el, "nature", meas)
        }
    }

    # Width/decimals inputs (used for varFormat content + dcml attribute)
    width <- NULL
    if (!is.null(patch$width)) {
        w <- patch$width
        if (!(is.null(w) || identical(w, ""))) {
            wn <- suppressWarnings(as.integer(w[1]))
            if (!is.na(wn) && wn >= 0) {
                width <- wn
            }
        }
    }
    decimals <- NULL
    if (!is.null(patch$decimals)) {
        d <- patch$decimals
        if (!(is.null(d) || identical(d, ""))) {
            dn <- suppressWarnings(as.integer(d[1]))
            if (!is.na(dn) && dn >= 0) {
                decimals <- dn
            }
        }
    }

    if (
        !is.null(patch$type) ||
        !is.null(patch$width) ||
        !is.null(patch$decimals)
    ) {
        vft <- NULL
        vfmt <- NULL
        vfschema <- NULL
        vfcat <- NULL

        current_vf <- get_first_child(var_el, "varFormat")
        current_nums <- c(NA_integer_, NA_integer_)
        if (!is.null(current_vf)) {
            current_nums <- parse_varformat_numbers(current_vf)
        }
        if (is.null(width) && !is.na(current_nums[1])) width <- current_nums[1]
        if (is.null(decimals) && !is.na(current_nums[2])) decimals <- current_nums[2]

        t <- NULL
        if (!is.null(patch$type)) {
            t <- tolower(trimws(as.character(patch$type)[1]))
        } else if (!is.null(current_vf)) {
            tattr <- attr(current_vf, "type", exact = TRUE)
            if (!is.null(tattr)) {
                if (identical(as.character(tattr)[1], "character")) {
                    t <- "string"
                } else if (identical(as.character(tattr)[1], "numeric")) {
                    t <- "numeric"
                }
            }
        }

        if (identical(t, "string") || identical(t, "character")) {
            vft <- "character"
            if (!is.null(width)) vfmt <- paste0("A", width)
            var_el <- safe_remove_attr(var_el, "dcml")
        } else if (identical(t, "date")) {
            vft <- "numeric"
            vfschema <- "ISO"
            vfcat <- "date"
            vfmt <- "ISO dates"
            var_el <- safe_remove_attr(var_el, "dcml")
        } else if (identical(t, "numeric") || identical(t, "double") || identical(t, "number")) {
            vft <- "numeric"
            if (!is.null(width)) {
                if (is.null(decimals)) {
                    vfmt <- paste0("F", width)
                } else {
                    vfmt <- paste0("F", width, ".", decimals)
                }
            }
            if (!is.null(decimals)) {
                var_el <- safe_set_attr(var_el, "dcml", as.character(decimals))
            } else {
                var_el <- safe_remove_attr(var_el, "dcml")
            }
        }

        if (!is.null(vft)) {
            vf_attrs <- c(type = vft)
            if (!is.null(vfschema)) vf_attrs <- c(vf_attrs, schema = vfschema)
            if (!is.null(vfcat)) vf_attrs <- c(vf_attrs, category = vfcat)

            vf_node <- current_vf
            if (is.null(vf_node)) {
                vf_node <- makeElement("varFormat")
            }
            if (!is.null(vfmt) && nzchar(vfmt)) {
                if (is.na(get_element_content(vf_node))) {
                    vf_node <- addContent(vfmt, to = vf_node, overwrite = FALSE)
                } else {
                    vf_node <- changeContent(vfmt, to = vf_node, overwrite = FALSE)
                }
            } else {
                vf_node <- removeContent(from = vf_node, overwrite = FALSE)
            }

            # Update attributes safely (add or change), and remove stale optional attrs.
            for (k in names(vf_attrs)) {
                vf_node <- safe_set_attr(vf_node, k, vf_attrs[[k]])
            }
            if (is.null(vfschema)) vf_node <- safe_remove_attr(vf_node, "schema")
            if (is.null(vfcat)) vf_node <- safe_remove_attr(vf_node, "category")

            var_el <- replace_child_first(var_el, "varFormat", vf_node)
        }
    }

    out_doc <- xml2::as_xml_document(list(var = DDIwR::removeExtra(var_el)))
    out_txt <- as.character(out_doc)
    lines <- unlist(strsplit(out_txt, "\n", fixed = TRUE))
    if (length(lines) > 0 && grepl("^<\\?xml\\b", lines[1])) {
        lines <- lines[-1]
    }
    out_txt <- paste(lines, collapse = "\n")
    out_b64 <- jsonlite::base64_enc(charToRaw(out_txt))
    return(list(ok = TRUE, var_b64 = out_b64))
}

env$apply_variable_categories_to_fragment_b64 <- function(name, var_b64, xmlns = "", categories_json) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }
    if (
        missing(var_b64) ||
        is.null(var_b64) ||
        !is.character(var_b64) ||
        length(var_b64) != 1
    ) {
        admisc::stopError("Variable XML (base64) is missing.")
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

    var_xml <- NULL
    tc <- admisc::tryCatchWEM(var_xml <- rawToChar(jsonlite::base64_dec(as.character(var_b64)[1])))
    if (!is.null(tc$error) || is.null(var_xml) || !nzchar(var_xml)) {
        admisc::stopError("Failed to decode var XML.")
    }

    wrapper <- paste0(
        "<mpRoot",
        if (nzchar(trimws(xmlns))) paste0(" ", as.character(xmlns)[1]) else "",
        ">",
        var_xml,
        "</mpRoot>"
    )
    doc <- NULL
    tc <- admisc::tryCatchWEM(doc <- xml2::read_xml(wrapper))
    if (!is.null(tc$error) || is.null(doc)) {
        admisc::stopError("Failed to parse var XML.")
    }
    xmlvar <- xml2::xml_find_first(doc, "/*/*[local-name()='var']")
    if (is.null(xmlvar) || length(xmlvar) == 0) {
        admisc::stopError("No <var> node found in fragment.")
    }

    replace_child_first <- function(parent, child_name, child) {
        positions <- indexChildren(parent, child_name)
        if (length(positions) == 0) {
            parent <- addChildren(child, to = parent, overwrite = FALSE)
            return(parent)
        }
        parent[[positions[1]]] <- child
        attrbs <- attributes(parent)
        attrbs$names <- names(parent)
        attributes(parent) <- attrbs
        parent
    }

    set_missing_attr <- function(cg, is_missing) {
        if (isTRUE(is_missing)) {
            if (is.null(attr(cg, "missing", exact = TRUE))) {
                cg <- addAttributes(c(missing = "Y"), to = cg, overwrite = FALSE)
            } else {
                cg <- changeAttributes(c(missing = "Y"), from = cg, overwrite = FALSE)
            }
        } else {
            cg <- removeAttributes("missing", from = cg, overwrite = FALSE)
        }
        cg
    }

    get_element_content_local <- function(el) {
        v <- get_element_content(el)
        if (is.na(v)) return(NA_character_)
        as.character(v)[1]
    }

    var_el <- coerceDDI(xml2::as_list(xml2::read_xml(as.character(xmlvar))))
    var_el <- undot_element_names(var_el)

    # Normalize values + labels
    values <- payload$values
    labels <- payload$labels

    if (!is.null(values) && !is.list(values) && !is.atomic(values)) {
        values <- NULL
    }
    if (!is.null(labels) && !is.list(labels) && !is.atomic(labels)) {
        labels <- NULL
    }

    if (is.null(values)) {
        values <- character()
    } else {
        values <- as.character(unlist(values, use.names = FALSE))
    }
    if (is.null(labels)) {
        labels <- character()
    } else {
        labels <- as.character(unlist(labels, use.names = FALSE))
    }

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
    if (!is.null(mv) && !is.list(mv) && !is.atomic(mv)) {
        mv <- NULL
    }
    if (is.null(mv)) {
        mv <- character()
    } else {
        mv <- as.character(unlist(mv, use.names = FALSE))
    }
    mv <- mv[nzchar(trimws(mv))]

    # Update categories without wiping multilingual labl[@xml:lang] variants.
    existing_cats <- as_children_list(getChildren("catgry", from = var_el))
    existing_map <- list()
    if (length(existing_cats) > 0) {
        for (cg in existing_cats) {
            cv <- getChildren("catValu", from = cg)
            key <- get_element_content_local(cv)
            if (!is.na(key) && nzchar(trimws(as.character(key)[1]))) {
                k <- as.character(key)[1]
                if (is.null(existing_map[[k]])) {
                    existing_map[[k]] <- cg
                }
            }
        }
    }

    label_by_value <- list()
    if (length(values) > 0) {
        for (i in seq_along(values)) {
            label_by_value[[values[i]]] <- labels[i]
        }
    }

    missing_only <- setdiff(mv, values)
    desired <- c(values, missing_only)
    keep_nodes <- list()
    missing_set <- unique(mv)

    set_catvalu <- function(cg, value_text) {
        cv <- getChildren("catValu", from = cg)
        if (is.null(cv)) {
            cg <- addChildren(makeElement("catValu", content = value_text), to = cg, overwrite = FALSE)
        } else {
            # DDIwR changeContent() errors if the element has no existing text node.
            if (is.na(get_element_content(cv))) {
                cv <- addContent(value_text, to = cv, overwrite = FALSE)
            } else {
                cv <- changeContent(value_text, to = cv, overwrite = FALSE)
            }
            cg <- replace_child_first(cg, "catValu", cv)
        }
        cg
    }

    set_default_labl <- function(cg, txt) {
        labl_nodes <- as_children_list(getChildren("labl", from = cg))
        target <- NULL
        target_pos <- NA_integer_
        if (length(labl_nodes) > 0) {
            positions <- indexChildren(cg, "labl")
            for (i in seq_along(labl_nodes)) {
                lg <- attr(labl_nodes[[i]], "xml:lang", exact = TRUE)
                if (is.null(lg) || !nzchar(trimws(as.character(lg)[1]))) {
                    target <- labl_nodes[[i]]
                    target_pos <- positions[i]
                    break
                }
            }
        }
        if (is.null(target)) {
            cg <- addChildren(makeElement("labl", content = txt), to = cg, overwrite = FALSE)
        } else {
            # DDIwR changeContent() errors if the element has no existing text node.
            if (is.na(get_element_content(target))) {
                target <- addContent(txt, to = target, overwrite = FALSE)
            } else {
                target <- changeContent(txt, to = target, overwrite = FALSE)
            }
            if (is.finite(target_pos)) {
                cg[[target_pos]] <- target
                attrbs <- attributes(cg)
                attrbs$names <- names(cg)
                attributes(cg) <- attrbs
            }
        }
        cg
    }

    if (length(desired) > 0) {
        for (val in desired) {
            cg <- existing_map[[val]]
            if (is.null(cg)) {
                cg <- makeElement("catgry")
            }
            cg <- set_catvalu(cg, val)
            cg <- set_missing_attr(cg, val %in% missing_set)
            # Only update the default label for values managed by the Labels editor.
            if (val %in% values) {
                if (is.null(label_by_value[[val]])) {
                    cg <- set_default_labl(cg, "")
                } else {
                    cg <- set_default_labl(cg, as.character(label_by_value[[val]])[1])
                }
            }
            keep_nodes[[length(keep_nodes) + 1]] <- cg
        }
    }

    var_el <- removeChildren("catgry", from = var_el, overwrite = FALSE)
    if (length(keep_nodes) > 0) {
        var_el <- addChildren(keep_nodes, to = var_el, overwrite = FALSE)
    }

    out_doc <- xml2::as_xml_document(list(var = DDIwR::removeExtra(var_el)))
    out_txt <- as.character(out_doc)
    lines <- unlist(strsplit(out_txt, "\n", fixed = TRUE))
    if (length(lines) > 0 && grepl("^<\\?xml\\b", lines[1])) {
        lines <- lines[-1]
    }
    out_txt <- paste(lines, collapse = "\n")
    out_b64 <- jsonlite::base64_enc(charToRaw(out_txt))
    return(list(ok = TRUE, var_b64 = out_b64))
}

env$get_codebook_section_xml_b64 <- function(section) {
    if (
        missing(section) ||
        is.null(section) ||
        !is.character(section) ||
        length(section) != 1
    ) {
        admisc::stopError("Section name is missing.")
    }

    cb <- ensure_codebook()

    section <- as.character(section)[1]
    nodes <- as_children_list(getChildren(section, from = cb))
    if (is.null(nodes) || !is.list(nodes) || length(nodes) == 0) {
        return(list(ok = TRUE, xml_b64 = NULL))
    }

    node <- nodes[[1]]
    if (is.null(node) || !is.list(node) || is.null(node$.extra)) {
        return(list(ok = TRUE, xml_b64 = NULL))
    }

    # Do not leak internal state notes into exported sections.
    if (identical(section, "fileDscr")) {
        notes_nodes <- as_children_list(getChildren("notes", from = node))
        if (length(notes_nodes) > 0) {
            positions <- indexChildren(node, "notes")
            drop <- integer()
            for (i in seq_along(notes_nodes)) {
                tp <- attr(notes_nodes[[i]], "type", exact = TRUE)
                if (!is.null(tp) && identical(as.character(tp)[1], "mp_var_hashes")) {
                    if (length(positions) >= i && is.finite(positions[i])) {
                        drop <- c(drop, positions[i])
                    }
                }
            }
            if (length(drop) > 0) {
                drop <- sort(unique(drop), decreasing = TRUE)
                for (k in drop) {
                    node[[k]] <- NULL
                }
                node <- node[!vapply(node, is.null, logical(1))]
                attrbs <- attributes(node)
                attrbs$names <- names(node)
                attributes(node) <- attrbs
            }
        }
    }

    doc <- xml2::as_xml_document(setNames(list(DDIwR::removeExtra(node)), section))
    txt <- as.character(doc)
    lines <- unlist(strsplit(txt, "\n", fixed = TRUE))
    if (length(lines) > 0 && grepl("^<\\?xml\\b", lines[1])) {
        lines <- lines[-1]
    }
    txt <- paste(lines, collapse = "\n")
    b64 <- jsonlite::base64_enc(charToRaw(txt))

    return(list(ok = TRUE, xml_b64 = b64))
}

env$get_codebook_xml_b64 <- function() {
    cb <- ensure_codebook()

    doc <- xml2::as_xml_document(setNames(list(DDIwR::removeExtra(cb)), "codeBook"))
    txt <- as.character(doc)
    b64 <- jsonlite::base64_enc(charToRaw(txt))

    return(list(ok = TRUE, xml_b64 = b64))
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

    xmlns <- ""
    vars <- NULL
    if (!is.null(payload$xmlns)) {
        xmlns <- as.character(payload$xmlns)[1]
    }
    if (!is.null(payload$vars) && is.list(payload$vars)) {
        vars <- payload$vars
    } else if (is.list(payload) && length(payload) > 0) {
        # Allow passing a raw array of items.
        vars <- payload
    }
    if (is.null(vars) || !is.list(vars) || length(vars) == 0) {
        return(list(ok = TRUE, updated = 0L))
    }

    canonical_labels_sig_from_dataset_var <- function(variable) {
        vlabel <- attr(variable, "label", exact = TRUE)
        if (is.null(vlabel) || is.na(vlabel) || !nzchar(trimws(as.character(vlabel)[1]))) {
            vlabel <- NULL
        } else {
            vlabel <- as.character(vlabel)[1]
        }

        labels <- attr(variable, "labels", exact = TRUE)
        cats <- list()
        if (!is.null(labels) && length(labels) > 0) {
            vals <- unname(labels)
            labs <- names(labels)
            if (is.null(labs)) labs <- rep("", length(vals))
            vals <- as.character(vals)
            labs <- as.character(labs)
            keep <- !is.na(vals) & nzchar(trimws(vals))
            vals <- vals[keep]
            labs <- labs[keep]
            if (length(vals) > 0) {
                ord <- order(vals, labs, na.last = TRUE)
                vals <- vals[ord]
                labs <- labs[ord]
                cats <- lapply(seq_along(vals), function(i) list(value = vals[i], label = labs[i], missing = FALSE))
            }
        }

        mv <- NULL
        tc1 <- admisc::tryCatchWEM(mv <- declared::missing_values(variable))
        if (!is.null(tc1$error)) {
            mv <- attr(variable, "na_values", exact = TRUE)
        }
        if (is.null(mv) || length(mv) == 0) {
            mv <- NULL
        } else {
            mv <- sort(unique(as.character(mv)))
        }

        mr <- NULL
        tc2 <- admisc::tryCatchWEM(mr <- declared::missing_range(variable))
        if (!is.null(tc2$error)) {
            mr <- attr(variable, "na_range", exact = TRUE)
        }
        if (is.null(mr) || length(mr) == 0) {
            mr <- NULL
        } else {
            # Normalize as strings (min/max) for stable hashing.
            if (!is.null(names(mr)) && all(c("min", "max") %in% names(mr))) {
                mr <- c(min = as.character(mr[["min"]]), max = as.character(mr[["max"]]))
            } else if (length(mr) >= 2) {
                mr <- c(min = as.character(mr[1]), max = as.character(mr[2]))
            } else {
                mr <- NULL
            }
        }

        sig <- list(
            label = vlabel,
            categories = cats,
            missing_values = mv,
            missing_range = mr
        )
        jsonlite::toJSON(sig, auto_unbox = TRUE, null = "null", digits = NA)
    }

    canonical_labels_sig_from_xml_var <- function(xmlvar) {
        # Variable label: prefer the default labl without xml:lang; fall back to first labl.
        labl_node <- xml2::xml_find_first(
            xmlvar,
            "./*[local-name()='labl' and (not(@xml:lang) or normalize-space(@xml:lang)='')]"
        )
        if (is.null(labl_node) || length(labl_node) == 0) {
            labl_node <- xml2::xml_find_first(xmlvar, "./*[local-name()='labl']")
        }
        vlabel <- NA_character_
        if (!is.null(labl_node) && length(labl_node) > 0) {
            vlabel <- trimws(xml2::xml_text(labl_node))
        }
        if (is.na(vlabel) || !nzchar(vlabel)) vlabel <- NULL

        cats <- list()
        cat_nodes <- xml2::xml_find_all(xmlvar, ".//*[local-name()='catgry']")
        if (!is.null(cat_nodes) && length(cat_nodes) > 0) {
            for (cg in cat_nodes) {
                cv <- xml2::xml_find_first(cg, "./*[local-name()='catValu']")
                lv <- xml2::xml_find_first(
                    cg,
                    "./*[local-name()='labl' and (not(@xml:lang) or normalize-space(@xml:lang)='')]"
                )
                if (is.null(lv) || length(lv) == 0) {
                    lv <- xml2::xml_find_first(cg, "./*[local-name()='labl']")
                }
                val <- if (!is.null(cv) && length(cv) > 0) trimws(xml2::xml_text(cv)) else ""
                lab <- if (!is.null(lv) && length(lv) > 0) trimws(xml2::xml_text(lv)) else ""
                miss <- xml2::xml_attr(cg, "missing")
                miss_flag <- !is.na(miss) && nzchar(miss) && identical(toupper(trimws(miss)), "Y")
                if (nzchar(val)) {
                    cats[[length(cats) + 1]] <- list(value = as.character(val), label = as.character(lab), missing = isTRUE(miss_flag))
                }
            }
        }
        if (length(cats) > 0) {
            vals <- vapply(cats, function(x) as.character(x$value), character(1))
            labs <- vapply(cats, function(x) as.character(x$label), character(1))
            ord <- order(vals, labs, na.last = TRUE)
            cats <- cats[ord]
        }

        mv <- NULL
        if (length(cats) > 0) {
            mv0 <- vapply(cats, function(x) if (isTRUE(x$missing)) as.character(x$value) else NA_character_, character(1))
            mv0 <- mv0[!is.na(mv0)]
            if (length(mv0) > 0) mv <- sort(unique(mv0))
        }

        mr <- NULL
        rng <- xml2::xml_find_first(xmlvar, "./*[local-name()='invalrng']/*[local-name()='range']")
        if (!is.null(rng) && length(rng) > 0) {
            mn <- xml2::xml_attr(rng, "min")
            mx <- xml2::xml_attr(rng, "max")
            if (!is.na(mn) || !is.na(mx)) {
                if (is.na(mn) || !nzchar(trimws(mn))) mn <- "-Inf"
                if (is.na(mx) || !nzchar(trimws(mx))) mx <- "Inf"
                mr <- c(min = as.character(mn), max = as.character(mx))
            }
        }

        sig <- list(
            label = vlabel,
            categories = cats,
            missing_values = mv,
            missing_range = mr
        )
        jsonlite::toJSON(sig, auto_unbox = TRUE, null = "null", digits = NA)
    }

    xml_has_more_doc <- function(xmlvar) {
        # "extra doc metadata" = any meaningful content in qstn subtree or txt/concept nodes
        nodes <- xml2::xml_find_all(
            xmlvar,
            ".//*[local-name()='qstn' or local-name()='preQTxt' or local-name()='qstnLit' or local-name()='postQTxt' or local-name()='ivuInstr' or local-name()='txt' or local-name()='concept']"
        )
        if (is.null(nodes) || length(nodes) == 0) return(FALSE)
        for (n in nodes) {
            t <- trimws(xml2::xml_text(n))
            if (nzchar(t)) return(TRUE)
            a <- xml2::xml_attrs(n)
            if (length(a) > 0) return(TRUE)
            ch <- xml2::xml_children(n)
            if (length(ch) > 0) return(TRUE)
        }
        FALSE
    }

    updated <- 0L
    nms <- names(ds)
    for (item in vars) {
        if (is.null(item) || !is.list(item)) next
        nm <- item$name
        if (is.null(nm)) next
        nm <- as.character(nm)[1]
        if (!nzchar(trimws(nm)) || !is.element(nm, nms)) next
        xml <- item$xml
        if (is.null(xml)) next
        xml <- as.character(xml)[1]
        if (!nzchar(xml)) next

        variable <- ds[[nm]]

        # Dataset hash is the persisted signal; it must reflect the current dataset state.
        ds_sig_json <- canonical_labels_sig_from_dataset_var(variable)
        ds_hash_before <- digest::digest(ds_sig_json, algo = "sha256")

        xml_hash <- NA_character_
        has_extra <- FALSE
        xml_sig_json <- NULL
        xml_sig <- NULL
        wrapper <- paste0(
            "<mpRoot",
            if (nzchar(trimws(xmlns))) paste0(" ", xmlns) else "",
            ">",
            xml,
            "</mpRoot>"
        )
        doc <- NULL
        tcx <- admisc::tryCatchWEM(doc <- xml2::read_xml(wrapper))
        if (is.null(tcx$error) && !is.null(doc)) {
            xmlvar <- xml2::xml_find_first(doc, "/*/*[local-name()='var']")
            if (!is.null(xmlvar) && length(xmlvar) > 0) {
                xml_sig_json <- canonical_labels_sig_from_xml_var(xmlvar)
                xml_hash <- digest::digest(xml_sig_json, algo = "sha256")
                has_extra <- isTRUE(xml_has_more_doc(xmlvar))

                # Also parse structured pieces so we can sync dataset when XML differs.
                # Keep this aligned with canonical_labels_sig_from_xml_var().
                labl_node <- xml2::xml_find_first(
                    xmlvar,
                    "./*[local-name()='labl' and (not(@xml:lang) or normalize-space(@xml:lang)='')]"
                )
                if (is.null(labl_node) || length(labl_node) == 0) {
                    labl_node <- xml2::xml_find_first(xmlvar, "./*[local-name()='labl']")
                }
                vlabel <- NA_character_
                if (!is.null(labl_node) && length(labl_node) > 0) {
                    vlabel <- trimws(xml2::xml_text(labl_node))
                }
                if (is.na(vlabel) || !nzchar(vlabel)) vlabel <- NULL

                cats <- list()
                cat_nodes <- xml2::xml_find_all(xmlvar, ".//*[local-name()='catgry']")
                if (!is.null(cat_nodes) && length(cat_nodes) > 0) {
                    for (cg in cat_nodes) {
                        cv <- xml2::xml_find_first(cg, "./*[local-name()='catValu']")
                        lv <- xml2::xml_find_first(
                            cg,
                            "./*[local-name()='labl' and (not(@xml:lang) or normalize-space(@xml:lang)='')]"
                        )
                        if (is.null(lv) || length(lv) == 0) {
                            lv <- xml2::xml_find_first(cg, "./*[local-name()='labl']")
                        }
                        val <- if (!is.null(cv) && length(cv) > 0) trimws(xml2::xml_text(cv)) else ""
                        lab <- if (!is.null(lv) && length(lv) > 0) trimws(xml2::xml_text(lv)) else ""
                        miss <- xml2::xml_attr(cg, "missing")
                        miss_flag <- !is.na(miss) && nzchar(miss) && identical(toupper(trimws(miss)), "Y")
                        if (nzchar(val)) {
                            cats[[length(cats) + 1]] <- list(value = as.character(val), label = as.character(lab), missing = isTRUE(miss_flag))
                        }
                    }
                }
                if (length(cats) > 0) {
                    vals <- vapply(cats, function(x) as.character(x$value), character(1))
                    labs <- vapply(cats, function(x) as.character(x$label), character(1))
                    ord <- order(vals, labs, na.last = TRUE)
                    cats <- cats[ord]
                }

                na_values <- NULL
                if (length(cats) > 0) {
                    mv0 <- vapply(cats, function(x) if (isTRUE(x$missing)) as.character(x$value) else NA_character_, character(1))
                    mv0 <- mv0[!is.na(mv0)]
                    if (length(mv0) > 0) na_values <- sort(unique(mv0))
                }

                na_range <- NULL
                rng <- xml2::xml_find_first(xmlvar, "./*[local-name()='invalrng']/*[local-name()='range']")
                if (!is.null(rng) && length(rng) > 0) {
                    mn <- xml2::xml_attr(rng, "min")
                    mx <- xml2::xml_attr(rng, "max")
                    if (!is.na(mn) || !is.na(mx)) {
                        if (is.na(mn) || !nzchar(trimws(mn))) mn <- "-Inf"
                        if (is.na(mx) || !nzchar(trimws(mx))) mx <- "Inf"
                        na_range <- c(min = as.character(mn), max = as.character(mx))
                    }
                }

                xml_sig <- list(
                    label = vlabel,
                    categories = cats,
                    missing_values = na_values,
                    missing_range = na_range
                )
            }
        }

        # If XML differs from dataset, sync dataset labels/missings from XML now.
        if (!is.na(xml_hash) && nzchar(xml_hash) && !identical(xml_hash, ds_hash_before) && !is.null(xml_sig)) {
            # Variable label
            if (is.null(xml_sig$label)) {
                attr(variable, "label") <- NULL
            } else {
                attr(variable, "label") <- as.character(xml_sig$label)[1]
            }

            # Value labels (exclude missing flag; R's "labels" doesn't encode missingness)
            if (!is.null(xml_sig$categories) && is.list(xml_sig$categories) && length(xml_sig$categories) > 0) {
                vals <- vapply(xml_sig$categories, function(x) as.character(x$value), character(1))
                labs <- vapply(xml_sig$categories, function(x) as.character(x$label), character(1))
                keep <- !is.na(vals) & nzchar(trimws(vals))
                vals <- vals[keep]
                labs <- labs[keep]
                if (length(vals) > 0) {
                    # Try numeric codes when possible to match typical labelled vectors.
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

            # Missing values
            mv <- xml_sig$missing_values
            if (is.null(mv) || length(mv) == 0) {
                mv <- NULL
            } else {
                mv <- as.character(mv)
            }
            tc_mv <- admisc::tryCatchWEM(declared::missing_values(variable) <- mv)
            if (!is.null(tc_mv$error)) {
                attr(variable, "na_values") <- mv
            }

            # Missing range
            rng2 <- xml_sig$missing_range
            if (!is.null(rng2) && length(rng2) >= 2) {
                rr <- c(min = as.character(rng2[["min"]]), max = as.character(rng2[["max"]]))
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

            # No need to persist any hash; on next import we recompute+compare again.
        }

        # Persist doc presence as a strict boolean (UI convenience).
        attr(variable, "xml_more_doc") <- isTRUE(has_extra)

        ds[[nm]] <- variable
        updated <- updated + 1L
    }

    assign("dataset", ds, envir = .GlobalEnv)
    return(list(ok = TRUE, updated = updated))
}

env$get_variable_xml_b64 <- function(name) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }

    cb <- ensure_codebook()
    var_name <- as.character(name)[1]

    cb <- makePath("codeBook/dataDscr", from = cb, overwrite = FALSE)
    vars <- as_children_list(getChildren("dataDscr/var", from = cb))
    if (is.null(vars) || !is.list(vars) || length(vars) == 0) {
        return(list(ok = TRUE, var_b64 = NULL))
    }

    idx <- NA_integer_
    for (i in seq_along(vars)) {
        nm <- attr(vars[[i]], "name", exact = TRUE)
        if (!is.null(nm) && identical(as.character(nm)[1], var_name)) {
            idx <- i
            break
        }
    }
    if (is.na(idx)) {
        return(list(ok = TRUE, var_b64 = NULL))
    }

    v <- vars[[idx]]
    if (is.null(v) || !is.list(v) || is.null(v$.extra)) {
        return(list(ok = TRUE, var_b64 = NULL))
    }

    doc <- xml2::as_xml_document(setNames(list(DDIwR::removeExtra(v)), "var"))
    txt <- as.character(doc)
    lines <- unlist(strsplit(txt, "\n", fixed = TRUE))
    if (length(lines) > 0 && grepl("^<\\?xml\\b", lines[1])) {
        lines <- lines[-1]
    }
    txt <- paste(lines, collapse = "\n")
    b64 <- jsonlite::base64_enc(charToRaw(txt))

    return(list(ok = TRUE, var_b64 = b64))
}

env$set_codebook_source_path <- function(path) {
    if (
        missing(path) ||
        is.null(path) ||
        !is.character(path) ||
        length(path) != 1
    ) {
        admisc::stopError("Path is missing.")
    }

    mp_env <- as.environment("MetadataPublisher")
    cb <- ensure_codebook()

    p <- as.character(path)[1]
    if (!nzchar(trimws(p))) {
        admisc::stopError("Path is missing.")
    }

    cb$.extra$source_path <- p
    assign("codeBook", cb, envir = mp_env)
    assign("codeBook_source_path", p, envir = mp_env)

    # Reset cached parsed XML when source changes.
    if (exists("codeBook_source_xml", envir = mp_env, inherits = FALSE)) {
        rm("codeBook_source_xml", envir = mp_env)
    }

    invisible(TRUE)
}

env$get_codebook_source_path <- function() {
    mp_env <- as.environment("MetadataPublisher")
    if (exists("codeBook_source_path", envir = mp_env, inherits = FALSE)) {
        return(get("codeBook_source_path", envir = mp_env))
    }
    cb <- ensure_codebook()
    p <- cb$.extra$source_path
    if (is.null(p)) {
        return(NULL)
    }
    as.character(p)[1]
}

env$extract_var_xml_fragment <- function(path, var_name) {
    if (
        missing(path) ||
        is.null(path) ||
        !is.character(path) ||
        length(path) != 1
    ) {
        admisc::stopError("Path is missing.")
    }
    if (
        missing(var_name) ||
        is.null(var_name) ||
        !is.character(var_name) ||
        length(var_name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }

    path <- as.character(path)[1]
    var_name <- as.character(var_name)[1]

    # Read just enough of the XML file to extract:
    # 1) xmlns declarations from the codeBook start tag, and
    # 2) the <var name="..."> ... </var> fragment for a specific variable.
    con <- file(path, open = "r", encoding = "UTF-8")
    on.exit(close(con), add = TRUE)

    # Capture xmlns declarations from the root <codeBook ...> start tag.
    xmlns_str <- ""
    have_xmlns <- FALSE
    codebook_tag <- ""
    codebook_done <- FALSE

    # Capture the target <var ...>...</var>
    var_buf <- character()
    capturing <- FALSE
    done <- FALSE

    parse_xmlns <- function(tag_text) {
        # Extract xmlns and xmlns:prefix attributes as-is, preserving values.
        m <- gregexpr("xmlns(:[A-Za-z0-9_.-]+)?\\s*=\\s*(['\\\"])(.*?)\\2", tag_text, perl = TRUE)
        if (length(m) == 0 || m[[1]][1] == -1) {
            return("")
        }
        parts <- regmatches(tag_text, m)[[1]]
        paste(parts, collapse = " ")
    }

    # Read line-by-line until we find the target var.
    while (TRUE) {
        line <- readLines(con, n = 1, warn = FALSE)
        if (length(line) == 0) {
            break
        }

        if (!codebook_done) {
            if (!nzchar(codebook_tag)) {
                if (grepl("<([A-Za-z0-9_.-]+:)?codeBook\\b", line, perl = TRUE)) {
                    codebook_tag <- sub(".*(<([A-Za-z0-9_.-]+:)?codeBook\\b.*)$", "\\1", line, perl = TRUE)
                }
            } else {
                codebook_tag <- paste0(codebook_tag, "\n", line)
            }
            if (nzchar(codebook_tag) && grepl(">", codebook_tag, fixed = TRUE)) {
                xmlns_str <- parse_xmlns(codebook_tag)
                have_xmlns <- nzchar(xmlns_str)
                codebook_done <- TRUE
            }
        }

        if (!capturing) {
            # Find a <var ...> start tag; prefix is allowed (d1:var).
            if (grepl("<([A-Za-z0-9_.-]+:)?var\\b", line, perl = TRUE)) {
                # Buffer start tag in case it spans multiple lines.
                start_tag <- sub(".*(<([A-Za-z0-9_.-]+:)?var\\b.*)$", "\\1", line, perl = TRUE)
                if (!grepl(">", start_tag, fixed = TRUE)) {
                    repeat {
                        nxt <- readLines(con, n = 1, warn = FALSE)
                        if (length(nxt) == 0) break
                        start_tag <- paste0(start_tag, "\n", nxt)
                        if (grepl(">", start_tag, fixed = TRUE)) break
                    }
                }

                # Match name="..."/name='...'
                mname <- regexec("\\bname\\s*=\\s*(['\\\"])(.*?)\\1", start_tag, perl = TRUE)
                r <- regmatches(start_tag, mname)[[1]]
                if (length(r) >= 3 && identical(r[3], var_name)) {
                    capturing <- TRUE
                    var_buf <- c(var_buf, start_tag)
                    # Self-closing <var .../> (rare, but handle it)
                    if (grepl("/\\s*>\\s*$", start_tag, perl = TRUE)) {
                        done <- TRUE
                        break
                    }
                    next
                }
            }
        } else {
            var_buf <- c(var_buf, line)
            # Stop at the first closing </var> (prefix allowed).
            if (grepl("</([A-Za-z0-9_.-]+:)?var\\s*>", line, perl = TRUE)) {
                done <- TRUE
                break
            }
        }
    }

    if (!done || length(var_buf) == 0) {
        return(list(ok = FALSE, reason = "not-found"))
    }

    return(list(
        ok = TRUE,
        var_xml = paste(var_buf, collapse = "\n"),
        xmlns = if (have_xmlns) xmlns_str else ""
    ))
}

env$hydrate_variable_from_fragment <- function(name, var_xml, xmlns = "") {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }
    if (
        missing(var_xml) ||
        is.null(var_xml) ||
        !is.character(var_xml) ||
        length(var_xml) != 1
    ) {
        admisc::stopError("Var XML is missing.")
    }
    if (!missing(xmlns) && !is.null(xmlns) && (!is.character(xmlns) || length(xmlns) != 1)) {
        admisc::stopError("XMLNS should be a character string.")
    }

    mp_env <- as.environment("MetadataPublisher")
    cb <- ensure_codebook()

    var_name <- as.character(name)[1]
    var_xml <- as.character(var_xml)[1]
    xmlns <- if (missing(xmlns) || is.null(xmlns)) "" else as.character(xmlns)[1]

    wrapper <- paste0(
        "<mpRoot",
        if (nzchar(trimws(xmlns))) paste0(" ", xmlns) else "",
        ">",
        var_xml,
        "</mpRoot>"
    )

    doc <- NULL
    tc <- admisc::tryCatchWEM(doc <- xml2::read_xml(wrapper))
    if (!is.null(tc$error) || is.null(doc)) {
        return(list(ok = FALSE, reason = "read-failed"))
    }

    xmlvar <- xml2::xml_find_first(doc, "/*/*[local-name()='var']")
    if (is.null(xmlvar) || length(xmlvar) == 0) {
        return(list(ok = FALSE, reason = "not-found"))
    }

    # coerceDDI() expects the list to start at the root element; xml2::as_list(xml_node)
    # omits the node name, so parse the <var> subtree as its own document first.
    var_el <- coerceDDI(xml2::as_list(xml2::read_xml(as.character(xmlvar))))
    var_el <- undot_element_names(var_el)

    cb <- makePath("codeBook/dataDscr", from = cb, overwrite = FALSE)
    vars <- as_children_list(getChildren("dataDscr/var", from = cb))

    idx <- NA_integer_
    for (i in seq_along(vars)) {
        nm <- attr(vars[[i]], "name", exact = TRUE)
        if (!is.null(nm) && identical(as.character(nm)[1], var_name)) {
            idx <- i
            break
        }
    }

    dataDscr <- getChildren("dataDscr", from = cb)
    if (is.null(dataDscr) || !is.list(dataDscr) || is.null(dataDscr$.extra)) {
        admisc::stopError("Failed to resolve dataDscr.")
    }

    positions <- indexChildren(dataDscr, "var")
    if (is.na(idx)) {
        dataDscr <- addChildren(var_el, to = dataDscr, overwrite = FALSE)
    } else {
        if (length(positions) < idx) {
            admisc::stopError("Failed to locate var position for hydrate.")
        }
        dataDscr[[positions[idx]]] <- var_el
        attrbs <- attributes(dataDscr)
        attrbs$names <- names(dataDscr)
        attributes(dataDscr) <- attrbs
    }

    cb$dataDscr <- dataDscr
    attrbs2 <- attributes(cb)
    attrbs2$names <- names(cb)
    attributes(cb) <- attrbs2

    assign("codeBook", cb, envir = mp_env)

    hash <- NULL
    tc <- admisc::tryCatchWEM(hash <- digest::digest(xml2::xml_serialize(xmlvar, NULL)))
    if (is.null(tc$error) && !is.null(hash)) {
        mp_hashes <- NULL
        if (exists("mp_xml_var_hashes", envir = mp_env, inherits = FALSE)) {
            mp_hashes <- get("mp_xml_var_hashes", envir = mp_env)
        }
        if (is.null(mp_hashes) || !is.character(mp_hashes)) {
            mp_hashes <- character()
        }
        mp_hashes[var_name] <- as.character(hash)[1]
        assign("mp_xml_var_hashes", mp_hashes, envir = mp_env)
    }

    return(list(ok = TRUE))
}

env$persist_var_hashes_json <- function(hashes_json) {
    if (
        missing(hashes_json) ||
        is.null(hashes_json) ||
        !is.character(hashes_json) ||
        length(hashes_json) != 1
    ) {
        admisc::stopError("Hashes JSON is missing.")
    }

    mp_env <- as.environment("MetadataPublisher")
    cb <- ensure_codebook()
    backup <- unserialize(serialize(cb, NULL))

    # Ensure fileDscr exists.
    cb <- makePath("codeBook/fileDscr", from = cb, overwrite = FALSE)

    fileDscr <- getChildren("fileDscr", from = cb)
    if (is.null(fileDscr) || !is.list(fileDscr) || is.null(fileDscr$.extra)) {
        assign("codeBook", backup, envir = mp_env)
        admisc::stopError("Failed to resolve fileDscr.")
    }

    # Upsert fileDscr/notes[@type="mp_var_hashes"]
    notes_nodes <- as_children_list(getChildren("notes", from = fileDscr))
    target <- NULL
    target_pos <- NA_integer_
    if (length(notes_nodes) > 0) {
        positions <- indexChildren(fileDscr, "notes")
        for (i in seq_along(notes_nodes)) {
            tp <- attr(notes_nodes[[i]], "type", exact = TRUE)
            if (!is.null(tp) && identical(as.character(tp)[1], "mp_var_hashes")) {
                target <- notes_nodes[[i]]
                target_pos <- positions[i]
                break
            }
        }
    }

    if (is.null(target)) {
        target <- makeElement(
            "notes",
            attributes = c(type = "mp_var_hashes"),
            content = as.character(hashes_json)[1]
        )
        fileDscr <- addChildren(target, to = fileDscr, overwrite = FALSE)
    } else {
        if (is.na(get_element_content(target))) {
            target <- addContent(as.character(hashes_json)[1], to = target, overwrite = FALSE)
        } else {
            target <- changeContent(as.character(hashes_json)[1], to = target, overwrite = FALSE)
        }
        if (is.finite(target_pos)) {
            fileDscr[[target_pos]] <- target
            attrbs <- attributes(fileDscr)
            attrbs$names <- names(fileDscr)
            attributes(fileDscr) <- attrbs
        }
    }

    cb$fileDscr <- fileDscr
    attrbs2 <- attributes(cb)
    attrbs2$names <- names(cb)
    attributes(cb) <- attrbs2

    assign("codeBook", cb, envir = mp_env)
    return(list(ok = TRUE))
}

env$hydrate_variable_from_source <- function(name, overwrite = FALSE) {
    if (
        missing(name) ||
        is.null(name) ||
        !is.character(name) ||
        length(name) != 1
    ) {
        admisc::stopError("Variable name is missing.")
    }

    mp_env <- as.environment("MetadataPublisher")
    cb <- ensure_codebook()

    var_name <- as.character(name)[1]
    src <- get_codebook_source_path()
    if (is.null(src) || !nzchar(trimws(src))) {
        return(list(ok = FALSE, reason = "no-source-path"))
    }

    frag <- NULL
    tc <- admisc::tryCatchWEM(frag <- extract_var_xml_fragment(src, var_name))
    if (!is.null(tc$error) || is.null(frag) || !isTRUE(frag$ok)) {
        return(list(ok = FALSE, reason = "not-found"))
    }

    # Wrap fragment with namespaces so xml2 can parse prefixed element names.
    wrapper <- paste0(
        "<mpRoot",
        if (nzchar(frag$xmlns)) paste0(" ", frag$xmlns) else "",
        ">",
        frag$var_xml,
        "</mpRoot>"
    )

    doc <- NULL
    tc <- admisc::tryCatchWEM(doc <- xml2::read_xml(wrapper))
    if (!is.null(tc$error) || is.null(doc)) {
        return(list(ok = FALSE, reason = "read-failed"))
    }

    xmlvar <- xml2::xml_find_first(doc, "/*/*[local-name()='var']")
    if (is.null(xmlvar) || length(xmlvar) == 0) {
        return(list(ok = FALSE, reason = "not-found"))
    }

    # Convert this <var> subtree to a DDIwR standard element.
    # coerceDDI() expects the list to start at the root element; xml2::as_list(xml_node)
    # omits the node name, so parse the <var> subtree as its own document first.
    var_el <- coerceDDI(xml2::as_list(xml2::read_xml(as.character(xmlvar))))
    var_el <- undot_element_names(var_el)

    cb <- makePath("codeBook/dataDscr", from = cb, overwrite = FALSE)
    vars <- as_children_list(getChildren("dataDscr/var", from = cb))

    idx <- NA_integer_
    for (i in seq_along(vars)) {
        nm <- attr(vars[[i]], "name", exact = TRUE)
        if (!is.null(nm) && identical(as.character(nm)[1], var_name)) {
            idx <- i
            break
        }
    }

    if (!is.na(idx) && !isTRUE(overwrite)) {
        return(list(ok = TRUE, skipped = TRUE))
    }

    dataDscr <- getChildren("dataDscr", from = cb)
    if (is.null(dataDscr) || !is.list(dataDscr) || is.null(dataDscr$.extra)) {
        admisc::stopError("Failed to resolve dataDscr.")
    }

    positions <- indexChildren(dataDscr, "var")
    if (is.na(idx)) {
        dataDscr <- addChildren(var_el, to = dataDscr, overwrite = FALSE)
    } else {
        if (length(positions) < idx) {
            admisc::stopError("Failed to locate var position for hydrate.")
        }
        dataDscr[[positions[idx]]] <- var_el
        attrbs <- attributes(dataDscr)
        attrbs$names <- names(dataDscr)
        attributes(dataDscr) <- attrbs
    }

    cb$dataDscr <- dataDscr
    attrbs2 <- attributes(cb)
    attrbs2$names <- names(cb)
    attributes(cb) <- attrbs2

    assign("codeBook", cb, envir = mp_env)

    # Cache the XML hash for this variable (runtime only).
    hash <- NULL
    tc <- admisc::tryCatchWEM(hash <- digest::digest(xml2::xml_serialize(xmlvar, NULL)))
    if (is.null(tc$error) && !is.null(hash)) {
        mp_hashes <- NULL
        if (exists("mp_xml_var_hashes", envir = mp_env, inherits = FALSE)) {
            mp_hashes <- get("mp_xml_var_hashes", envir = mp_env)
        }
        if (is.null(mp_hashes) || !is.character(mp_hashes)) {
            mp_hashes <- character()
        }
        mp_hashes[var_name] <- as.character(hash)[1]
        assign("mp_xml_var_hashes", mp_hashes, envir = mp_env)
    }

    return(list(ok = TRUE))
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
