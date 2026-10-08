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

# Foreign document IDs belong to the imported data, not an ephemeral sweep.
convert_dataset('tests/fixtures/runtime-parity/study.sav')
ids <- vapply(get('dataset',.GlobalEnv),function(x) attr(x,'ID'),character(1))
stopifnot(all(nzchar(ids)), !anyDuplicated(ids))
for (i in 1:2) {
    projection <- mp_get_metadata_projection()$projection
    stopifnot(identical(unname(unlist(projection$identity$ID)),unname(ids)))
    mp_clear_metadata_sweep()
}
invisible(mp_update_dataset_cell(1,'text','An edited observation'))
invisible(update_variable_meta('decimal','{"type":"character"}'))
stopifnot(identical(vapply(get('dataset',.GlobalEnv),function(x) attr(x,'ID'),character(1)),ids))
encoded <- get_embedded_dataset_b64()
mp_set_dataset(NULL)
invisible(load_embedded_dataset_b64(encoded))
stopifnot(identical(vapply(get('dataset',.GlobalEnv),function(x) attr(x,'ID'),character(1)),ids))
invisible(mp_insert_column('added'))
new_ids <- vapply(get('dataset',.GlobalEnv),function(x) attr(x,'ID'),character(1))
stopifnot(identical(new_ids[names(ids)],ids), nzchar(new_ids['added']), !anyDuplicated(new_ids))
cat('Foreign variable IDs survive sweep recreation, edits, type changes, embedded Save/reopen and column insertion.\n')

# Declared setters can reconstruct vectors; preserve identity and numeric codes.
column <- declared::declared(c(1,97,99),na_values=99,na_range=c(min=97,max=98))
attr(column,'ID') <- 'declared_identity'
mp_set_dataset(data.frame(x=column))
invisible(update_dataset_var_signals_batch('{"vars":[{"name":"x","signal":{"label":"Changed","missing_values":[99],"missing_range":{"min":97,"max":98}}}]}'))
stopifnot(identical(attr(get('dataset',.GlobalEnv)$x,'ID'),'declared_identity'))
stopifnot(identical(mp_get_dataset_content(1,3,1,1)$columnsData[[1]]$declaredMissing,c(FALSE,TRUE,TRUE)))
cat('XML metadata refresh preserves declared identity and numeric missing codes.\n')

unlabelled <- data.frame(x=declared::declared(c(1,99,NA_real_),na_values=99))
attr(unlabelled$x,'ID') <- 'missing-code-id'
mp_set_dataset(unlabelled)
projected <- mp_get_metadata_projection()$projection$xml[[1]]
stopifnot(grepl('<item VALUE="99"',projected,fixed=TRUE))
stopifnot(is.null(attr(get('dataset',.GlobalEnv)$x,'labels',exact=TRUE)))
cat('Unlabelled missing codes are represented in XML without inventing category labels.\n')
