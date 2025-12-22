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
