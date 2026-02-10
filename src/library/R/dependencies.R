packages <- c(
    "jsonlite",
    "DDIwR",
    "admisc",
    "declared",
    "digest",
    "xml2"
)

missing <- vapply(
    packages,
    function(x) {
        !isTRUE(tryCatch(requireNamespace(x, quietly = TRUE), error = function(e) FALSE))
    },
    logical(1)
)

if (any(missing)) {
    # Best-effort: if jsonlite itself is missing, fall back to a minimal JSON string.
    miss <- as.list(names(missing)[missing])
    if (!isTRUE(missing[["jsonlite"]])) {
        cat(
            jsonlite::toJSON(
                list(
                    type = "init",
                    status = "error",
                    missing = miss
                ),
                auto_unbox = TRUE
            ),
            "\n",
            sep = ""
        )
    } else {
        cat("{\"type\":\"init\",\"status\":\"error\",\"missing\":[\"jsonlite\"]}\n", sep = "")
    }
} else {
    suppressPackageStartupMessages({
        library(jsonlite)
        library(DDIwR)
    })

    appdirname <- tryCatch(
        dirname(normalizePath(sys.frames()[[1]]$ofile)),
        error = function(e) ""
    )
    if (
        is.null(appdirname) ||
        !nzchar(trimws(appdirname)) ||
        !file.exists(file.path(appdirname, "utils.R"))
    ) {
        wd <- getwd()
        candidates <- c(
            file.path(wd, "src", "library", "R"),
            wd
        )
        for (d in candidates) {
            if (file.exists(file.path(d, "utils.R"))) {
                appdirname <- d
                break
            }
        }
    }

    src_error <- NULL
    tryCatch(
        source(file.path(appdirname, "utils.R")),
        error = function(e) {
            src_error <<- e
        }
    )

    if (!is.null(src_error)) {
        cat(
            jsonlite::toJSON(
                list(
                    type = "init",
                    status = "error",
                    message = paste(
                        "Failed to source utils.R:",
                        conditionMessage(src_error)
                    )
                ),
                auto_unbox = TRUE
            ),
            "\n",
            sep = ""
        )
    } else {
        cat(
            jsonlite::toJSON(
                list(
                    type = "init",
                    status = "ok"
                ),
                auto_unbox = TRUE
            ),
            "\n",
            sep = ""
        )
    }
}

rm(packages, missing)

flush(stdout())
invisible(NULL)




# packages <- c("jsonlite", "DDIwR", "admisc", "declared", "haven")

# missing <- sapply(packages, function(x) {
#     tryCatch(packageVersion(x), error = function(e) "0") == "0"
# })

# if (any(missing)) {
#     missing_array <- paste0(
#         "['",
#         paste(packages[missing], collapse = "', '"),
#         "']"
#     )

#     cat(paste(
#         "{",
#             "'type': 'init',",
#             "'status': 'error',",
#             "'missing':", missing_array,
#         "}\n"
#     ))
# } else {
#     suppressPackageStartupMessages({
#         library(jsonlite)
#         library(DDIwR)
#     })

#     cat("{'type': 'init', 'status': 'ok'}\n")
# }

# invisible(NULL)


# packages <- c("jsonlite", "DDIwR")
# missing <- packages[!vapply(packages, requireNamespace, logical(1), quietly = TRUE)]

# emit_json <- function(obj) { cat(jsonlite::toJSON(obj, auto_unbox = TRUE), "\n", sep = "") ; flush(stdout()) }

# if (length(missing) > 0) {
#     emit_json(list(type = "init", status = "error", missing = unname(missing)))
#     invisible(NULL)
# } else {
#     suppressPackageStartupMessages({
#         library(jsonlite); library(DDIwR)
#     })
#     # Resolve the directory of this file and source utils.R from the same folder
#     .mp_dir <- tryCatch(dirname(normalizePath(sys.frames()[[1]]$ofile)), error = function(e) getwd())
#     try({ source(file.path(.mp_dir, "utils.R")) }, silent = TRUE)
#     emit_json(list(type = "init", status = "ok"))
#     invisible(NULL)
# }
