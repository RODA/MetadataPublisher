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
    i18n.init('en');
    const variableNodes = Array.from({ length: 12 }, (_unused, index) => {
        const number = index + 1;
        const categorical = index % 3 !== 2;
        const children = [
            { name: 'labl', value: categorical ? `Attitude item ${number}` : `Respondent measure ${number}` },
            {
                name: 'qstn',
                children: [{
                    name: 'qstnLit',
                    value: `Please indicate your answer for demonstration question ${number}.`,
                }],
            },
            { name: 'universe', value: 'All eligible respondents in the study population.' },
            {
                name: 'varFormat',
                attributes: categorical
                    ? { type: 'numeric', formatname: 'F1.0' }
                    : { type: 'numeric', formatname: 'F8.2' },
            },
            { name: 'notes', value: 'This variable is included to exercise multi-page codebook layout.' },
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
                            ? 'No answer'
                            : `Response category ${categoryIndex + 1}`,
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
                            { name: 'titl', value: 'MetadataPublisher demonstration codebook' },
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
                            { name: 'titl', value: 'Social values demonstration study' },
                            { name: 'subTitl', value: 'A representative PDF layout fixture' },
                            { name: 'IDNo', value: 'RODA-DEMO-2026' },
                        ],
                    }, {
                        name: 'prodStmt',
                        children: [
                            { name: 'producer', value: 'Romanian Social Data Archive' },
                            { name: 'prodDate', attributes: { date: '2026-08-15' } },
                        ],
                    }],
                }, {
                    name: 'stdyInfo',
                    children: [{
                        name: 'abstract',
                        children: [{ name: 'p', value: 'This synthetic study exercises the complete semantic structure of the generated codebook, including long text, file information, variable indexes, and category tables.' }],
                    }, {
                        name: 'subject',
                        children: [
                            { name: 'keyword', value: 'social values' },
                            { name: 'keyword', value: 'public opinion' },
                            { name: 'topcClas', value: 'Society and culture' },
                        ],
                    }, {
                        name: 'sumDscr',
                        children: [
                            { name: 'nation', value: 'Romania' },
                            { name: 'geogCover', value: 'National territory' },
                            { name: 'timePrd', attributes: { date: '2026-01-01', event: 'start' } },
                            { name: 'timePrd', attributes: { date: '2026-03-31', event: 'end' } },
                            { name: 'universe', value: 'Resident population aged 18 years and older' },
                            { name: 'anlyUnit', value: 'Individual' },
                            { name: 'dataKind', value: 'Survey data' },
                        ],
                    }],
                }, {
                    name: 'method',
                    children: [{
                        name: 'dataColl',
                        children: [
                            { name: 'sampProc', value: 'Stratified multistage probability sample.' },
                            { name: 'collMode', value: 'Face-to-face interview.' },
                            { name: 'resInstru', value: 'Structured questionnaire.' },
                            { name: 'weight', value: 'Post-stratification weight calibrated by age, sex, and region.' },
                            { name: 'cleanOps', value: 'Range checks, consistency checks, and documented recoding.' },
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
                            { name: 'conditions', value: 'Available for academic research with attribution.' },
                            { name: 'citReq', value: 'Cite the archive catalogue record and study identifier.' },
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
                        { name: 'fileCont', value: 'Main respondent-level analysis file.' },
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
        language: 'en',
        frequencyTableStyle: process.env.MP_PDF_FREQUENCY_STYLE === 'r-like' ? 'r-like' : 'enriched',
        translate: (key) => i18n.tForLocale(key, 'en'),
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
