/** Projects DDI Codebook trees and variable fragments into the PDF model. */

import { parseXmlToTree } from '../mutations/codebookXmlTree';
import {
    buildCodebookPdfLabels,
    type CodebookPdfCategory,
    type CodebookPdfField,
    type CodebookPdfFile,
    type CodebookPdfFrequencySummary,
    type CodebookPdfFrequencyTableStyle,
    type CodebookPdfModel,
    type CodebookPdfSemanticType,
    type CodebookPdfStatistic,
    type CodebookPdfTextBlock,
    type CodebookPdfTranslator,
    type CodebookPdfVariable,
} from './codebookPdfModel';

type DdiNode = {
    name?: string;
    value?: unknown;
    attributes?: Record<string, unknown>;
    attrs?: Record<string, unknown>;
    children?: DdiNode[];
};

export type CodebookPdfVariableSource = {
    name?: string;
    xml: string;
};

export type ProjectCodebookPdfOptions = {
    codebookLanguage: string;
    pdfLanguage: string;
    translate: CodebookPdfTranslator;
    generatedAt?: string;
    variableSources?: CodebookPdfVariableSource[];
    variableSemanticTypes?: Record<string, unknown>;
    frequencyTableStyle?: CodebookPdfFrequencyTableStyle;
};

const semanticTypes = new Set<CodebookPdfSemanticType>([
    'char',
    'catchar',
    'num',
    'numcat',
    'cat',
    'catnum',
]);

const normalizeSemanticType = (value: unknown): CodebookPdfSemanticType | '' => {
    const normalized = String(value ?? '').trim().toLowerCase() as CodebookPdfSemanticType;
    return semanticTypes.has(normalized) ? normalized : '';
};

const localName = (name: unknown): string => {
    const value = String(name ?? '').trim();
    const index = value.indexOf(':');
    return (index >= 0 ? value.slice(index + 1) : value).toLowerCase();
};

const attrs = (node: DdiNode | null | undefined): Record<string, unknown> => {
    if (!node) return {};
    return node.attributes || node.attrs || {};
};

const attr = (node: DdiNode | null | undefined, ...names: string[]): string => {
    const record = attrs(node);
    for (const [key, value] of Object.entries(record)) {
        if (names.some((name) => localName(key) === localName(name))) {
            const text = String(value ?? '').trim();
            if (text) return text;
        }
    }
    return '';
};

const languageBase = (language: string): string => String(language || '').trim().toLowerCase().split(/[-_]/)[0];

const languageMatches = (candidate: string, selected: string): boolean => {
    const a = String(candidate || '').trim().toLowerCase();
    const b = String(selected || '').trim().toLowerCase();
    if (!a || !b) return false;
    return a === b || languageBase(a) === languageBase(b);
};

const childNodes = (node: DdiNode | null | undefined, name?: string): DdiNode[] => {
    const children = Array.isArray(node?.children) ? node.children : [];
    if (!name) return children;
    const target = localName(name);
    return children.filter((child) => localName(child?.name) === target);
};

const localizedText = (node: DdiNode | null | undefined, language: string): string => {
    if (!node) return '';
    const nodeLanguage = attr(node, 'xml:lang', 'lang');
    if (nodeLanguage && !languageMatches(nodeLanguage, language)) return '';

    const parts: string[] = [];
    const own = String(node.value ?? '').replace(/\s+/g, ' ').trim();
    if (own) parts.push(own);
    for (const child of childNodes(node)) {
        const value = localizedText(child, language);
        if (value) parts.push(value);
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
};

const selectedChildren = (node: DdiNode | null | undefined, name: string, language: string): DdiNode[] => {
    const candidates = childNodes(node, name);
    const matching = candidates.filter((candidate) => languageMatches(attr(candidate, 'xml:lang', 'lang'), language));
    if (matching.length) return matching;
    return candidates.filter((candidate) => !attr(candidate, 'xml:lang', 'lang'));
};

const nodesAtPath = (node: DdiNode | null | undefined, path: string[]): DdiNode[] => {
    let current = node ? [node] : [];
    for (const segment of path) {
        current = current.flatMap((candidate) => childNodes(candidate, segment));
    }
    return current;
};

const valuesAtPath = (node: DdiNode | null | undefined, path: string[], language: string): string[] => {
    if (!path.length) return [];
    const parents = path.length === 1 ? (node ? [node] : []) : nodesAtPath(node, path.slice(0, -1));
    const values = parents.flatMap((parent) => selectedChildren(parent, path[path.length - 1], language))
        .map((candidate) => localizedText(candidate, language))
        .filter(Boolean);
    return Array.from(new Set(values));
};

const firstAtPath = (node: DdiNode | null | undefined, path: string[]): DdiNode | null => {
    return nodesAtPath(node, path)[0] || null;
};

const firstValue = (node: DdiNode | null | undefined, path: string[], language: string): string => {
    return valuesAtPath(node, path, language)[0] || '';
};

const joinValues = (values: string[]): string => Array.from(new Set(values.filter(Boolean))).join('; ');

const addField = (fields: CodebookPdfField[], label: string, value: string): void => {
    const clean = String(value || '').trim();
    if (clean) fields.push({ label, value: clean });
};

const addBlock = (blocks: CodebookPdfTextBlock[], label: string, values: string[]): void => {
    const clean = Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean)));
    if (clean.length) blocks.push({ label, values: clean });
};

const rootNode = (book: unknown): DdiNode | null => {
    if (!book || typeof book !== 'object') return null;
    const direct = book as DdiNode;
    if (localName(direct.name) === 'codebook') return direct;
    for (const value of Object.values(book as Record<string, unknown>)) {
        if (value && typeof value === 'object' && localName((value as DdiNode).name) === 'codebook') {
            return value as DdiNode;
        }
    }
    return null;
};

const dateLikeValue = (node: DdiNode, language: string): string => {
    return localizedText(node, language)
        || attr(node, 'date', 'start', 'end')
        || [attr(node, 'cycle'), attr(node, 'event')].filter(Boolean).join(' ');
};

const dateValuesAtPath = (node: DdiNode | null, path: string[], language: string): string[] => {
    const candidates = nodesAtPath(node, path);
    const matching = candidates.filter((candidate) => languageMatches(attr(candidate, 'xml:lang', 'lang'), language));
    const selected = matching.length ? matching : candidates.filter((candidate) => !attr(candidate, 'xml:lang', 'lang'));
    return selected.map((candidate) => dateLikeValue(candidate, language)).filter(Boolean);
};

const projectFiles = (root: DdiNode, language: string, labels: ReturnType<typeof buildCodebookPdfLabels>): CodebookPdfFile[] => {
    return childNodes(root, 'fileDscr').map((file, index) => {
        const fileName = firstValue(file, ['fileTxt', 'fileName'], language)
            || attr(file, 'ID', 'id')
            || `${labels.fileName} ${index + 1}`;
        const fields: CodebookPdfField[] = [];
        addField(fields, labels.fileName, fileName);
        addField(fields, labels.cases, firstValue(file, ['fileTxt', 'dimensns', 'caseQnty'], language));
        addField(fields, labels.variables, firstValue(file, ['fileTxt', 'dimensns', 'varQnty'], language));
        addField(fields, labels.recordDimensions, joinValues([
            firstValue(file, ['fileTxt', 'dimensns', 'recPrCas'], language),
            firstValue(file, ['fileTxt', 'fileStrc', 'recGrp', 'recDimnsn'], language),
        ]));
        return {
            title: fileName,
            fields,
            description: valuesAtPath(file, ['fileTxt', 'fileCont'], language),
        };
    });
};

const categoryMissing = (category: DdiNode): boolean => {
    const value = attr(category, 'missing', 'isMissing').toLowerCase();
    return value === 'y' || value === 'yes' || value === 'true' || value === '1';
};

const isWeightedStatistic = (node: DdiNode): boolean => attr(node, 'wgtd').toLowerCase() === 'wgtd';

const categoryStatistic = (category: DdiNode, type: 'freq' | 'percent', language: string): string => {
    const candidates = childNodes(category, 'catStat').filter((stat) => {
        const statisticType = attr(stat, 'type').toLowerCase() || 'freq';
        return statisticType === type;
    });
    const selected = candidates.find((stat) => !isWeightedStatistic(stat));
    return selected ? localizedText(selected, language) : '';
};

const finiteStatistic = (value: string): number | null => {
    let normalized = String(value || '').trim().replace(/\s+/g, '');
    if (/^[+-]?\d{1,3}(,\d{3})+(?:\.\d+)?$/.test(normalized)) {
        normalized = normalized.replace(/,/g, '');
    }
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
    const number = Number(normalized);
    return Number.isFinite(number) ? number : null;
};

const approximatelyEqual = (left: number, right: number): boolean => {
    return Math.abs(left - right) <= Math.max(1e-9, Math.abs(right) * 1e-9);
};

const formatDerivedPercent = (value: number): string => value.toFixed(1);

const formatDerivedProportion = (value: number): string => value.toFixed(3);

const formatFrequency = (value: number): string => Number.isInteger(value)
    ? value.toFixed(0)
    : String(value);

const emptyFrequencySummary = (): CodebookPdfFrequencySummary => ({
    complete: false,
    totalFrequency: '',
    totalProportion: '',
    totalPercent: '',
});

const languageSelectedNodes = (nodes: DdiNode[], language: string): DdiNode[] => {
    const matching = nodes.filter((node) => languageMatches(attr(node, 'xml:lang', 'lang'), language));
    if (matching.length) return matching;
    return nodes.filter((node) => !attr(node, 'xml:lang', 'lang'));
};

const consistentStatistic = (nodes: DdiNode[], language: string): number | null | undefined => {
    const selected = languageSelectedNodes(nodes.filter((node) => !isWeightedStatistic(node)), language);
    if (selected.length === 0) return undefined;
    const values = selected.map((node) => finiteStatistic(localizedText(node, language)));
    if (values.some((value) => value === null || (value ?? -1) < 0)) return null;
    const numeric = values as number[];
    return numeric.every((value) => approximatelyEqual(value, numeric[0])) ? numeric[0] : null;
};

const deriveFrequencyStatistics = (
    node: DdiNode,
    categories: CodebookPdfCategory[],
    language: string,
): CodebookPdfFrequencySummary => {
    if (categories.length === 0) return emptyFrequencySummary();

    const frequencies = categories.map((category) => finiteStatistic(category.frequency));
    if (frequencies.some((frequency) => frequency === null || (frequency ?? -1) < 0)) {
        return emptyFrequencySummary();
    }
    const numericFrequencies = frequencies as number[];
    const categoryTotal = numericFrequencies.reduce((sum, frequency) => sum + frequency, 0);
    if (!(categoryTotal > 0)) return emptyFrequencySummary();

    const totalResponses = consistentStatistic(childNodes(node, 'TotlResp'), language);
    const valid = consistentStatistic(
        childNodes(node, 'sumStat').filter((statistic) => attr(statistic, 'type').toLowerCase() === 'vald'),
        language,
    );
    const invalid = consistentStatistic(
        childNodes(node, 'sumStat').filter((statistic) => attr(statistic, 'type').toLowerCase() === 'invd'),
        language,
    );
    if (totalResponses === null || valid === null || invalid === null) return emptyFrequencySummary();

    const explicitTotals: number[] = [];
    if (totalResponses !== undefined) explicitTotals.push(totalResponses);
    if (valid !== undefined && invalid !== undefined) explicitTotals.push(valid + invalid);
    if (explicitTotals.length === 0
        || explicitTotals.some((total) => !(total > 0) || !approximatelyEqual(total, categoryTotal))) {
        return emptyFrequencySummary();
    }

    const total = explicitTotals[0];
    const validTotal = categories.reduce((sum, category, index) => (
        category.missing ? sum : sum + numericFrequencies[index]
    ), 0);
    const lastValidIndex = categories.reduce((last, category, index) => category.missing ? last : index, -1);
    let cumulativeValid = 0;

    categories.forEach((category, index) => {
        const frequency = numericFrequencies[index];
        const proportion = frequency / total;
        category.proportion = formatDerivedProportion(proportion);
        category.percent = formatDerivedPercent(proportion * 100);
        category.percentValue = Math.max(0, Math.min(100, proportion * 100));
        if (!category.missing && validTotal > 0) {
            cumulativeValid += frequency;
            category.validPercent = formatDerivedPercent((frequency / validTotal) * 100);
            category.cumulativeValidPercent = index === lastValidIndex
                ? '100.0'
                : formatDerivedPercent((cumulativeValid / validTotal) * 100);
        }
    });

    return {
        complete: true,
        totalFrequency: formatFrequency(total),
        totalProportion: '1.000',
        totalPercent: '100.0',
    };
};

const summaryStatisticLabel = (
    node: DdiNode,
    labels: ReturnType<typeof buildCodebookPdfLabels>,
): { type: string; label: string } => {
    const type = attr(node, 'type').toLowerCase() || 'other';
    const mapped: Record<string, string> = {
        mean: labels.mean,
        medn: labels.median,
        median: labels.median,
        mode: labels.mode,
        vald: labels.validCases,
        invd: labels.invalidCases,
        min: labels.minimum,
        max: labels.maximum,
        stdev: labels.standardDeviation,
    };
    const otherType = attr(node, 'otherType');
    return {
        type,
        label: mapped[type] || otherType || labels.otherStatistic,
    };
};

const projectSummaryStatistics = (
    node: DdiNode,
    language: string,
    labels: ReturnType<typeof buildCodebookPdfLabels>,
): CodebookPdfStatistic[] => {
    const statistics: CodebookPdfStatistic[] = [];
    for (const response of selectedChildren(node, 'TotlResp', language)) {
        const value = localizedText(response, language);
        if (value) {
            statistics.push({
                type: 'total-responses',
                label: labels.totalResponses,
                value,
                weighted: false,
            });
        }
    }
    for (const statistic of childNodes(node, 'sumStat')) {
        const value = localizedText(statistic, language);
        if (!value) continue;
        const descriptor = summaryStatisticLabel(statistic, labels);
        const weighted = isWeightedStatistic(statistic);
        statistics.push({
            type: descriptor.type,
            label: weighted ? `${descriptor.label} (${labels.weighted})` : descriptor.label,
            value,
            weighted,
        });
    }
    return statistics;
};

const semanticTypeLabel = (
    semanticType: CodebookPdfSemanticType,
    labels: ReturnType<typeof buildCodebookPdfLabels>,
): string => ({
    char: labels.semanticChar,
    catchar: labels.semanticCharacterCategorical,
    num: labels.semanticNumeric,
    numcat: labels.semanticNumericCategorical,
    cat: labels.semanticCategorical,
    catnum: labels.semanticCategoricalNumeric,
})[semanticType];

const semanticCapabilities = (semanticType: CodebookPdfSemanticType) => ({
    frequency: semanticType.includes('cat'),
    summary: semanticType.includes('num'),
});

const localizedVariableType = (
    value: string,
    labels: ReturnType<typeof buildCodebookPdfLabels>,
): string => ({
    numeric: labels.typeNumeric,
    character: labels.typeCharacter,
})[value.toLowerCase()] || value;

const localizedMeasurementLevel = (
    value: string,
    labels: ReturnType<typeof buildCodebookPdfLabels>,
): string => ({
    nominal: labels.measurementNominal,
    ordinal: labels.measurementOrdinal,
    interval: labels.measurementInterval,
    ratio: labels.measurementRatio,
    discrete: labels.measurementDiscrete,
    continuous: labels.measurementContinuous,
})[value.toLowerCase()] || value;

const projectVariable = (
    node: DdiNode,
    number: number,
    language: string,
    labels: ReturnType<typeof buildCodebookPdfLabels>,
    sourceName = '',
    sourceSemanticType: unknown = '',
): CodebookPdfVariable => {
    const name = attr(node, 'name') || sourceName || attr(node, 'ID', 'id') || `V${number}`;
    const id = attr(node, 'ID', 'id') || name;
    const label = firstValue(node, ['labl'], language) || name;
    const formatNode = firstAtPath(node, ['varFormat']);
    const locationNode = firstAtPath(node, ['location']);
    const semanticType = normalizeSemanticType(sourceSemanticType);
    const missingValues = [
        attr(node, 'missing'),
        ...valuesAtPath(node, ['invalrng'], language),
        ...childNodes(node, 'catgry')
            .filter(categoryMissing)
            .map((category) => firstValue(category, ['catValu'], language)),
    ].filter(Boolean);
    const categories: CodebookPdfCategory[] = childNodes(node, 'catgry').map((category) => ({
        value: firstValue(category, ['catValu'], language),
        label: firstValue(category, ['labl'], language),
        missing: categoryMissing(category),
        frequency: categoryStatistic(category, 'freq', language),
        proportion: '',
        percent: categoryStatistic(category, 'percent', language),
        validPercent: '',
        cumulativeValidPercent: '',
        percentValue: 0,
    })).filter((category) => category.value || category.label);
    let frequencySummary = deriveFrequencyStatistics(node, categories, language);

    let statistics = projectSummaryStatistics(node, language, labels);
    const storedFrequency = categories.some((category) => category.frequency || category.percent);
    const analysis = semanticType
        ? semanticCapabilities(semanticType)
        : { frequency: storedFrequency, summary: statistics.length > 0 };
    if (semanticType && !analysis.frequency) {
        for (const category of categories) {
            category.frequency = '';
            category.proportion = '';
            category.percent = '';
            category.validPercent = '';
            category.cumulativeValidPercent = '';
            category.percentValue = 0;
        }
        frequencySummary = emptyFrequencySummary();
    }
    if (semanticType && !analysis.summary) statistics = [];

    const summary: CodebookPdfField[] = [];
    addField(
        summary,
        labels.type,
        localizedVariableType(attr(formatNode, 'type', 'category', 'representationType'), labels),
    );
    if (semanticType) {
        addField(summary, labels.semanticType, semanticTypeLabel(semanticType, labels));
        addField(summary, labels.availableAnalyses, joinValues([
            analysis.frequency ? labels.frequencies : '',
            analysis.summary ? labels.summaryStatistics : '',
        ]) || labels.noAnalyses);
    }
    addField(
        summary,
        labels.measurementLevel,
        localizedMeasurementLevel(attr(node, 'nature', 'intrvl'), labels),
    );
    addField(summary, labels.format, attr(formatNode, 'formatname') || localizedText(formatNode, language));
    addField(summary, labels.width, attr(locationNode, 'width'));
    addField(summary, labels.decimals, attr(node, 'dcml', 'decimals'));
    addField(summary, labels.missingValues, joinValues(missingValues));

    const question = [
        ...valuesAtPath(node, ['qstn', 'preQTxt'], language),
        ...valuesAtPath(node, ['qstn', 'qstnLit'], language),
        ...valuesAtPath(node, ['qstn', 'postQTxt'], language),
    ];

    return {
        number,
        id,
        name,
        label,
        summary,
        question: Array.from(new Set(question)),
        universe: valuesAtPath(node, ['universe'], language),
        concepts: valuesAtPath(node, ['concept'], language),
        derivation: valuesAtPath(node, ['derivation'], language),
        notes: valuesAtPath(node, ['notes'], language),
        categories,
        frequencySummary,
        statistics,
        semanticType,
        analysis,
    };
};

const projectVariables = (
    root: DdiNode,
    sources: CodebookPdfVariableSource[],
    language: string,
    labels: ReturnType<typeof buildCodebookPdfLabels>,
    semanticTypeValues: Record<string, unknown>,
): CodebookPdfVariable[] => {
    const projected: CodebookPdfVariable[] = [];
    const seen = new Set<string>();

    const normalizedSemanticTypes = new Map(
        Object.entries(semanticTypeValues).map(([name, value]) => [name.toLowerCase(), value]),
    );

    const append = (node: DdiNode, sourceName = '') => {
        const key = (attr(node, 'name') || sourceName || attr(node, 'ID', 'id')).toLowerCase();
        if (key && seen.has(key)) return;
        if (key) seen.add(key);
        projected.push(projectVariable(
            node,
            projected.length + 1,
            language,
            labels,
            sourceName,
            normalizedSemanticTypes.get(key),
        ));
    };

    for (const source of sources) {
        const parsed = parseXmlToTree(String(source.xml || '')) as DdiNode | null;
        if (parsed && localName(parsed.name) === 'var') append(parsed, String(source.name || ''));
    }

    for (const dataDscr of childNodes(root, 'dataDscr')) {
        for (const variable of childNodes(dataDscr, 'var')) append(variable);
    }
    return projected;
};

export const projectCodebookPdfModel = (
    book: unknown,
    options: ProjectCodebookPdfOptions,
): CodebookPdfModel => {
    const root = rootNode(book);
    if (!root) throw new Error('Invalid or missing DDI Codebook root.');
    const codebookLanguage = String(options.codebookLanguage || attr(root, 'xml:lang', 'lang') || 'en').trim();
    const pdfLanguage = String(options.pdfLanguage || 'en').trim();
    const labels = buildCodebookPdfLabels(options.translate);
    const docDscr = childNodes(root, 'docDscr')[0] || null;
    const studyDscr = childNodes(root, 'stdyDscr')[0] || null;
    const studyCitation = firstAtPath(studyDscr, ['citation']);
    const documentCitation = firstAtPath(docDscr, ['citation']);
    const title = firstValue(studyCitation, ['titlStmt', 'titl'], codebookLanguage)
        || firstValue(documentCitation, ['titlStmt', 'titl'], codebookLanguage)
        || labels.codebook;
    const subtitle = firstValue(studyCitation, ['titlStmt', 'subTitl'], codebookLanguage)
        || firstValue(documentCitation, ['titlStmt', 'subTitl'], codebookLanguage);

    const producers = [
        ...valuesAtPath(studyCitation, ['prodStmt', 'producer'], codebookLanguage),
        ...valuesAtPath(documentCitation, ['prodStmt', 'producer'], codebookLanguage),
    ];
    const versions = [
        ...valuesAtPath(studyCitation, ['verStmt', 'version'], codebookLanguage),
        ...valuesAtPath(documentCitation, ['verStmt', 'version'], codebookLanguage),
    ];
    const publicationDates = [
        ...dateValuesAtPath(studyCitation, ['prodStmt', 'prodDate'], codebookLanguage),
        ...dateValuesAtPath(documentCitation, ['prodStmt', 'prodDate'], codebookLanguage),
    ];
    const identifiers = [
        ...valuesAtPath(studyCitation, ['titlStmt', 'IDNo'], codebookLanguage),
        ...valuesAtPath(documentCitation, ['titlStmt', 'IDNo'], codebookLanguage),
    ];
    const distributors = [
        ...valuesAtPath(studyCitation, ['distStmt', 'distrbtr'], codebookLanguage),
        ...valuesAtPath(documentCitation, ['distStmt', 'distrbtr'], codebookLanguage),
    ];

    const coverFields: CodebookPdfField[] = [];
    addField(coverFields, labels.identifier, joinValues(identifiers));
    addField(coverFields, labels.version, joinValues(versions));
    addField(coverFields, labels.publicationDate, joinValues(publicationDates));
    addField(coverFields, labels.producer, joinValues(producers));

    const documentInformation: CodebookPdfField[] = [];
    addField(documentInformation, labels.title, firstValue(documentCitation, ['titlStmt', 'titl'], codebookLanguage));
    addField(documentInformation, labels.subtitle, firstValue(documentCitation, ['titlStmt', 'subTitl'], codebookLanguage));
    addField(documentInformation, labels.identifier, joinValues(valuesAtPath(documentCitation, ['titlStmt', 'IDNo'], codebookLanguage)));
    addField(documentInformation, labels.producer, joinValues(valuesAtPath(documentCitation, ['prodStmt', 'producer'], codebookLanguage)));
    addField(documentInformation, labels.distributor, joinValues(distributors));
    addField(documentInformation, labels.version, joinValues(versions));
    addField(documentInformation, labels.citation, joinValues(valuesAtPath(documentCitation, ['biblCit'], codebookLanguage)));
    addField(documentInformation, labels.pdfLanguage, pdfLanguage);
    addField(documentInformation, labels.codebookLanguage, codebookLanguage);

    const files = projectFiles(root, codebookLanguage, labels);
    const variables = projectVariables(
        root,
        options.variableSources || [],
        codebookLanguage,
        labels,
        options.variableSemanticTypes || {},
    );
    const summary = firstAtPath(studyDscr, ['stdyInfo', 'sumDscr']);
    const studyAtGlance: CodebookPdfField[] = [];
    addField(studyAtGlance, labels.identifier, joinValues(valuesAtPath(studyCitation, ['titlStmt', 'IDNo'], codebookLanguage)));
    addField(studyAtGlance, labels.country, joinValues(valuesAtPath(summary, ['nation'], codebookLanguage)));
    addField(studyAtGlance, labels.geography, joinValues(valuesAtPath(summary, ['geogCover'], codebookLanguage)));
    addField(studyAtGlance, labels.timePeriod, joinValues(dateValuesAtPath(summary, ['timePrd'], codebookLanguage)));
    addField(studyAtGlance, labels.universe, joinValues(valuesAtPath(summary, ['universe'], codebookLanguage)));
    addField(studyAtGlance, labels.analysisUnit, joinValues(valuesAtPath(summary, ['anlyUnit'], codebookLanguage)));
    addField(studyAtGlance, labels.kindOfData, joinValues(valuesAtPath(summary, ['dataKind'], codebookLanguage)));
    addField(studyAtGlance, labels.cases, joinValues(files.flatMap((file) => file.fields.filter((field) => field.label === labels.cases).map((field) => field.value))));
    addField(studyAtGlance, labels.variables, String(variables.length || ''));

    const studyDescription: CodebookPdfTextBlock[] = [];
    addBlock(studyDescription, labels.abstract, valuesAtPath(studyDscr, ['stdyInfo', 'abstract'], codebookLanguage));
    addBlock(studyDescription, labels.keywords, valuesAtPath(studyDscr, ['stdyInfo', 'subject', 'keyword'], codebookLanguage));
    addBlock(studyDescription, labels.topics, valuesAtPath(studyDscr, ['stdyInfo', 'subject', 'topcClas'], codebookLanguage));
    addBlock(studyDescription, labels.geography, valuesAtPath(summary, ['geogCover'], codebookLanguage));
    addBlock(studyDescription, labels.timePeriod, dateValuesAtPath(summary, ['timePrd'], codebookLanguage));
    addBlock(studyDescription, labels.universe, valuesAtPath(summary, ['universe'], codebookLanguage));

    const dataColl = firstAtPath(studyDscr, ['method', 'dataColl']);
    const anlyInfo = firstAtPath(studyDscr, ['method', 'anlyInfo']);
    const methodology: CodebookPdfTextBlock[] = [];
    addBlock(methodology, labels.sampling, valuesAtPath(dataColl, ['sampProc'], codebookLanguage));
    addBlock(methodology, labels.collectionMode, valuesAtPath(dataColl, ['collMode'], codebookLanguage));
    addBlock(methodology, labels.instrument, valuesAtPath(dataColl, ['resInstru'], codebookLanguage));
    addBlock(methodology, labels.weighting, valuesAtPath(dataColl, ['weight'], codebookLanguage));
    addBlock(methodology, labels.processing, [
        ...valuesAtPath(dataColl, ['cleanOps'], codebookLanguage),
        ...valuesAtPath(dataColl, ['dataCollector'], codebookLanguage),
    ]);
    addBlock(methodology, labels.responseRate, valuesAtPath(anlyInfo, ['respRate'], codebookLanguage));

    const dataAccess = firstAtPath(studyDscr, ['dataAccs']);
    const access: CodebookPdfTextBlock[] = [];
    for (const key of ['conditions', 'restrctn', 'confDec', 'specPerm', 'citReq', 'deposReq', 'disclaimer', 'contact']) {
        const label = options.translate(`codebook.${key}`);
        addBlock(access, label, valuesAtPath(dataAccess, ['useStmt', key], codebookLanguage));
    }

    const appendices: CodebookPdfTextBlock[] = [];
    for (const other of childNodes(root, 'otherMat')) {
        const label = firstValue(other, ['labl'], codebookLanguage) || labels.appendices;
        const values = [
            ...valuesAtPath(other, ['txt'], codebookLanguage),
            ...valuesAtPath(other, ['notes'], codebookLanguage),
            localizedText(other, codebookLanguage),
        ];
        addBlock(appendices, label, values);
    }

    return {
        schemaVersion: 1,
        pdfLanguage,
        codebookLanguage,
        frequencyTableStyle: options.frequencyTableStyle || 'enriched',
        generatedAt: options.generatedAt || new Date().toISOString(),
        title,
        subtitle,
        labels,
        coverFields,
        documentInformation,
        studyAtGlance,
        studyDescription,
        methodology,
        access,
        files,
        variables,
        appendices,
    };
};
