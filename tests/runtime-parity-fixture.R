# Build a small public fixture with genuine R serialization encoding.
source('src/library/R/utils.R')
args <- commandArgs(trailingOnly=TRUE)
stopifnot(length(args)==1L)
dir.create(args[1],recursive=TRUE,showWarnings=FALSE)
data <- data.frame(id=1:4,text=c('România','','quoted & <value>','last'),decimal=c(1.25,2.5,NA,4.75))
data$labelled <- structure(c(1.25,NA_real_,97,99), class=c('haven_labelled_spss','haven_labelled','vctrs_vctr','double'),labels=c(Yes=1.25,Unknown=99),na_values=99,na_range=c(97,98))
data$declared <- declared::declared(c(1,97,99,NA_real_),na_values=99,na_range=c(min=97,max=98))
for (name in names(data)) {attr(data[[name]],'label') <- paste('Label',name);attr(data[[name]],'ID')<-paste0('fixture_',name)}
mp_set_dataset(data)
projection <- mp_get_metadata_projection()$projection
for (i in seq_along(data)) {
    attr(data[[i]],'width') <- as.integer(projection$xml_metadata$width[i])
    attr(data[[i]],'decimals') <- as.integer(projection$xml_metadata$decimals[i])
}
mp_set_dataset(data)
xml <- paste0('<?xml version="1.0" encoding="UTF-8"?><codeBook><stdyDscr><citation><titlStmt><titl>Runtime parity study</titl></titlStmt></citation></stdyDscr><fileDscr><fileTxt><dimensns><caseQnty>4</caseQnty><varQnty>5</varQnty></dimensns></fileTxt><notes ID="rawdata" subject="R dataset, serialized gzip">',get_embedded_dataset_b64(),'</notes></fileDscr><dataDscr>',paste(mp_get_metadata_projection()$projection$xml,collapse=''),'</dataDscr></codeBook>')
writeLines(xml,file.path(args[1],'study.xml'),useBytes=TRUE)
expected <- mp_get_dataset_content(1,4,1,5)
jsonlite::write_json(list(names=names(data),content=expected),file.path(args[1],'expected.json'),auto_unbox=TRUE,null='null',digits=NA)
cat('Generated five-column R/XML fixtures.\n')
