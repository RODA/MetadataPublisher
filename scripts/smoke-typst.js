/** Confirms Electron can render and atomically write the bundled codebook template. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');

const run = async () => {
    const { compileCodebookPdf, writePdfBytesAtomic } = require('../dist/modules/metadata/pdf/codebookPdfExport');
    const { projectCodebookPdfModel } = require('../dist/modules/metadata/pdf/codebookPdfProjection');
    const { resolveCodebookPdfResources } = require('../dist/modules/metadata/pdf/codebookPdfResources');
    const { i18n } = require('../dist/i18n');
    const pdfLanguage = String(process.env.MP_PDF_LANGUAGE || 'en').trim() || 'en';
    const codebookLanguage = String(process.env.MP_PDF_CODEBOOK_LANGUAGE || 'en').trim() || 'en';
    const romanianContent = codebookLanguage.toLowerCase().split(/[-_]/)[0] === 'ro';
    const content = (english, romanian) => romanianContent ? romanian : english;
    i18n.init(pdfLanguage);
    const variableNodes = Array.from({ length: 12 }, (_unused, index) => {
        const number = index + 1;
        const categorical = index % 3 !== 2;
        const children = [
            {
                name: 'labl',
                value: categorical
                    ? content(`Attitude item ${number}`, `Item de atitudine ${number}`)
                    : content(`Respondent measure ${number}`, `Măsură a respondentului ${number}`),
            },
            {
                name: 'qstn',
                children: [{
                    name: 'qstnLit',
                    value: content(
                        `Please indicate your answer for demonstration question ${number}.`,
                        `Vă rugăm să indicați răspunsul la întrebarea demonstrativă ${number}.`,
                    ),
                }],
            },
            {
                name: 'universe',
                value: content(
                    'All eligible respondents in the study population.',
                    'Toți respondenții eligibili din populația studiului.',
                ),
            },
            {
                name: 'varFormat',
                attributes: categorical
                    ? { type: 'numeric', formatname: 'F1.0' }
                    : { type: 'numeric', formatname: 'F8.2' },
            },
            {
                name: 'notes',
                value: content(
                    'This variable is included to exercise multi-page codebook layout.',
                    'Această variabilă este inclusă pentru verificarea machetei pe mai multe pagini a manualului de coduri.',
                ),
            },
        ];
        children.splice(3, 0,
            { name: 'TotlResp', value: '1200' },
            { name: 'sumStat', attributes: { type: 'vald' }, value: categorical ? '1176' : '1192' },
            { name: 'sumStat', attributes: { type: 'invd' }, value: categorical ? '24' : '8' },
            { name: 'sumStat', attributes: { type: 'min' }, value: categorical ? '1' : '18.25' },
            { name: 'sumStat', attributes: { type: 'max' }, value: categorical ? '6' : '87.5' },
            { name: 'sumStat', attributes: { type: 'mean' }, value: categorical ? '3.42' : '47.318' },
            { name: 'sumStat', attributes: { type: 'stdev' }, value: categorical ? '1.61' : '14.892' },
        );
        if (categorical) {
            const categoryCount = number === 10 ? 50 : 7;
            children.splice(10, 0, ...Array.from({ length: categoryCount }, (_empty, categoryIndex) => ({
                name: 'catgry',
                attributes: categoryIndex === categoryCount - 1 ? { missing: 'Y' } : {},
                children: [
                    { name: 'catValu', value: String(categoryIndex + 1) },
                    {
                        name: 'labl',
                        value: categoryIndex === categoryCount - 1
                            ? content('No answer', 'Fără răspuns')
                            : content(
                                `Response category ${categoryIndex + 1}`,
                                `Categorie de răspuns ${categoryIndex + 1}`,
                            ),
                    },
                    {
                        name: 'catStat',
                        attributes: { type: 'freq' },
                        value: String(categoryIndex === categoryCount - 1 ? 24 : categoryCount === 50 ? 24 : 196),
                    },
                ],
            })));
        }
        return {
            name: 'var',
            attributes: {
                ID: `V${number}`,
                name: `demo_${String(number).padStart(2, '0')}`,
                nature: categorical ? 'ordinal' : 'ratio',
                dcml: categorical ? '0' : '2',
            },
            children,
        };
    });
    const variableSemanticTypes = Object.fromEntries(variableNodes.map((variable, index) => [
        variable.attributes.name,
        index % 3 === 0 ? 'cat' : index % 3 === 1 ? 'numcat' : 'num',
    ]));
    const model = projectCodebookPdfModel({
        name: 'codeBook',
        children: [
            {
                name: 'docDscr',
                children: [{
                    name: 'citation',
                    children: [{
                        name: 'titlStmt',
                        children: [
                            {
                                name: 'titl',
                                value: content(
                                    'MetadataPublisher demonstration codebook',
                                    'Manual de coduri demonstrativ MetadataPublisher',
                                ),
                            },
                            { name: 'IDNo', value: 'MP-PDF-SMOKE' },
                        ],
                    }, {
                        name: 'prodStmt',
                        children: [{ name: 'producer', value: 'RODA' }],
                    }, {
                        name: 'verStmt',
                        children: [{ name: 'version', value: '1.0' }],
                    }],
                }],
            }, {
                name: 'stdyDscr',
                children: [{
                name: 'citation',
                children: [{
                        name: 'titlStmt',
                        children: [
                            {
                                name: 'titl',
                                value: content(
                                    'Social values demonstration study',
                                    'Studiu demonstrativ privind valorile sociale',
                                ),
                            },
                            {
                                name: 'subTitl',
                                value: content(
                                    'A representative PDF layout fixture',
                                    'Exemplu reprezentativ pentru macheta PDF',
                                ),
                            },
                            { name: 'IDNo', value: 'RODA-DEMO-2026' },
                        ],
                    }, {
                        name: 'prodStmt',
                        children: [
                            {
                                name: 'producer',
                                value: content('Romanian Social Data Archive', 'Arhiva Română de Date Sociale'),
                            },
                            { name: 'prodDate', attributes: { date: '2026-08-15' } },
                        ],
                    }],
                }, {
                    name: 'stdyInfo',
                    children: [{
                        name: 'abstract',
                        children: [{
                            name: 'p',
                            value: content(
                                'This synthetic study exercises the complete semantic structure of the generated codebook, including long text, file information, variable indexes, and category tables.',
                                'Acest studiu sintetic verifică structura semantică completă a manualului de coduri generat, inclusiv texte lungi, informații despre fișiere, indexuri de variabile și tabele de categorii.',
                            ),
                        }],
                    }, {
                        name: 'subject',
                        children: [
                            { name: 'keyword', value: content('social values', 'valori sociale') },
                            { name: 'keyword', value: content('public opinion', 'opinie publică') },
                            { name: 'topcClas', value: content('Society and culture', 'Societate și cultură') },
                        ],
                    }, {
                        name: 'sumDscr',
                        children: [
                            { name: 'nation', value: content('Romania', 'România') },
                            { name: 'geogCover', value: content('National territory', 'Teritoriul național') },
                            { name: 'timePrd', attributes: { date: '2026-01-01', event: 'start' } },
                            { name: 'timePrd', attributes: { date: '2026-03-31', event: 'end' } },
                            {
                                name: 'universe',
                                value: content(
                                    'Resident population aged 18 years and older',
                                    'Populația rezidentă în vârstă de cel puțin 18 ani',
                                ),
                            },
                            { name: 'anlyUnit', value: content('Individual', 'Persoană') },
                            { name: 'dataKind', value: content('Survey data', 'Date de anchetă') },
                        ],
                    }],
                }, {
                    name: 'method',
                    children: [{
                        name: 'dataColl',
                        children: [
                            {
                                name: 'sampProc',
                                value: content(
                                    'Stratified multistage probability sample.',
                                    'Eșantion probabilist stratificat, în mai multe trepte.',
                                ),
                            },
                            { name: 'collMode', value: content('Face-to-face interview.', 'Interviu față în față.') },
                            { name: 'resInstru', value: content('Structured questionnaire.', 'Chestionar structurat.') },
                            {
                                name: 'weight',
                                value: content(
                                    'Post-stratification weight calibrated by age, sex, and region.',
                                    'Pondere post-stratificare calibrată după vârstă, sex și regiune.',
                                ),
                            },
                            {
                                name: 'cleanOps',
                                value: content(
                                    'Range checks, consistency checks, and documented recoding.',
                                    'Verificări de interval, verificări de consistență și recodificări documentate.',
                                ),
                            },
                        ],
                    }, {
                        name: 'anlyInfo',
                        children: [{ name: 'respRate', value: '72%' }],
                    }],
                }, {
                    name: 'dataAccs',
                    children: [{
                        name: 'useStmt',
                        children: [
                            {
                                name: 'conditions',
                                value: content(
                                    'Available for academic research with attribution.',
                                    'Disponibil pentru cercetare academică, cu menționarea sursei.',
                                ),
                            },
                            {
                                name: 'citReq',
                                value: content(
                                    'Cite the archive catalogue record and study identifier.',
                                    'Citați înregistrarea din catalogul arhivei și identificatorul studiului.',
                                ),
                            },
                        ],
                    }],
                }],
            }, {
                name: 'fileDscr',
                attributes: { ID: 'F1' },
                children: [{
                    name: 'fileTxt',
                    children: [
                        { name: 'fileName', value: 'social-values-2026.sav' },
                        {
                            name: 'fileCont',
                            value: content(
                                'Main respondent-level analysis file.',
                                'Fișierul principal de analiză la nivelul respondentului.',
                            ),
                        },
                        {
                            name: 'dimensns',
                            children: [
                                { name: 'caseQnty', value: '1200' },
                                { name: 'varQnty', value: String(variableNodes.length) },
                            ],
                        },
                    ],
                }],
            }, {
                name: 'dataDscr',
                children: variableNodes,
            },
        ],
    }, {
        codebookLanguage,
        pdfLanguage,
        frequencyTableStyle: process.env.MP_PDF_FREQUENCY_STYLE === 'r-like' ? 'r-like' : 'enriched',
        translate: (key) => i18n.tForLocale(key, pdfLanguage),
        generatedAt: '2026-01-01T00:00:00.000Z',
        variableSemanticTypes,
    });
    const pdf = compileCodebookPdf(model, {
        ...resolveCodebookPdfResources(),
        creationTimestamp: 0,
    });

    assert.equal(Buffer.from(pdf.subarray(0, 8)).toString('ascii'), '%PDF-1.7');
    assert.ok(pdf.byteLength > 10_000);
    const requestedOutput = String(process.env.MP_TYPST_SMOKE_OUTPUT || '').trim();
    const outputPath = requestedOutput || path.join(os.tmpdir(), `metadata-publisher-typst-${process.pid}.pdf`);
    await writePdfBytesAtomic(outputPath, pdf);
    assert.equal(fs.readFileSync(outputPath).subarray(0, 8).toString('ascii'), '%PDF-1.7');
    console.log(`[smoke-typst] Electron generated ${pdf.byteLength} PDF bytes at ${outputPath}.`);
    if (!requestedOutput) fs.unlinkSync(outputPath);
};

app.whenReady()
    .then(run)
    .then(() => app.quit())
    .catch((error) => {
        console.error('[smoke-typst] Failed:', error);
        app.exit(1);
    });
