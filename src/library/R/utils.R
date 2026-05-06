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

env$wtable_details <- function(tab) {
    toprint <- attr(
        tab
        , "toprint"
        , exact = TRUE
    )

    if (is.null(toprint)) {
        toprint <- data.frame(fre = as.vector(tab))
    }

    row_count <- if (is.data.frame(toprint)) nrow(toprint) else length(tab)
    labels <- attr(toprint, "labels", exact = TRUE)
    values <- attr(toprint, "values", exact = TRUE)
    missing_table <- attr(tab, "missing", exact = TRUE)

    if (is.null(labels)) {
        labels <- names(tab)
    }
    labels <- as.character(labels)

    if (is.null(values)) {
        values <- names(tab)
    }
    values <- as.character(values)

    if (length(values) < row_count) {
        labels_for_padding <- labels
        if (length(labels_for_padding) < row_count) {
            labels_for_padding <- c(
                labels_for_padding
                , rep(NA_character_, row_count - length(labels_for_padding))
            )
        }
        values <- c(
            values
            , vapply(
                seq(from = length(values) + 1, to = row_count)
                , function(i) {
                    if (is.na(labels_for_padding[i]) || identical(labels_for_padding[i], "")) {
                        return("NA")
                    }
                    labels_for_padding[i]
                }
                , character(1)
            )
        )
    }

    expected_row_count <- length(tab) + length(missing_table)
    if (
        length(missing_table) > 0 &&
        is.data.frame(toprint) &&
        nrow(toprint) < expected_row_count
    ) {
        missing_fre <- as.numeric(missing_table)
        total_fre <- sum(c(toprint$fre, missing_fre), na.rm = TRUE)
        missing_rows <- data.frame(
            fre = missing_fre
            , rel = if (total_fre > 0) missing_fre / total_fre else NA_real_
            , per = if (total_fre > 0) 100 * missing_fre / total_fre else NA_real_
            , stringsAsFactors = FALSE
        )
        if (is.element("vld", names(toprint))) {
            missing_rows$vld <- NA_real_
        }
        if (is.element("cpd", names(toprint))) {
            missing_rows$cpd <- NA_real_
        }
        for (col in setdiff(names(toprint), names(missing_rows))) {
            missing_rows[[col]] <- NA_real_
        }
        missing_rows <- missing_rows[, names(toprint), drop = FALSE]
        toprint <- rbind(toprint, missing_rows)
        missing_values <- names(missing_table)
        missing_values[is.na(missing_values) | missing_values == ""] <- "NA"
        missing_labels <- names(missing_table)
        missing_labels[is.na(missing_labels) | missing_labels == "" | missing_labels == "NA"] <- ""
        labels <- c(labels, missing_labels)
        values <- c(values, missing_values)
        row_count <- nrow(toprint)
    }

    if (length(labels) < row_count) {
        labels <- c(labels, rep("", row_count - length(labels)))
    }
    if (length(values) < row_count) {
        values <- c(values, rep("", row_count - length(values)))
    }
    values[is.na(values)] <- "NA"
    labels[is.na(labels)] <- ""

    attr(toprint, "labels") <- labels
    attr(toprint, "values") <- values
    attr(tab, "toprint") <- toprint
    output <- capture.output(print(tab, force = TRUE))

    toprint_nolabels <- toprint
    attr(toprint_nolabels, "labels") <- rep("", row_count)
    attr(toprint_nolabels, "values") <- values
    attr(tab, "toprint") <- toprint_nolabels
    outputnolab <- capture.output(print(tab, force = TRUE))

    list(
        output = paste(
            output[-range(seq(length(output)))]
            , collapse = "\n"
        )
        , output_nolabels = paste(
            outputnolab[-range(seq(length(outputnolab)))]
            , collapse = "\n"
        )
        , values = values
        , names = labels
        , fre = toprint$fre
        , rel = toprint$rel
        , per = toprint$per
        , vld = if (is.element("vld", names(toprint))) toprint$vld else rep(NA_real_, row_count)
        , cpd = if (is.element("cpd", names(toprint))) toprint$cpd else rep(NA_real_, row_count)
    )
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

env$mp_clear_fast_cache <- function() {
    mp_env <- as.environment("MetadataPublisher")
    if (exists("mp_fast_payload_cache", envir = mp_env, inherits = FALSE)) {
        rm(list = "mp_fast_payload_cache", envir = mp_env)
    }
    invisible(TRUE)
}

env$mp_parse_var_fragment_meta <- function(var_xml) {
    x <- as.character(var_xml)[1]
    if (!nzchar(x)) return(list())

    pick <- function(rx) {
        m <- regexec(rx, x, perl = TRUE)
        r <- regmatches(x, m)[[1]]
        if (length(r) >= 2) as.character(r[2]) else ""
    }

    unesc <- function(s) {
        s <- gsub("&lt;", "<", s, fixed = TRUE)
        s <- gsub("&gt;", ">", s, fixed = TRUE)
        s <- gsub("&quot;", "\"", s, fixed = TRUE)
        s <- gsub("&apos;", "'", s, fixed = TRUE)
        s <- gsub("&amp;", "&", s, fixed = TRUE)
        s
    }

    id <- pick("<\\s*var\\b[^>]*\\bID\\s*=\\s*\"([^\"]*)\"")
    name <- pick("<\\s*var\\b[^>]*\\bname\\s*=\\s*\"([^\"]*)\"")
    dcml <- pick("<\\s*var\\b[^>]*\\bdcml\\s*=\\s*\"([^\"]*)\"")
    nature <- tolower(trimws(pick("<\\s*var\\b[^>]*\\bnature\\s*=\\s*\"([^\"]*)\"")))
    label <- pick("<\\s*labl\\b[^>]*>([\\s\\S]*?)</\\s*labl\\s*>")
    vf_type <- tolower(trimws(pick("<\\s*varFormat\\b[^>]*\\btype\\s*=\\s*\"([^\"]*)\"")))
    vf_val <- trimws(pick("<\\s*varFormat\\b[^>]*>([\\s\\S]*?)</\\s*varFormat\\s*>"))

    width <- NA_integer_
    decimals <- NA_integer_
    if (nzchar(vf_val)) {
        mF <- regexec("^[Ff]([0-9]+)(?:\\.([0-9]+))?$", vf_val, perl = TRUE)
        rF <- regmatches(vf_val, mF)[[1]]
        if (length(rF) >= 2) {
            width <- suppressWarnings(as.integer(rF[2]))
            if (length(rF) >= 3 && nzchar(rF[3])) decimals <- suppressWarnings(as.integer(rF[3]))
        } else {
            mA <- regexec("^[Aa]([0-9]+)$", vf_val, perl = TRUE)
            rA <- regmatches(vf_val, mA)[[1]]
            if (length(rA) >= 2) {
                width <- suppressWarnings(as.integer(rA[2]))
            }
        }
    }
    if (nzchar(dcml)) {
        d <- suppressWarnings(as.integer(dcml))
        if (!is.na(d)) decimals <- d
    }

    out_type <- NA_character_
    if (identical(vf_type, "character")) out_type <- "String"
    if (identical(vf_type, "numeric")) out_type <- "Numeric"
    if (identical(vf_type, "numeric") && grepl("ISO dates", vf_val, ignore.case = TRUE)) out_type <- "Date"

    if (!nature %in% c("nominal", "ordinal", "interval", "ratio", "percent", "other")) nature <- NA_character_

    list(
        id = if (nzchar(id)) id else NA_character_,
        name = if (nzchar(name)) name else NA_character_,
        label = if (nzchar(label)) unesc(label) else "",
        type = out_type,
        measure = nature,
        width = width,
        decimals = decimals
    )
}

env$mp_get_fast_payload <- function(var_names = NULL, force = FALSE) {
    mp_env <- as.environment("MetadataPublisher")
    if (!exists("dataset", envir = .GlobalEnv)) return(NULL)
    ds <- get("dataset", envir = .GlobalEnv)
    if (is.null(ds) || !inherits(ds, "data.frame")) return(NULL)

    req_names <- NULL
    if (!is.null(var_names)) {
        req_names <- as.character(unlist(var_names, use.names = FALSE))
        req_names <- req_names[nzchar(trimws(req_names))]
        req_names <- req_names[is.element(req_names, names(ds))]
        if (!length(req_names)) return(list(vars = list(), stats = NULL))
    }

    cache <- NULL
    if (!isTRUE(force) && exists("mp_fast_payload_cache", envir = mp_env, inherits = FALSE)) {
        cache <- get("mp_fast_payload_cache", envir = mp_env, inherits = FALSE)
    }
    if (!is.null(cache) && is.list(cache) && is.null(req_names)) return(cache$payload)

    tc_fast <- admisc::tryCatchWEM({
        ns_ddi <- asNamespace("DDIwR")
        if (!exists("makeXMLvars", envir = ns_ddi, inherits = FALSE)) return(NULL)
        mk <- get("makeXMLvars", envir = ns_ddi, inherits = FALSE)
        build_payload <- function(ds_use) {
            out <- mk(data = ds_use, MetadataPublisher = TRUE)
            if (is.null(out) || !is.list(out)) return(NULL)
            var_xml <- as.character(out$xml)
            if (!length(var_xml)) return(NULL)
            nm <- names(ds_use)
            n <- min(length(var_xml), length(nm))
            stats <- out$stats
            stats_by_var <- list()
            if (!is.null(stats) && (is.data.frame(stats) || is.list(stats))) {
                sn <- names(stats)
                if (!is.null(sn) && is.element("variable", sn)) {
                    vn <- as.character(stats$variable)
                    for (j in seq_along(vn)) {
                        key <- as.character(vn[j])
                        if (!nzchar(key)) next
                        row <- list()
                        for (k in sn) {
                            col <- stats[[k]]
                            if (!is.null(col) && length(col) >= j) row[[k]] <- col[[j]]
                        }
                        stats_by_var[[key]] <- row
                    }
                }
            }
            rows <- vector("list", n)
            for (i in seq_len(n)) {
                meta <- mp_parse_var_fragment_meta(var_xml[i])
                vn <- as.character(meta$name)
                if (is.na(vn) || !nzchar(vn)) vn <- nm[i]
                st <- stats_by_var[[vn]]
                var_obj <- ds_use[[vn]]
                if (is.null(var_obj) && i <= ncol(ds_use)) var_obj <- ds_use[[i]]
                possible_weight <- FALSE
                if (!is.null(var_obj)) {
                    ctype <- DDIwR::checkType(var_obj)
                    labels <- attr(var_obj, "labels", exact = TRUE)
                    if (grepl("num", ctype)) {
                        vs <- var_obj[!is.na(var_obj)]
                        if (length(vs) > 512) vs <- vs[seq_len(512)]
                        vn2 <- suppressWarnings(admisc::asNumeric(vs))
                        vn2 <- vn2[!is.na(vn2)]
                        possible_weight <- length(labels) == 0 && length(vn2) > 0 && all(vn2 >= 0)
                    }
                }
                rows[[i]] <- list(
                    id = if (!is.null(st$id) && nzchar(as.character(st$id))) as.character(st$id) else meta$id,
                    name = vn,
                    var_xml = var_xml[i],
                    label = if (!is.null(st$label) && nzchar(as.character(st$label))) as.character(st$label) else meta$label,
                    type = {
                        if (!is.null(st$type) && nzchar(as.character(st$type))) {
                            t0 <- tolower(trimws(as.character(st$type)))
                            if (grepl("char", t0)) "String" else if (grepl("date", t0)) "Date" else if (grepl("num", t0)) "Numeric" else meta$type
                        } else {
                            meta$type
                        }
                    },
                    measure = {
                        m0 <- if (!is.null(st$measurement)) as.character(st$measurement) else meta$measure
                        m0 <- tolower(trimws(m0))
                        if (!m0 %in% c("nominal", "ordinal", "interval", "ratio", "percent", "other")) NA_character_ else m0
                    },
                    width = {
                        w0 <- if (!is.null(st$width)) suppressWarnings(as.integer(st$width)) else meta$width
                        if (is.na(w0)) NA_integer_ else w0
                    },
                    decimals = {
                        d0 <- if (!is.null(st$dcml)) suppressWarnings(as.integer(st$dcml)) else meta$decimals
                        if (is.na(d0)) NA_integer_ else d0
                    },
                    possible_weight = possible_weight
                )
            }
            list(vars = rows, stats = stats)
        }
        if (!is.null(req_names) && length(req_names) > 1) {
            payloads <- lapply(req_names, function(nm) build_payload(ds[nm]))
            payloads <- payloads[!vapply(payloads, is.null, logical(1))]
            rows <- unlist(lapply(payloads, function(x) x$vars), recursive = FALSE)
            stats <- do.call(rbind, lapply(payloads, function(x) x$stats))
            return(list(vars = rows, stats = stats))
        }
        ds_use <- if (is.null(req_names)) ds else ds[req_names]
        build_payload(ds_use)
    }, capture = TRUE)
    if (!is.null(tc_fast$error) || is.null(tc_fast$value)) return(NULL)

    payload <- tc_fast$value
    if (is.null(req_names)) {
        assign("mp_fast_payload_cache", list(payload = payload, built_at = Sys.time()), envir = mp_env)
    }
    payload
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
    if (!exists("dataset", envir = .GlobalEnv)) {
        return(list())
    }
    tc_fast <- admisc::tryCatchWEM(mp_get_fast_payload(), capture = TRUE)
    if (is.null(tc_fast$error) && !is.null(tc_fast$value) && is.list(tc_fast$value$vars)) {
        fast <- tc_fast$value$vars
        if (length(fast) > 0) {
            out <- lapply(fast, function(v) {
                list(
                    name = as.character(v$name),
                    label = as.character(v$label),
                    type = as.character(v$type),
                    measure = as.character(v$measure),
                    width = v$width,
                    decimals = v$decimals,
                    possible_weight = isTRUE(v$possible_weight),
                    has_more_doc = {
                        vn <- as.character(v$name)[1]
                        h <- attr(dataset[[vn]], "xml_more_doc", exact = TRUE)
                        isTRUE(h)
                    }
                )
            })
            return(out)
        }
    }
    list()
}

env$get_variable_meta <- function(name) {
    if (is.null(name) || !nzchar(as.character(name)[1])) return(NULL)
    name <- as.character(name)[1]

    if (!exists("dataset", envir = .GlobalEnv)) {
        # JS-first XML flow: when no dataset is mounted, variable metadata comes from JS.
        return(NULL)
    }
    tc_fast <- admisc::tryCatchWEM(mp_get_fast_payload(var_names = c(name)), capture = TRUE)
    if (is.null(tc_fast$error) && !is.null(tc_fast$value) && is.list(tc_fast$value$vars) && length(tc_fast$value$vars) > 0) {
        row <- tc_fast$value$vars[[1]]
        return(list(
            name = as.character(row$name),
            label = as.character(row$label),
            type = as.character(row$type),
            measure = as.character(row$measure),
            width = row$width,
            decimals = row$decimals,
            possible_weight = isTRUE(row$possible_weight),
            has_more_doc = {
                vn <- as.character(row$name)[1]
                h <- attr(dataset[[vn]], "xml_more_doc", exact = TRUE)
                isTRUE(h)
            }
        ))
    }
    NULL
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
        result$unweighted_table = wtable_details(unweighted_table)

        if (!is.null(wt)) {
            weighted_table <- declared::wtable(
                variable
                , wt = wt
            )
            result$weighted_table = wtable_details(weighted_table)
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

env$describe_variable_stats <- function(name, wt = NULL) {
    if (!exists("dataset", envir = .GlobalEnv)) {
        return(list())
    }

    if (identical(wt, name) || identical(wt, "")) {
        wt <- NULL
    }
    if (!is.null(wt)) {
        wt <- dataset[[wt]]
    }

    variable <- dataset[[name]]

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

    result <- list(
        type = typesplit,
        numeric = admisc::possibleNumeric(variable),
        possible_weight = FALSE
    )

    if (is.element("categorical", typesplit)) {
        unweighted_table <- declared::wtable(variable)
        result$unweighted_table = wtable_details(unweighted_table)

        if (!is.null(wt)) {
            weighted_table <- declared::wtable(
                variable
                , wt = wt
            )
            result$weighted_table = wtable_details(weighted_table)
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

        result$possible_weight <- !anyNA(variable) && all(variable >= 0)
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
    mp_clear_fast_cache()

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
    mp_clear_fast_cache()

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
    mp_clear_fast_cache()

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
    mp_clear_fast_cache()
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
        mp_clear_fast_cache()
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
        mp_clear_fast_cache()
        set_dataset_origin("xml")
        set_cb_dataset_missing(FALSE)

        list(ok = TRUE, loaded = TRUE, nvar = ncol(data))
    }, capture = TRUE)

    if (!is.null(tc$error)) {
        if (exists("dataset", envir = mp_env, inherits = FALSE)) {
            rm("dataset", envir = mp_env)
        }
        mp_clear_fast_cache()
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

    # Fast path for newer DDIwR builds: makeXMLvars() can return per-variable XML
    # fragments (and stats) in one call. This is ideal for MetadataPublisher's
    # fragment-based export pipeline.
    tc_fast <- admisc::tryCatchWEM(mp_get_fast_payload(force = TRUE), capture = TRUE)
    if (is.null(tc_fast$error) && !is.null(tc_fast$value)) return(tc_fast$value)

    list(vars = list())
}

env$get_dataDscr_payload_batch <- function(var_names_json = NULL) {
    if (!exists("dataset", envir = .GlobalEnv)) {
        return(list(vars = list()))
    }
    names_vec <- NULL
    if (!is.null(var_names_json) && is.character(var_names_json) && length(var_names_json) == 1) {
        tc <- admisc::tryCatchWEM(jsonlite::fromJSON(var_names_json, simplifyVector = TRUE), capture = TRUE)
        if (is.null(tc$error) && !is.null(tc$value)) {
            if (is.character(tc$value)) names_vec <- as.character(tc$value)
            if (is.list(tc$value)) names_vec <- as.character(unlist(tc$value, use.names = FALSE))
        }
    }
    tc_fast <- admisc::tryCatchWEM(mp_get_fast_payload(var_names = names_vec, force = FALSE), capture = TRUE)
    if (is.null(tc_fast$error) && !is.null(tc_fast$value)) return(tc_fast$value)
    list(vars = list())
}

env$get_dataDscr_from_convert <- function() {
    if (!exists("dataset", envir = .GlobalEnv)) return("")
    ds <- get("dataset", envir = .GlobalEnv)
    if (is.null(ds) || !inherits(ds, "data.frame")) return("")

    tc <- admisc::tryCatchWEM({
        tf <- tempfile(fileext = ".xml")
        on.exit(unlink(tf), add = TRUE)
        DDIwR::convert(ds, to = tf)
        xml <- paste(readLines(tf, warn = FALSE, encoding = "UTF-8"), collapse = "\n")
        m_start <- regexpr("<dataDscr(?:\\s|>)", xml, perl = TRUE)
        if (is.na(m_start) || m_start[1] < 1) return("")
        m_end <- regexpr("</dataDscr>", xml, perl = TRUE)
        if (is.na(m_end) || m_end[1] < 1) return("")
        s <- as.integer(m_start[1])
        e <- as.integer(m_end[1]) + nchar("</dataDscr>") - 1L
        if (e < s) return("")
        substr(xml, s, e)
    }, capture = TRUE)

    if (!is.null(tc$error) || is.null(tc$value) || !is.character(tc$value) || !length(tc$value)) return("")
    as.character(tc$value)[1]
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
