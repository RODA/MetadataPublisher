/** Verifies parent-specific DDI element occurrence resolution. */

const assert = require('node:assert/strict');
const test = require('node:test');

const elements = require('../src/library/renderer/tree/json/elements.json');
const {
    getChildMaximumOccurrences,
    isElementRepeatable,
} = require('../dist/library/renderer/elementOccurrence');
const { installAppClientTransport } = require('../dist/transport/appClient');

installAppClientTransport({
    invokeMain: async () => undefined,
    invokeTypedMain: async () => ({ ok: true }),
    sendMain: () => {},
    onMain: () => () => {},
});

const {
    addSiblingInDocTree,
    insertIntoDocTree,
    setDocRepeatableElements,
} = require('../dist/library/renderer/docTree');

test('repeatability follows the selected parent content model', () => {
    assert.equal(getChildMaximumOccurrences(elements, 'titlStmt', 'titl'), 1);
    assert.equal(isElementRepeatable(elements, 'titl', 'titlStmt'), false);
    assert.equal(isElementRepeatable(elements, 'titl', 'table'), true);
    assert.equal(isElementRepeatable(elements, 'parTitl', 'titlStmt'), true);

    assert.equal(isElementRepeatable(elements, 'citation', 'docDscr'), false);
    assert.equal(isElementRepeatable(elements, 'citation', 'stdyDscr'), true);
    assert.equal(isElementRepeatable(elements, 'citation', 'relPubl'), true);

    assert.equal(isElementRepeatable(elements, 'varQnty', 'recDimnsn'), false);
    assert.equal(isElementRepeatable(elements, 'varQnty', 'dimensns'), true);
});

test('all audited legacy disagreements use their parent-specific result', () => {
    const cases = [
        ['fileCommand', 'drvdesc', false],
        ['othRefs', 'citation', true],
        ['recDimnsn', 'varQnty', false],
        ['recDimnsn', 'caseQnty', false],
        ['recDimnsn', 'logRecL', false],
        ['relMat', 'citation', true],
        ['relPubl', 'citation', true],
        ['relStdy', 'citation', true],
        ['sources', 'sources', true],
        ['stdyDscr', 'citation', true],
        ['titlStmt', 'titl', false],
    ];

    for (const [parentName, childName, expected] of cases) {
        assert.equal(
            isElementRepeatable(elements, childName, parentName),
            expected,
            `${parentName}/${childName}`,
        );
    }
});

test('nested repeated particles make their contained element repeatable', () => {
    const nested = {
        parent: {
            contentModel: {
                kind: 'sequence',
                min: 1,
                max: 1,
                particles: [{
                    kind: 'choice',
                    min: 0,
                    max: null,
                    particles: [{ kind: 'element', min: 1, max: 1, name: 'child' }],
                }],
            },
        },
        child: { repeatable: false },
    };

    assert.equal(getChildMaximumOccurrences(nested, 'parent', 'child'), null);
    assert.equal(isElementRepeatable(nested, 'child', 'parent'), true);
});

test('legacy repeatability remains a fallback without parent context', () => {
    assert.equal(isElementRepeatable(elements, 'titl'), true);
    assert.equal(isElementRepeatable(elements, 'citation'), false);
});

test('documentation tree mutations reject duplicate non-repeatable children', () => {
    setDocRepeatableElements(elements);

    const titleStatement = { name: 'titlStmt', children: [{ name: 'titl' }] };
    insertIntoDocTree(titleStatement, 'titlStmt', 'titl');
    addSiblingInDocTree(titleStatement, [0], 'titl');
    assert.equal(titleStatement.children.length, 1);

    const table = { name: 'table', children: [{ name: 'titl' }] };
    insertIntoDocTree(table, 'table', 'titl');
    addSiblingInDocTree(table, [0], 'titl');
    assert.equal(table.children.length, 3);
});
