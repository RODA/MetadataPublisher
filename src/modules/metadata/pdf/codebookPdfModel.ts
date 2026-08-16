/** Host-neutral data contract consumed by the bundled Typst codebook template. */

export type CodebookPdfField = {
    label: string;
    value: string;
};

export type CodebookPdfTextBlock = {
    label: string;
    values: string[];
};

export type CodebookPdfFrequencyTableStyle = 'enriched' | 'r-like';

export type CodebookPdfCategory = {
    value: string;
    label: string;
    missing: boolean;
    frequency: string;
    proportion: string;
    percent: string;
    validPercent: string;
    cumulativeValidPercent: string;
    percentValue: number;
};

export type CodebookPdfFrequencySummary = {
    complete: boolean;
    totalFrequency: string;
    totalProportion: string;
    totalPercent: string;
};

export type CodebookPdfStatistic = {
    type: string;
    label: string;
    value: string;
    weighted: boolean;
};

export type CodebookPdfSemanticType = 'char' | 'catchar' | 'num' | 'numcat' | 'cat' | 'catnum';

export type CodebookPdfAnalysisCapabilities = {
    frequency: boolean;
    summary: boolean;
};

export type CodebookPdfVariable = {
    number: number;
    id: string;
    name: string;
    label: string;
    summary: CodebookPdfField[];
    question: string[];
    universe: string[];
    concepts: string[];
    derivation: string[];
    notes: string[];
    categories: CodebookPdfCategory[];
    frequencySummary: CodebookPdfFrequencySummary;
    statistics: CodebookPdfStatistic[];
    semanticType: CodebookPdfSemanticType | '';
    analysis: CodebookPdfAnalysisCapabilities;
};

export type CodebookPdfFile = {
    title: string;
    fields: CodebookPdfField[];
    description: string[];
};

export type CodebookPdfLabels = {
    codebook: string;
    metadataKeyword: string;
    contents: string;
    documentInformation: string;
    studyAtGlance: string;
    studyDescription: string;
    methodology: string;
    dataAccessFiles: string;
    variableIndex: string;
    variableCatalogue: string;
    appendices: string;
    generatedBy: string;
    generatedOn: string;
    pdfLanguage: string;
    codebookLanguage: string;
    identifier: string;
    title: string;
    subtitle: string;
    producer: string;
    distributor: string;
    publicationDate: string;
    version: string;
    citation: string;
    abstract: string;
    geography: string;
    country: string;
    timePeriod: string;
    universe: string;
    analysisUnit: string;
    kindOfData: string;
    keywords: string;
    topics: string;
    sampling: string;
    collectionMode: string;
    instrument: string;
    weighting: string;
    processing: string;
    responseRate: string;
    accessConditions: string;
    fileName: string;
    fileDescription: string;
    cases: string;
    variables: string;
    recordDimensions: string;
    number: string;
    name: string;
    label: string;
    measurementLevel: string;
    measurementNominal: string;
    measurementOrdinal: string;
    measurementInterval: string;
    measurementRatio: string;
    measurementDiscrete: string;
    measurementContinuous: string;
    type: string;
    typeNumeric: string;
    typeCharacter: string;
    format: string;
    width: string;
    decimals: string;
    missingValues: string;
    question: string;
    concept: string;
    derivation: string;
    notes: string;
    codesCategories: string;
    frequencies: string;
    summaryStatistics: string;
    statistic: string;
    frequency: string;
    relative: string;
    percent: string;
    validPercent: string;
    cumulativeValidPercent: string;
    total: string;
    frequencyCases: string;
    totalResponses: string;
    validCases: string;
    invalidCases: string;
    minimum: string;
    maximum: string;
    median: string;
    mode: string;
    mean: string;
    standardDeviation: string;
    weighted: string;
    otherStatistic: string;
    semanticType: string;
    availableAnalyses: string;
    noAnalyses: string;
    semanticChar: string;
    semanticCharacterCategorical: string;
    semanticNumeric: string;
    semanticNumericCategorical: string;
    semanticCategorical: string;
    semanticCategoricalNumeric: string;
    value: string;
    missing: string;
    yes: string;
    no: string;
    page: string;
};

export type CodebookPdfModel = {
    schemaVersion: 1;
    pdfLanguage: string;
    codebookLanguage: string;
    frequencyTableStyle: CodebookPdfFrequencyTableStyle;
    generatedAt: string;
    title: string;
    subtitle: string;
    labels: CodebookPdfLabels;
    coverFields: CodebookPdfField[];
    documentInformation: CodebookPdfField[];
    studyAtGlance: CodebookPdfField[];
    studyDescription: CodebookPdfTextBlock[];
    methodology: CodebookPdfTextBlock[];
    access: CodebookPdfTextBlock[];
    files: CodebookPdfFile[];
    variables: CodebookPdfVariable[];
    appendices: CodebookPdfTextBlock[];
};

export type CodebookPdfTranslator = (key: string) => string;

export const buildCodebookPdfLabels = (t: CodebookPdfTranslator): CodebookPdfLabels => ({
    codebook: t('codebook.codeBook'),
    metadataKeyword: t('pdf.metadataKeyword'),
    contents: t('pdf.contents'),
    documentInformation: t('pdf.documentInformation'),
    studyAtGlance: t('pdf.studyAtGlance'),
    studyDescription: t('codebook.stdyDscr'),
    methodology: t('codebook.method'),
    dataAccessFiles: t('pdf.dataAccessFiles'),
    variableIndex: t('pdf.variableIndex'),
    variableCatalogue: t('pdf.variableCatalogue'),
    appendices: t('pdf.appendices'),
    generatedBy: t('pdf.generatedBy'),
    generatedOn: t('pdf.generatedOn'),
    pdfLanguage: t('pdf.pdfLanguage'),
    codebookLanguage: t('pdf.codebookLanguage'),
    identifier: t('pdf.identifier'),
    title: t('codebook.titl'),
    subtitle: t('codebook.subTitl'),
    producer: t('codebook.producer'),
    distributor: t('codebook.distrbtr'),
    publicationDate: t('codebook.prodDate'),
    version: t('codebook.version'),
    citation: t('codebook.biblCit'),
    abstract: t('codebook.abstract'),
    geography: t('codebook.geogCover'),
    country: t('codebook.nation'),
    timePeriod: t('codebook.timePrd'),
    universe: t('codebook.universe'),
    analysisUnit: t('codebook.anlyUnit'),
    kindOfData: t('codebook.dataKind'),
    keywords: t('codebook.keyword'),
    topics: t('codebook.topcClas'),
    sampling: t('codebook.sampProc'),
    collectionMode: t('codebook.collMode'),
    instrument: t('codebook.resInstru'),
    weighting: t('codebook.weight'),
    processing: t('codebook.cleanOps'),
    responseRate: t('codebook.respRate'),
    accessConditions: t('codebook.conditions'),
    fileName: t('codebook.fileName'),
    fileDescription: t('codebook.fileCont'),
    cases: t('codebook.caseQnty'),
    variables: t('codebook.varQnty'),
    recordDimensions: t('codebook.recDimnsn'),
    number: t('pdf.number'),
    name: t('page.variables.name'),
    label: t('page.variables.label'),
    measurementLevel: t('page.variables.measure'),
    measurementNominal: t('pdf.measurement.nominal'),
    measurementOrdinal: t('pdf.measurement.ordinal'),
    measurementInterval: t('pdf.measurement.interval'),
    measurementRatio: t('pdf.measurement.ratio'),
    measurementDiscrete: t('pdf.measurement.discrete'),
    measurementContinuous: t('pdf.measurement.continuous'),
    type: t('page.variables.type'),
    typeNumeric: t('pdf.type.numeric'),
    typeCharacter: t('pdf.type.character'),
    format: t('codebook.varFormat'),
    width: t('page.variables.width'),
    decimals: t('pdf.decimals'),
    missingValues: t('pdf.missingValues'),
    question: t('codebook.qstn'),
    concept: t('codebook.concept'),
    derivation: t('codebook.derivation'),
    notes: t('codebook.notes'),
    codesCategories: t('pdf.codesCategories'),
    frequencies: t('pdf.frequencies'),
    summaryStatistics: t('pdf.summaryStatistics'),
    statistic: t('pdf.statistic'),
    frequency: t('pdf.frequency'),
    relative: t('pdf.relative'),
    percent: t('pdf.percent'),
    validPercent: t('pdf.validPercent'),
    cumulativeValidPercent: t('pdf.cumulativeValidPercent'),
    total: t('pdf.total'),
    frequencyCases: t('pdf.frequencyCases'),
    totalResponses: t('pdf.totalResponses'),
    validCases: t('pdf.validCases'),
    invalidCases: t('pdf.invalidCases'),
    minimum: t('pdf.minimum'),
    maximum: t('pdf.maximum'),
    median: t('pdf.median'),
    mode: t('pdf.mode'),
    mean: t('pdf.mean'),
    standardDeviation: t('pdf.standardDeviation'),
    weighted: t('pdf.weighted'),
    otherStatistic: t('pdf.otherStatistic'),
    semanticType: t('pdf.semanticType'),
    availableAnalyses: t('pdf.availableAnalyses'),
    noAnalyses: t('pdf.noAnalyses'),
    semanticChar: t('pdf.semanticType.char'),
    semanticCharacterCategorical: t('pdf.semanticType.catchar'),
    semanticNumeric: t('pdf.semanticType.num'),
    semanticNumericCategorical: t('pdf.semanticType.numcat'),
    semanticCategorical: t('pdf.semanticType.cat'),
    semanticCategoricalNumeric: t('pdf.semanticType.catnum'),
    value: t('page.metadata.value'),
    missing: t('pdf.missing'),
    yes: t('pdf.yes'),
    no: t('pdf.no'),
    page: t('pdf.page'),
});
