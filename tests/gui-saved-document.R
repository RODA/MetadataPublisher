# Inspect the actual file written by the GUI with the installed bundled R.
args <- commandArgs(trailingOnly = TRUE)
stopifnot(length(args) == 2L, as.character(packageVersion('DDIwR')) == '0.22')
read_document <- function(file) {
    document <- xml2::read_xml(file)
    xml2::xml_ns_strip(document)
    raw <- xml2::xml_text(xml2::xml_find_first(document, './/notes[@ID="rawdata"]'))
    data <- unserialize(memDecompress(base64enc::base64decode(raw), type = 'gzip'))
    variables <- xml2::xml_find_all(document, './/dataDscr/var')
    list(document = document, data = data, variables = variables)
}
before <- read_document(args[1])
after <- read_document(args[2])
stopifnot(identical(names(before$data), names(after$data)), identical(dim(before$data), dim(after$data)))
for (name in names(before$data)) {
    original <- before$data[[name]]
    saved <- after$data[[name]]
    original_values <- original; attributes(original_values) <- NULL
    saved_values <- saved; attributes(saved_values) <- NULL
    stopifnot(identical(original_values, saved_values))
    for (key in c('label', 'labels', 'na_values', 'na_range', 'ID')) {
        stopifnot(identical(attr(original, key), attr(saved, key)))
    }
}
stopifnot(identical(xml2::xml_attr(before$variables, 'name'), xml2::xml_attr(after$variables, 'name')))
stopifnot(identical(xml2::xml_attr(before$variables, 'ID'), xml2::xml_attr(after$variables, 'ID')))
for (element in c('labl', 'varFormat', 'catgry/labl', 'catgry/catValu', 'invalrng/item', 'invalrng/range')) {
    project <- function(vars) lapply(vars, function(variable) {
        nodes <- xml2::xml_find_all(variable, element)
        list(text = xml2::xml_text(nodes), attributes = lapply(nodes, xml2::xml_attrs))
    })
    stopifnot(identical(project(before$variables), project(after$variables)))
}
cat('GUI file preserves every fixture value, variable identity, label, category and missing-code/range attribute.\n')
