#let model = json("codebook.json")
#let labels = model.labels

#let navy = rgb("#173B4D")
#let teal = rgb("#1C7184")
#let pale = rgb("#EAF3F5")
#let line-color = rgb("#CBD9DD")
#let muted = rgb("#5E6F77")
#let missing-fill = rgb("#F2F2F2")
#let compact-table-row-limit = 12

#set document(
  title: model.title,
  author: "MetadataPublisher",
  keywords: (labels.codebook, labels.metadataKeyword, model.pdfLanguage, model.codebookLanguage),
)
#set text(font: "Inter", size: 9.5pt, fill: navy, lang: model.pdfLanguage)
#set par(leading: 0.72em)
#set heading(numbering: none)

#show heading.where(level: 1): item => block(
  above: 5mm,
  below: 4mm,
  breakable: false,
)[
  #set text(size: 19pt, weight: "bold", fill: teal)
  #item.body
  #v(1.5mm)
  #line(length: 100%, stroke: 1pt + teal)
]

#show heading.where(level: 2): item => block(
  above: 4mm,
  below: 2mm,
  breakable: false,
  sticky: true,
)[
  #set text(size: 12pt, weight: "semibold", fill: navy)
  #item.body
]

#show heading.where(level: 3): item => block(
  above: 4mm,
  below: 1.5mm,
  breakable: false,
)[
  #set text(size: 10.5pt, weight: "semibold", fill: teal)
  #item.body
]

#let field-table(fields) = {
  if fields.len() > 0 {
    let cells = ()
    for field in fields {
      cells.push(table.cell(fill: white)[#text(weight: "semibold")[#field.label]])
      cells.push(table.cell()[#field.value])
    }
    table(
      columns: (34%, 66%),
      inset: (x: 5pt, y: 4pt),
      stroke: line-color,
      align: (left, left),
      ..cells,
    )
  }
}

#let text-blocks(blocks) = {
  for section in blocks {
    heading(level: 2, outlined: false, section.label)
    for value in section.values {
      block(above: 0pt, below: 2.5mm)[#value]
    }
  }
}

#let chapter(title) = {
  pagebreak()
  heading(level: 1, title)
}

#let variable-target(variable) = label("variable-" + str(variable.number))

#let variable-page(variable) = context {
  let target = variable-target(variable)
  link(target)[#counter(page).at(target).first()]
}

#let variable-index(variables) = {
  let cells = ()
  for variable in variables {
    cells.push([#variable.number])
    cells.push([#variable.name])
    cells.push([#variable.label])
    let level = variable.summary.find(field => field.label == labels.measurementLevel)
    cells.push([#if level != none { level.value }])
    cells.push([#variable-page(variable)])
  }
  table(
    columns: (10mm, 28mm, 1fr, 27mm, 14mm),
    inset: (x: 4pt, y: 3.5pt),
    stroke: line-color,
    table.header(
      repeat: true,
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.number]],
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.name]],
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.label]],
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.measurementLevel]],
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.page]],
    ),
    ..cells,
  )
}

#let category-table(categories, repeat-header) = {
  let cells = ()
  for category in categories {
    let fill = if category.missing { missing-fill } else { none }
    cells.push(table.cell(fill: fill)[#text(font: "Roboto Mono", size: 8.5pt)[#category.value]])
    cells.push(table.cell(fill: fill)[#category.label])
    cells.push(table.cell(fill: fill)[#if category.missing { labels.yes } else { labels.no }])
  }
  table(
    columns: (26mm, 1fr, 20mm),
    inset: (x: 4pt, y: 3.5pt),
    stroke: line-color,
    table.header(
      repeat: repeat-header,
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.value]],
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.label]],
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.missing]],
    ),
    ..cells,
  )
}

#let percent-bar(value) = block(
  width: 100%,
  height: 2.8mm,
)[
  #align(left + horizon)[
    #block(width: value * 1%, height: 2.8mm, fill: teal)
  ]
]

#let enriched-cases-cell(frequency, percent, percent-value, fill: none, strong: false) = table.cell(
  fill: fill,
)[
  #grid(
    columns: (16mm, 4mm, 1fr, 2mm, 15mm),
    column-gutter: 0pt,
    align: (right, left, center + horizon, left, right),
    text(weight: if strong { "semibold" } else { "regular" })[#frequency],
    [],
    if percent-value >= 0 { percent-bar(percent-value) },
    [],
    text(weight: if strong { "semibold" } else { "regular" })[#percent%],
  )
]

#let enriched-frequency-table(variable, repeat-header) = {
  let cells = ()
  for category in variable.categories {
    let fill = if category.missing { missing-fill } else { none }
    cells.push(table.cell(fill: fill)[#text(font: "Roboto Mono", size: 8.5pt)[#category.value]])
    cells.push(table.cell(fill: fill)[#category.label])
    cells.push(enriched-cases-cell(
      category.frequency,
      category.percent,
      category.percentValue,
      fill: fill,
    ))
  }
  cells.push(table.cell(colspan: 2)[#text(weight: "semibold")[#labels.total]])
  cells.push(enriched-cases-cell(
    variable.frequencySummary.totalFrequency,
    variable.frequencySummary.totalPercent,
    -1,
    strong: true,
  ))
  table(
    columns: (21mm, 1fr, 70mm),
    inset: (x: 4pt, y: 3.5pt),
    stroke: line-color,
    table.header(
      repeat: repeat-header,
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.value]],
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.label]],
      table.cell(fill: pale)[
        #grid(
          columns: (16mm, 4mm, 1fr, 2mm, 15mm),
          column-gutter: 0pt,
          align: (right, left, left, left, right),
          text(fill: navy, weight: "semibold")[#labels.frequencyCases],
          [],
          [],
          [],
          [],
        )
      ],
    ),
    ..cells,
  )
}

#let r-like-frequency-table(variable, repeat-header) = {
  let cells = ()
  for category in variable.categories {
    let fill = if category.missing { missing-fill } else { none }
    cells.push(table.cell(fill: fill, align: right)[#text(font: "Roboto Mono", size: 8.5pt)[#category.value]])
    cells.push(table.cell(fill: fill)[#category.label])
    cells.push(table.cell(fill: fill, align: right)[#category.frequency])
    cells.push(table.cell(fill: fill, align: right)[#category.proportion])
    cells.push(table.cell(fill: fill, align: right)[#category.percent])
    cells.push(table.cell(fill: fill, align: right)[#category.validPercent])
    cells.push(table.cell(fill: fill, align: right)[#category.cumulativeValidPercent])
  }
  cells.push(table.cell(colspan: 2)[#text(weight: "semibold")[#labels.total]])
  cells.push(table.cell(align: right)[#text(weight: "semibold")[#variable.frequencySummary.totalFrequency]])
  cells.push(table.cell(align: right)[#text(weight: "semibold")[#variable.frequencySummary.totalProportion]])
  cells.push(table.cell(align: right)[#text(weight: "semibold")[#variable.frequencySummary.totalPercent]])
  cells.push(table.cell([]))
  cells.push(table.cell([]))
  table(
    columns: (15mm, 1fr, 17mm, 14mm, 14mm, 18mm, 22mm),
    inset: (x: 3pt, y: 3.5pt),
    stroke: line-color,
    table.header(
      repeat: repeat-header,
      table.cell(fill: pale, align: right)[#text(fill: navy, size: 8pt, weight: "semibold")[#labels.value]],
      table.cell(fill: pale)[#text(fill: navy, size: 8pt, weight: "semibold")[#labels.label]],
      table.cell(fill: pale, align: right)[#text(fill: navy, size: 8pt, weight: "semibold")[#labels.frequencyCases]],
      table.cell(fill: pale, align: right)[#text(fill: navy, size: 8pt, weight: "semibold")[#labels.relative]],
      table.cell(fill: pale, align: right)[#text(fill: navy, size: 8pt, weight: "semibold")[#labels.percent]],
      table.cell(fill: pale, align: right)[#text(fill: navy, size: 8pt, weight: "semibold")[#labels.validPercent]],
      table.cell(fill: pale, align: right)[#text(fill: navy, size: 8pt, weight: "semibold")[#labels.cumulativeValidPercent]],
    ),
    ..cells,
  )
}

#let statistics-table(statistics, repeat-header) = {
  let cells = ()
  for statistic in statistics {
    cells.push(table.cell(fill: white)[#text(weight: "semibold")[#statistic.label]])
    cells.push(table.cell(align: right)[#statistic.value])
  }
  table(
    columns: (1fr, 34mm),
    inset: (x: 4pt, y: 3.5pt),
    stroke: line-color,
    table.header(
      repeat: repeat-header,
      table.cell(fill: pale)[#text(fill: navy, weight: "semibold")[#labels.statistic]],
      table.cell(fill: pale, align: right)[#text(fill: navy, weight: "semibold")[#labels.value]],
    ),
    ..cells,
  )
}

#let table-section(title, row-count, body) = block(
  width: 100%,
  above: 4mm,
  breakable: row-count > compact-table-row-limit,
)[
  #heading(level: 3, outlined: false, title)
  #body
]

#page(
  paper: "a4",
  margin: (top: 24mm, right: 20mm, bottom: 22mm, left: 20mm),
  numbering: none,
)[
  #align(center + horizon)[
    #block(width: 82%)[
      #text(size: 11pt, weight: "semibold", fill: teal)[#labels.codebook]
      #v(10mm)
      #text(size: 28pt, weight: "bold", fill: navy)[#model.title]
      #if model.subtitle != "" {
        v(4mm)
        text(size: 15pt, fill: muted)[#model.subtitle]
      }
      #v(12mm)
      #line(length: 40mm, stroke: 2pt + teal)
      #v(10mm)
      #field-table(model.coverFields)
      #v(18mm)
      #text(size: 9pt, fill: muted)[#labels.generatedBy]
      #linebreak()
      #text(size: 8pt, fill: muted)[#labels.pdfLanguage: #model.pdfLanguage]
      #linebreak()
      #text(size: 8pt, fill: muted)[#labels.codebookLanguage: #model.codebookLanguage]
    ]
  ]
]

#counter(page).update(1)
#set page(
  paper: "a4",
  margin: (top: 24mm, right: 20mm, bottom: 22mm, left: 20mm),
  numbering: "1",
  header: none,
  footer: context {
    line(length: 100%, stroke: 0.5pt + line-color)
    v(1.5mm)
    set text(size: 7.5pt, fill: muted)
    grid(
      columns: (1fr, 1fr, 1fr),
      align: (left, center, right),
      [#labels.pdfLanguage: #model.pdfLanguage],
      [#labels.generatedOn #model.generatedAt.slice(0, 10)],
      counter(page).display("1"),
    )
  },
)

#heading(level: 1, outlined: false, labels.contents)
#outline(title: none, depth: 1, indent: auto)

#if model.documentInformation.len() > 0 {
  chapter(labels.documentInformation)
  field-table(model.documentInformation)
}

#if model.studyAtGlance.len() > 0 {
  chapter(labels.studyAtGlance)
  field-table(model.studyAtGlance)
}

#if model.studyDescription.len() > 0 {
  chapter(labels.studyDescription)
  text-blocks(model.studyDescription)
}

#if model.methodology.len() > 0 {
  chapter(labels.methodology)
  text-blocks(model.methodology)
}

#if model.access.len() > 0 or model.files.len() > 0 {
  chapter(labels.dataAccessFiles)
  text-blocks(model.access)
  for file in model.files {
    heading(level: 2, outlined: false, file.title)
    field-table(file.fields)
    for paragraph in file.description {
      block(above: 2mm)[#paragraph]
    }
  }
}

#if model.variables.len() > 0 {
  chapter(labels.variableIndex)
  variable-index(model.variables)

  chapter(labels.variableCatalogue)
  for variable in model.variables {
    let target = variable-target(variable)
    if variable.number > 1 {
      v(9mm, weak: true)
    }
    [
      #heading(
        level: 2,
        outlined: false,
        [#variable.number. #variable.name - #variable.label],
      )
      #target
    ]
    block(width: 100%, breakable: false)[
      #field-table(variable.summary)
    ]
    if variable.question.len() > 0 {
      heading(level: 3, outlined: false, labels.question)
      for value in variable.question { block(below: 2mm)[#value] }
    }
    if variable.universe.len() > 0 {
      heading(level: 3, outlined: false, labels.universe)
      for value in variable.universe { block(below: 2mm)[#value] }
    }
    if variable.concepts.len() > 0 {
      heading(level: 3, outlined: false, labels.concept)
      for value in variable.concepts { block(below: 2mm)[#value] }
    }
    if variable.categories.len() > 0 {
      let has-frequencies = variable.frequencySummary.complete
      let category-row-count = variable.categories.len() + if has-frequencies { 1 } else { 0 }
      table-section(
        if has-frequencies { labels.frequencies } else { labels.codesCategories },
        category-row-count,
        if has-frequencies and model.frequencyTableStyle == "r-like" {
          r-like-frequency-table(
            variable,
            category-row-count > compact-table-row-limit,
          )
        } else if has-frequencies {
          enriched-frequency-table(
            variable,
            category-row-count > compact-table-row-limit,
          )
        } else {
          category-table(
            variable.categories,
            category-row-count > compact-table-row-limit,
          )
        },
      )
    }
    if variable.statistics.len() > 0 {
      table-section(
        labels.summaryStatistics,
        variable.statistics.len(),
        statistics-table(
          variable.statistics,
          variable.statistics.len() > compact-table-row-limit,
        ),
      )
    }
    if variable.derivation.len() > 0 {
      heading(level: 3, outlined: false, labels.derivation)
      for value in variable.derivation { block(below: 2mm)[#value] }
    }
    if variable.notes.len() > 0 {
      heading(level: 3, outlined: false, labels.notes)
      for value in variable.notes { block(below: 2mm)[#value] }
    }
  }
}

#if model.appendices.len() > 0 {
  chapter(labels.appendices)
  text-blocks(model.appendices)
}
