# Corrupt nonempty data must fail rather than turn a replacement into an empty dataset.
source("src/library/R/utils.R")
expected <- data.frame(number = c(1, NA_real_), text = c("România", "quoted & <value>"))
attr(expected$number, "label") <- 'Unsaved "label"'
attr(expected$number, "na_values") <- 99
folder <- tempfile("mp-invalid-dataset-"); dir.create(folder)
tryCatch({
    binary <- file.path(folder, "bad.bin"); writeBin(as.raw(c(0, 0, 0)), binary)
    b64 <- file.path(folder, "bad.b64"); writeLines("AAAA", b64)
    for (load in list(function() load_embedded_dataset_b64("AAAA"),
        function() load_embedded_dataset_b64_file(b64), function() load_embedded_dataset_binary_file(binary))) {
        mp_set_dataset(expected); set_dataset_origin("foreign")
        error <- tryCatch({ load(); NULL }, error = identity)
        stopifnot(inherits(error, "error"))
        stopifnot(identical(get("dataset", envir = .GlobalEnv), expected))
        stopifnot(identical(get_dataset_origin(), "foreign"))
    }
    response <- jsonlite::fromJSON(run_metadata_command(jsonlite::toJSON(list(kind = "load-embedded-dataset-binary-file", filePath = binary), auto_unbox = TRUE)))
    stopifnot(identical(response$ok, FALSE), identical(get("dataset", envir = .GlobalEnv), expected))
    empty <- file.path(folder, "empty.bin"); file.create(empty)
    stopifnot(identical(load_embedded_dataset_binary_file(empty)$loaded, FALSE))
    stopifnot(!exists("dataset", envir = .GlobalEnv, inherits = FALSE))
    cat("Corrupt base64/binary files fail without clearing data; protocol reports failure; explicit empty data clears.\n")
}, finally = unlink(folder, recursive = TRUE))
