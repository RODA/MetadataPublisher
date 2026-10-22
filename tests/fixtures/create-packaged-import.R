# Rebuild the synthetic fixture with the bundled R launcher. No survey data.
data <- data.frame(
    respondent_id = 1:4,
    trust = declared::declared(c(0, 5, 10, 99),
        labels = c("None" = 0, "Full trust" = 10, "No answer" = 99),
        na_values = 99, label = "Încredere & răspuns"),
    region = c("North", "South", "East", "West")
)
attr(data$respondent_id, "label") <- "Respondent identifier"
attr(data$region, "label") <- "Region name"
DDIwR::convert(data, "tests/fixtures/packaged-import.sav")
