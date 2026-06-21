/** Verifies labels/category view models, payloads, and rendering behavior. */

const assert = require('node:assert/strict');
const test = require('node:test');

const {
    buildLabelsPayload,
} = require('../dist/library/renderer/labelsView');

test('labels view payload preserves order and defers empty rows', () => {
    const payload = buildLabelsPayload(
        [
            { value: ' 1 ', label: ' One ', isExplicitMissing: false },
            { value: '', label: 'Empty row', isExplicitMissing: true },
            { value: ' 2 ', label: ' Two ', isExplicitMissing: true },
        ],
        true,
        { active: false, min: '', max: '' },
    );

    assert.deepEqual(payload, {
        values: ['1', '2'],
        labels: ['One', 'Two'],
        missing_values: ['2'],
        missing_range: null,
    });
});

test('labels view payload preserves active missing range only when complete and allowed', () => {
    assert.deepEqual(
        buildLabelsPayload(
            [{ value: '99', label: 'Missing', isExplicitMissing: false }],
            true,
            { active: true, min: '90', max: ' 99 ' },
        ),
        {
            values: ['99'],
            labels: ['Missing'],
            missing_values: [],
            missing_range: { min: '90', max: '99' },
        },
    );

    assert.equal(
        buildLabelsPayload(
            [{ value: '99', label: 'Missing', isExplicitMissing: false }],
            false,
            { active: true, min: '90', max: '99' },
        ).missing_range,
        null,
    );

    assert.equal(
        buildLabelsPayload(
            [{ value: '99', label: 'Missing', isExplicitMissing: false }],
            true,
            { active: true, min: '90', max: '' },
        ).missing_range,
        null,
    );
});
