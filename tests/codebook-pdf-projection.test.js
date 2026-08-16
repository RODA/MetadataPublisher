/** Verifies semantic, selected-language projection for PDF codebooks. */

const assert = require('node:assert/strict');
const test = require('node:test');

const { i18n } = require('../dist/i18n');
const { parseXmlToTree } = require('../dist/modules/metadata/mutations/codebookXmlTree');
const { compileCodebookPdf } = require('../dist/modules/metadata/pdf/codebookPdfExport');
const { projectCodebookPdfModel } = require('../dist/modules/metadata/pdf/codebookPdfProjection');
const { resolveCodebookPdfResources } = require('../dist/modules/metadata/pdf/codebookPdfResources');

const codebookXml = `
<codeBook>
  <docDscr>
    <citation>
      <titlStmt>
        <titl xml:lang="ro">Documentație studiu</titl>
        <titl xml:lang="en">Study documentation</titl>
        <IDNo>DOC-2026</IDNo>
      </titlStmt>
      <prodStmt><producer>RODA</producer></prodStmt>
      <verStmt><version>1.2</version></verStmt>
    </citation>
  </docDscr>
  <stdyDscr>
    <citation>
      <titlStmt>
        <titl xml:lang="ro">Studiul valorilor sociale</titl>
        <titl xml:lang="en">Social values study</titl>
        <subTitl xml:lang="ro">Valul 2026</subTitl>
        <subTitl xml:lang="en">2026 wave</subTitl>
        <IDNo>RODA-42</IDNo>
      </titlStmt>
      <prodStmt>
        <producer>Universitatea din București</producer>
        <prodDate date="2026-06-01"/>
      </prodStmt>
    </citation>
    <stdyInfo>
      <abstract>
        <p xml:lang="ro">Un studiu demonstrativ.</p>
        <p xml:lang="en">A demonstration study.</p>
      </abstract>
      <subject>
        <keyword xml:lang="ro">valori sociale</keyword>
        <keyword xml:lang="en">social values</keyword>
      </subject>
      <sumDscr>
        <nation xml:lang="ro">România</nation>
        <nation xml:lang="en">Romania</nation>
        <timePrd event="start" date="2026-01-01"/>
        <timePrd event="end" date="2026-03-31"/>
        <universe xml:lang="ro">Populația adultă</universe>
        <universe xml:lang="en">Adult population</universe>
        <anlyUnit xml:lang="ro">Persoană</anlyUnit>
        <anlyUnit xml:lang="en">Person</anlyUnit>
      </sumDscr>
    </stdyInfo>
    <method>
      <dataColl>
        <sampProc xml:lang="ro">Eșantion probabilist.</sampProc>
        <sampProc xml:lang="en">Probability sample.</sampProc>
        <collMode xml:lang="en">Face-to-face interview</collMode>
      </dataColl>
      <anlyInfo><respRate>72%</respRate></anlyInfo>
    </method>
    <dataAccs>
      <useStmt>
        <conditions xml:lang="ro">Utilizare academică.</conditions>
        <conditions xml:lang="en">Academic use.</conditions>
      </useStmt>
    </dataAccs>
  </stdyDscr>
  <fileDscr ID="F1">
    <fileTxt>
      <fileName>survey.sav</fileName>
      <fileCont xml:lang="ro">Fișier principal.</fileCont>
      <fileCont xml:lang="en">Main file.</fileCont>
      <dimensns><caseQnty>1200</caseQnty><varQnty>1</varQnty></dimensns>
    </fileTxt>
  </fileDscr>
  <dataDscr/>
</codeBook>`;

const variableXml = `
<var ID="V1" name="age" nature="ratio" dcml="0">
  <location width="3"/>
  <labl xml:lang="ro">Vârsta respondentului</labl>
  <labl xml:lang="en">Respondent age</labl>
  <qstn>
    <qstnLit xml:lang="ro">Câți ani aveți?</qstnLit>
    <qstnLit xml:lang="en">How old are you?</qstnLit>
  </qstn>
  <universe xml:lang="ro">Toți respondenții</universe>
  <universe xml:lang="en">All respondents</universe>
  <TotlResp>1200</TotlResp>
  <sumStat type="vald">1176</sumStat>
  <sumStat type="invd">24</sumStat>
  <sumStat type="min">18</sumStat>
  <sumStat type="max">91</sumStat>
  <sumStat type="mean">46.275</sumStat>
  <sumStat type="stdev">17.84</sumStat>
  <sumStat type="mean" wgtd="wgtd">46.9</sumStat>
  <catgry><catValu>18</catValu><labl xml:lang="ro">18 ani</labl><labl xml:lang="en">18 years</labl><catStat type="freq">1176</catStat></catgry>
  <catgry missing="Y"><catValu>999</catValu><labl xml:lang="ro">Fără răspuns</labl><labl xml:lang="en">No answer</labl><catStat type="freq">24</catStat><catStat type="percent">2</catStat></catgry>
  <varFormat type="numeric" formatname="F3.0"/>
</var>`;

test('projects the selected document language without mixing translated siblings', () => {
    const tree = parseXmlToTree(codebookXml);
    const model = projectCodebookPdfModel(tree, {
        codebookLanguage: 'ro',
        pdfLanguage: 'en',
        translate: (key) => key,
        generatedAt: '2026-08-15T12:00:00.000Z',
        variableSources: [{ name: 'age', xml: variableXml }],
        variableSemanticTypes: { age: 'numcat' },
    });

    assert.equal(model.schemaVersion, 1);
    assert.equal(model.codebookLanguage, 'ro');
    assert.equal(model.pdfLanguage, 'en');
    assert.equal(model.frequencyTableStyle, 'enriched');
    assert.equal(model.labels.decimals, 'pdf.decimals');
    assert.equal(model.title, 'Studiul valorilor sociale');
    assert.equal(model.subtitle, 'Valul 2026');
    assert.equal(model.studyDescription[0].values[0], 'Un studiu demonstrativ.');
    assert.equal(model.methodology.some((section) => section.values.includes('Face-to-face interview')), false);
    assert.equal(model.access[0].values[0], 'Utilizare academică.');
    assert.equal(model.files[0].title, 'survey.sav');
    assert.equal(model.variables.length, 1);
    assert.equal(model.variables[0].label, 'Vârsta respondentului');
    assert.equal(model.variables[0].semanticType, 'numcat');
    assert.deepEqual(model.variables[0].analysis, { frequency: true, summary: true });
    assert.equal(model.variables[0].summary.find((field) => field.label === 'pdf.semanticType').value, 'pdf.semanticType.numcat');
    assert.equal(model.variables[0].summary.find((field) => field.label === 'pdf.availableAnalyses').value, 'pdf.frequencies; pdf.summaryStatistics');
    assert.deepEqual(model.variables[0].question, ['Câți ani aveți?']);
    assert.equal(model.variables[0].categories[1].missing, true);
    assert.equal(model.variables[0].categories[0].frequency, '1176');
    assert.equal(model.variables[0].categories[0].proportion, '0.980');
    assert.equal(model.variables[0].categories[0].percent, '98.0');
    assert.equal(model.variables[0].categories[0].validPercent, '100.0');
    assert.equal(model.variables[0].categories[0].cumulativeValidPercent, '100.0');
    assert.equal(model.variables[0].categories[0].percentValue, 98);
    assert.equal(model.variables[0].categories[1].proportion, '0.020');
    assert.equal(model.variables[0].categories[1].percent, '2.0');
    assert.equal(model.variables[0].categories[1].validPercent, '');
    assert.deepEqual(model.variables[0].frequencySummary, {
        complete: true,
        totalFrequency: '1200',
        totalProportion: '1.000',
        totalPercent: '100.0',
    });
    assert.deepEqual(model.variables[0].statistics.map((statistic) => statistic.type), [
        'total-responses', 'vald', 'invd', 'min', 'max', 'mean', 'stdev', 'mean',
    ]);
    assert.equal(model.variables[0].statistics.at(-1).weighted, true);
    assert.equal(model.variables[0].statistics.at(-1).label, 'pdf.mean (pdf.weighted)');
    assert.equal(JSON.stringify(model).includes('Social values study'), false);
    assert.equal(JSON.stringify(model).includes('Respondent age'), false);
});

test('derives detailed frequencies only when category rows reconcile with an explicit DDI total', () => {
    const project = (xml) => projectCodebookPdfModel(parseXmlToTree(codebookXml), {
        codebookLanguage: 'en',
        pdfLanguage: 'en',
        translate: (key) => key,
        variableSources: [{ name: 'age', xml }],
        variableSemanticTypes: { age: 'numcat' },
    }).variables[0];

    const incomplete = project(variableXml.replace(
        '<catStat type="freq">1176</catStat>',
        '<catStat type="freq">1175</catStat>',
    ));
    assert.equal(incomplete.frequencySummary.complete, false);
    assert.equal(incomplete.categories[0].proportion, '');
    assert.equal(incomplete.categories[0].percent, '');
    assert.equal(incomplete.categories[0].validPercent, '');
    assert.equal(incomplete.categories[0].percentValue, 0);
    assert.equal(incomplete.categories[1].percent, '2');

    const sumStatisticsOnly = project(variableXml.replace('  <TotlResp>1200</TotlResp>\n', ''));
    assert.equal(sumStatisticsOnly.frequencySummary.complete, true);
    assert.equal(sumStatisticsOnly.frequencySummary.totalFrequency, '1200');

    const contradictoryTotals = project(variableXml.replace('<TotlResp>1200</TotlResp>', '<TotlResp>1201</TotlResp>'));
    assert.equal(contradictoryTotals.frequencySummary.complete, false);

    const weightedCategories = project(variableXml.replaceAll(
        '<catStat type="freq">',
        '<catStat type="freq" wgtd="wgtd">',
    ));
    assert.equal(weightedCategories.frequencySummary.complete, false);
    assert.equal(weightedCategories.categories[0].frequency, '');
});

test('semantic type, rather than incidental DDI statistics, selects the analysis sections', () => {
    const project = (semanticType) => projectCodebookPdfModel(parseXmlToTree(codebookXml), {
        codebookLanguage: 'en',
        pdfLanguage: 'en',
        translate: (key) => key,
        variableSources: [{ name: 'age', xml: variableXml }],
        variableSemanticTypes: { age: semanticType },
    }).variables[0];

    const categorical = project('cat');
    assert.deepEqual(categorical.analysis, { frequency: true, summary: false });
    assert.equal(categorical.categories[0].frequency, '1176');
    assert.deepEqual(categorical.statistics, []);

    const numeric = project('num');
    assert.deepEqual(numeric.analysis, { frequency: false, summary: true });
    assert.equal(numeric.categories[0].label, '18 years');
    assert.equal(numeric.categories[0].frequency, '');
    assert.equal(numeric.categories[0].percent, '');
    assert.equal(numeric.statistics.some((statistic) => statistic.type === 'mean'), true);

    assert.deepEqual(project('numcat').analysis, { frequency: true, summary: true });
    assert.deepEqual(project('catnum').analysis, { frequency: true, summary: true });
    assert.deepEqual(project('catchar').analysis, { frequency: true, summary: false });
    assert.deepEqual(project('char').analysis, { frequency: false, summary: false });
});

test('translates PDF furniture independently from the DDI Codebook language and UI locale', () => {
    i18n.init('en');
    assert.equal(i18n.tForLocale('pdf.contents', 'ro-RO'), 'Cuprins');
    assert.equal(i18n.tForLocale('pdf.decimals', 'en'), 'Decimals');
    assert.equal(i18n.t('pdf.contents'), 'Contents');
    assert.equal(i18n.getLocale(), 'en');

    const model = projectCodebookPdfModel(parseXmlToTree(codebookXml), {
        codebookLanguage: 'en',
        pdfLanguage: 'ro',
        translate: (key) => i18n.tForLocale(key, 'ro'),
        variableSources: [{ name: 'age', xml: variableXml }],
    });
    assert.equal(model.title, 'Social values study');
    assert.equal(model.variables[0].label, 'Respondent age');
    assert.equal(model.labels.contents, 'Cuprins');
    assert.equal(model.labels.summaryStatistics, 'Statistici descriptive');
    assert.equal(
        model.variables[0].summary.find((field) => field.label === 'Măsurare').value,
        'raport',
    );
    assert.equal(model.documentInformation.some((field) => (
        field.label === 'Limba document' && field.value === 'ro'
    )), true);
    assert.equal(model.documentInformation.some((field) => (
        field.label === 'Limba metadatelor' && field.value === 'en'
    )), true);
    assert.equal(model.labels.cases, 'Număr de înregistrări');
    assert.equal(model.labels.variables, 'Număr de variabile');
});

test('bundled Typst template renders the projected codebook model', () => {
    const model = projectCodebookPdfModel(parseXmlToTree(codebookXml), {
        codebookLanguage: 'ro',
        pdfLanguage: 'ro',
        translate: (key) => i18n.tForLocale(key, 'ro'),
        generatedAt: '2026-08-15T12:00:00.000Z',
        variableSources: [{ name: 'age', xml: variableXml }],
    });
    const resources = resolveCodebookPdfResources();
    const pdf = compileCodebookPdf(model, {
        ...resources,
        creationTimestamp: 0,
    });

    assert.equal(Buffer.from(pdf.subarray(0, 8)).toString('ascii'), '%PDF-1.7');
    assert.ok(pdf.byteLength > 10_000);
});

test('bundled Typst template renders the optional R-like frequency table', () => {
    const model = projectCodebookPdfModel(parseXmlToTree(codebookXml), {
        codebookLanguage: 'en',
        pdfLanguage: 'en',
        frequencyTableStyle: 'r-like',
        translate: (key) => i18n.tForLocale(key, 'en'),
        generatedAt: '2026-08-15T12:00:00.000Z',
        variableSources: [{ name: 'age', xml: variableXml }],
    });
    assert.equal(model.frequencyTableStyle, 'r-like');
    const pdf = compileCodebookPdf(model, {
        ...resolveCodebookPdfResources(),
        creationTimestamp: 0,
    });

    assert.equal(Buffer.from(pdf.subarray(0, 8)).toString('ascii'), '%PDF-1.7');
    assert.ok(pdf.byteLength > 10_000);
});
