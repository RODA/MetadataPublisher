# Reproducible larger data for the real native/WebR consumer checks.
source('src/library/R/utils.R')
args <- commandArgs(trailingOnly=TRUE)
stopifnot(length(args)==1L)
dir.create(args[1],recursive=TRUE,showWarnings=FALSE)
set.seed(7281)
count <- 50000L
texts <- vapply(seq_len(count), function(i) paste0('România ',paste(sample(c(letters,LETTERS,0:9),64L,replace=TRUE),collapse='')),character(1))
data <- data.frame(id=seq_len(count),text=texts,decimal=round(rnorm(count),2))
data$decimal[seq(7L,count,by=31L)] <- NA_real_
values <- sample(c(1,2,97,98,99,NA_real_),count,replace=TRUE)
data$labelled <- structure(values,class=c('haven_labelled_spss','haven_labelled','vctrs_vctr','double'),labels=c(Yes=1,Unknown=99),na_values=99,na_range=c(97,98))
data$declared <- declared::declared(values,na_values=99,na_range=c(min=97,max=98))
for (name in names(data)) {attr(data[[name]],'label') <- paste('Scale',name);attr(data[[name]],'ID') <- paste0('scale_',name)}
mp_set_dataset(data)
projection <- mp_get_metadata_projection()$projection
for (i in seq_along(data)) {
    attr(data[[i]],'width') <- as.integer(projection$xml_metadata$width[i])
    attr(data[[i]],'decimals') <- as.integer(projection$xml_metadata$decimals[i])
}
mp_set_dataset(data)
xml <- paste0('<?xml version="1.0" encoding="UTF-8"?><codeBook><stdyDscr><citation><titlStmt><titl>Scale fixture</titl></titlStmt></citation></stdyDscr><fileDscr><fileTxt><dimensns><caseQnty>',count,'</caseQnty><varQnty>5</varQnty></dimensns></fileTxt><notes ID="rawdata" subject="R dataset, serialized gzip">',get_embedded_dataset_b64(),'</notes></fileDscr><dataDscr>',paste(mp_get_metadata_projection()$projection$xml,collapse=''),'</dataDscr></codeBook>')
writeLines(xml,file.path(args[1],'scale.xml'),useBytes=TRUE)
windows <- lapply(c(1L,25000L,49998L),function(start) list(start=start,content=mp_get_dataset_content(start,3L,1L,5L)))
jsonlite::write_json(list(rows=count,names=names(data),windows=windows),file.path(args[1],'scale.json'),auto_unbox=TRUE,null='null',digits=NA)
cat('Generated 50000-row/five-column scale fixture.\n')
