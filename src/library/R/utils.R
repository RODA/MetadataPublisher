# Attach a dedicated helper environment to keep functions off .GlobalEnv
if (!is.element("MetadataPublisher", search())) {
    attach(NULL, name = "MetadataPublisher")
}

env <- as.environment("MetadataPublisher")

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
        if (length(attrs)) x$.attributes <- attrs
        # Drop empty value nodes (attributes-only)
        if (length(x) == 0) return(list(.attributes = attrs))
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
    if (!is.null(attrs)) node$attributes <- attrs

    # Leaf if x is a list with only `value` (after meta removed)
    if (is.list(x)) {
        nn <- names(x)
        non_meta <- setdiff(nn, c("value"))
        if (length(non_meta) == 0 && "value" %in% nn) {
            node$value <- x$value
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
    if (!is.list(x)) return(list())
    keys <- names(x)
    # Remove meta keys
    keys <- keys[!(keys %in% c(".attributes", ".extra"))]
    out <- list()
    used <- rep(FALSE, length(keys))

    # Helper to escape regex
    esc <- function(s) gsub("([.^$|()*+?{}\\[\\]\\\\])", "\\\\\\1", s, perl = TRUE)

    for (i in seq_along(keys)) {
        if (used[i]) next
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

env$apply_cmd <- function(cmd_json) {
    if (missing(cmd_json) || is.null(cmd_json) || !is.character(cmd_json)) {
        admisc::stopError("Command JSON is missing.")
    }

    if (!exists("codeBook", envir = env, inherits = FALSE)) {
        admisc::stopError("No codeBook loaded.")
    }

    `%||%` <- function(a, b) if (!is.null(a)) a else b

    parse_segment <- function(s) {
        m <- regexec("^([^\\[]+)(\\[(\\d+)\\])?$", s)
        r <- regmatches(s, m)[[1]]
        if (length(r) == 0) return(NULL)
        name <- r[2]
        idx <- NA_integer_
        if (length(r) >= 4 && nchar(r[4]) > 0) {
            idx <- as.integer(r[4])
        }
        list(name = name, index = idx)
    }

    resolve_path <- function(root, xpath) {
        segs <- unlist(strsplit(xpath, split = "/"))
        segs <- segs[nzchar(segs)]
        if (length(segs) == 0) {
            admisc::stopError("Path is empty.")
        }

        if (identical(segs[1], root$.extra$name)) {
            segs <- segs[-1]
        }

        current <- root
        full <- root$.extra$name

        for (seg in segs) {
            info <- parse_segment(seg)
            if (is.null(info) || is.na(info$name)) {
                admisc::stopError("Invalid path segment.")
            }
            positions <- indexChildren(current, info$name)
            if (length(positions) == 0) {
                admisc::stopError("No such child element in path.")
            }
            idx <- info$index
            if (is.na(idx)) {
                # Default to the first matching element
                idx <- 1L
            }
            if (idx < 1 || idx > length(positions)) {
                admisc::stopError("Index out of range in path.")
            }
            current <- current[[positions[idx]]]
            current$.extra$index <- idx
            full <- paste0(full, "/", info$name, "[", idx, "]")
        }

        list(node = current, canonical = full)
    }

    build_element <- function(node) {
        if (is.null(node) || !is.list(node)) {
            admisc::stopError("Child element should be an object.")
        }
        name <- node$name
        if (is.null(name) || !is.character(name) || length(name) != 1) {
            admisc::stopError("Child element name is missing.")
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
            addChildren(ch, to = el, overwrite = FALSE)
        }
        return(el)
    }

    replace_at <- function(canonical, node) {
        if (identical(canonical, codeBook$.extra$name)) {
            codeBook <<- node
            return(invisible(node))
        }
        replaceChild(canonical, with = node, overwrite = TRUE)
        invisible(node)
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
            makePath(xpath, from = codeBook, overwrite = TRUE)
            return(NULL)
        }

        if (identical(op, "moveChild")) {
            moveChild(xpath, from = from, to = to, overwrite = TRUE)
            return(NULL)
        }

        if (identical(op, "replaceChild")) {
            target <- with %||% child
            el <- build_element(target)
            replaceChild(xpath, with = el, overwrite = TRUE)
            return(NULL)
        }

        if (is.null(xpath) || !is.character(xpath) || length(xpath) != 1) {
            admisc::stopError("Command path is missing.")
        }

        resolved <- resolve_path(codeBook, xpath)
        node <- resolved$node
        canonical <- resolved$canonical

        if (identical(op, "addChildren")) {
            el <- build_element(with %||% child %||% value)
            parent <- node
            parent <- addChildren(el, to = parent, overwrite = FALSE)
            replace_at(canonical, parent)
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
                positions <- indexChildren(parent, info$name)
                if (info$index < 1 || info$index > length(positions)) {
                    admisc::stopError("Index out of range for removeChildren.")
                }
                parent[[positions[info$index]]] <- NULL
                attrbs <- attributes(parent)
                attrbs$names <- names(parent)
                attributes(parent) <- attrbs
                replace_at(parent_res$canonical, parent)
            } else {
                if (is.null(info) || is.null(info$name)) {
                    admisc::stopError("Child name is missing for removeChildren.")
                }
                parent <- node
                parent <- removeChildren(info$name, from = parent, overwrite = FALSE)
                replace_at(canonical, parent)
            }
            return(NULL)
        }

        if (identical(op, "addAttributes")) {
            if (is.null(attrs)) {
                admisc::stopError("Attributes are missing.")
            }
            node <- addAttributes(attrs, to = xpath, overwrite = TRUE)
            return(NULL)
        }

        if (identical(op, "changeAttributes")) {
            if (is.null(attrs)) {
                admisc::stopError("Attributes are missing.")
            }
            node <- changeAttributes(attrs, from = xpath, overwrite = TRUE)
            return(NULL)
        }

        if (identical(op, "removeAttributes")) {
            if (is.null(attrs)) {
                admisc::stopError("Attributes are missing.")
            }
            if (!is.null(names(attrs))) {
                attrs <- names(attrs)
            }
            node <- removeAttributes(attrs, from = xpath, overwrite = TRUE)
            return(NULL)
        }

        if (identical(op, "addContent")) {
            node <- addContent(value, to = xpath, overwrite = TRUE)
            return(NULL)
        }

        if (identical(op, "changeContent")) {
            node <- changeContent(value, to = xpath, overwrite = TRUE)
            return(NULL)
        }

        if (identical(op, "removeContent")) {
            node <- removeContent(from = xpath, overwrite = TRUE)
            return(NULL)
        }

        admisc::stopError(sprintf("Unknown op: %s", op))
    }

    cmd <- NULL
    tryCatch({
        cmd <- jsonlite::fromJSON(cmd_json, simplifyVector = FALSE)
    }, error = function(e) {
        cmd <<- NULL
    })

    if (is.null(cmd)) {
        admisc::stopError("Failed to parse command JSON.")
    }

    backup <- unserialize(serialize(codeBook, NULL))

    tryCatch({
        apply_one(cmd)
        TRUE
    }, error = function(e) {
        codeBook <<- backup
        admisc::stopError(conditionMessage(e))
    })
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
                if (cn %in% visited || is.null(DDIC[[cn]])) {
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

env$variable_names <- function() {
    if (!exists("dataset", envir = .GlobalEnv)) {
        return(jsonlite::toJSON(character(), auto_unbox = TRUE))
    }
    return(names(dataset))
}

env$list_variables <- function() {
    # on.exit("sink()")
    # sink("~/log.txt")
    # cat("Listing variables...\n")
    if (!exists("dataset", envir = .GlobalEnv)) {
        return(list(error = "No dataset loaded."))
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

        if (all(is.na(variable))) {
            labels <- attr(variable, "labels", exact = TRUE)
            if (length(labels)) {
                type <- ifelse(admisc::possibleNumeric(labels), "Numeric", "String")
            } else {
                type <- NA
            }

            width <- NA
            decimals <- NA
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

            width <- measure_width(variable)
            decimals <- measure_decimals(variable)
        }


        list(
            name = v
            , label = attr(variable, "label", exact = TRUE)
            , type = type
            , measure = measure
            , width = width
            , decimals = decimals
            , possible_weight = possible_weight
        )
    })

    return(result)
}

env$describe_variable <- function(name, wt = NULL) {

    # on.exit(sink())

    # sink("~/log.txt")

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

env$run_cmd <- local({
    mp_env <- as.environment("MetadataPublisher")
    function(cmd, return = TRUE) {
        tc <- tryCatch({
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
        }, error = function(e) {
            list(ok = FALSE, error = conditionMessage(e))
        })

        jsonlite::toJSON(
            tc,
            auto_unbox = TRUE,
            null = "null"
        )
    }
})

# Hide the helper reference symbol to avoid polluting the workspace
rm(env)
