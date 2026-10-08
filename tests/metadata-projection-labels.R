# Verify application labels through the actual bundled metadata projection helper.
source("src/library/R/utils.R")
data <- data.frame(first = c(1, NA_real_), second = c(2, 3))
first_label <- '  România "quoted" & <value> \\ path\nline\t$& {label}  '
attr(data$first, "label") <- first_label
attr(data$second, "label") <- "Other label"
data$unlabelled <- c(4, 5)
mp_set_dataset(data)
projection <- mp_get_metadata_projection(c("second", "first"))$projection
stopifnot(identical(unname(unlist(projection$identity$name, use.names = FALSE)), c("second", "first")))
stopifnot(identical(unname(projection$annotations$label), list("Other label", first_label)))
stopifnot(identical(attr(get("dataset", envir = .GlobalEnv)$first, "label", exact = TRUE), first_label))
all <- mp_get_metadata_projection()$projection
stopifnot(identical(unname(all$annotations$label), list(first_label, "Other label", NULL)))
empty <- mp_get_metadata_projection("absent")$projection
stopifnot(length(empty$annotations$label) == 0L)
mp_set_dataset(NULL)
stopifnot(is.null(mp_get_metadata_projection()))
cat("Metadata projection preserves literal labels, requested order, empty selections and absent data.\n")
