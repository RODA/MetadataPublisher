# Read every column of labelled data without changing stored values/metadata.
source('src/library/R/utils.R')
invisible(loadNamespace('vctrs'))
x <- structure(c(1.25, NA_real_, 97, 99),
    class=c('haven_labelled_spss','haven_labelled','vctrs_vctr','double'),
    labels=c(Yes=1.25,Unknown=99), na_values=99, na_range=c(97,98))
data <- data.frame(id=1:4, text=c('România','','x','y'), factor=factor(c('a','b','a','b')))
data$labelled <- x
data$declared <- declared::declared(c(1,97,99,NA_real_), na_values=99, na_range=c(min=97,max=98))
mp_set_dataset(data)
before <- serialize(get('dataset',.GlobalEnv),NULL)
content <- mp_get_dataset_content(1,4,1,ncol(data))
stopifnot(content$rowCount==4L,content$colCount==5L)
stopifnot(identical(content$columnsData[[4]]$raw,c('1.25','','97','99')))
stopifnot(identical(content$columnsData[[4]]$declaredMissing,c(FALSE,FALSE,TRUE,TRUE)))
stopifnot(identical(content$columnsData[[5]]$raw,c('1','97','99','')))
stopifnot(identical(content$columnsData[[5]]$declaredMissing,c(FALSE,TRUE,TRUE,FALSE)))
stopifnot(identical(mp_get_dataset_content(2,2,4,1)$columnsData[[1]]$raw,c('','97')))
stopifnot(length(mp_get_dataset_content(1,0,1,5)$columnsData)==0L)
stopifnot(identical(serialize(get('dataset',.GlobalEnv),NULL),before))
# Metadata/statistics must also adapt labelled vectors without vctrs dispatch.
projection <- mp_get_metadata_projection()$projection
stopifnot(identical(unname(projection$identity$name),names(data)))
for (name in names(data)) {
    stopifnot(is.list(describe_variable(name)),is.list(describe_variable_stats(name)))
}
stopifnot(identical(serialize(get('dataset',.GlobalEnv),NULL),before))
# Malformed imported range attributes cannot break an entire metadata batch.
bad <- data
attr(bad$labelled,'na_range') <- c(99,97)
mp_set_dataset(bad)
bad_before <- serialize(get('dataset',.GlobalEnv),NULL)
stopifnot(is.null(describe_variable('labelled')$na_range))
stopifnot(length(mp_get_metadata_projection()$projection$identity$name)==ncol(bad))
stopifnot(identical(serialize(get('dataset',.GlobalEnv),NULL),bad_before))
mp_set_dataset(data.frame())
stopifnot(length(mp_get_dataset_content(1,5,1,5)$columnsData)==0L)
cat('Every labelled/factor/text column, missing codes, row slices and empty windows read without modifying the dataset.\n')
