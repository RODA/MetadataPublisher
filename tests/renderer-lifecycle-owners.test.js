const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
    createLifecycleOwnerRegistry,
} = require('../dist/library/renderer/lifecycleOwners');
const {
    mountDocMetaView,
    mountDocMetaRegion,
} = require('../dist/library/renderer/docMetaView');

test('renderer lifecycle owners dispose replaced and matching components exactly once', () => {
    const registry = createLifecycleOwnerRegistry();
    const calls = [];
    const first = registry.begin('splitter:doc');
    first.onDispose(() => calls.push('first'));
    assert.equal(first.signal.aborted, false);

    const second = registry.begin('splitter:doc');
    second.onDispose(() => calls.push('second'));
    assert.equal(first.signal.aborted, true);
    assert.deepEqual(calls, ['first']);

    registry.begin('splitter:leaf:a').onDispose(() => calls.push('leaf-a'));
    registry.begin('splitter:leaf:b').onDispose(() => calls.push('leaf-b'));
    registry.disposeMatching((key) => key.startsWith('splitter:leaf:'));
    assert.deepEqual(calls, ['first', 'leaf-a', 'leaf-b']);
    assert.deepEqual(registry.keys(), ['splitter:doc']);

    registry.disposeAll();
    registry.disposeAll();
    assert.equal(second.signal.aborted, true);
    assert.deepEqual(calls, ['first', 'leaf-a', 'leaf-b', 'second']);
});

test('documentation metadata mount replacement unmounts all Preact roots', () => {
    const registry = createLifecycleOwnerRegistry();
    const containers = {
        top: { id: 'docMetaTop' },
        description: { id: 'docMetaDesc' },
        details: { id: 'docMetaBottomRight' },
    };
    const calls = [];
    const renderView = (view, container) => {
        calls.push({ mounted: view !== null, id: container.id });
    };

    mountDocMetaView(registry.begin('doc-meta-render'), containers, {
        top: 'first top',
        description: 'first description',
        details: 'first details',
    }, renderView);
    mountDocMetaView(registry.begin('doc-meta-render'), containers, {
        top: 'second top',
        description: 'second description',
        details: 'second details',
    }, renderView);

    assert.deepEqual(calls.map((call) => `${call.mounted ? 'mount' : 'unmount'}:${call.id}`), [
        'mount:docMetaTop',
        'mount:docMetaDesc',
        'mount:docMetaBottomRight',
        'unmount:docMetaTop',
        'unmount:docMetaDesc',
        'unmount:docMetaBottomRight',
        'mount:docMetaTop',
        'mount:docMetaDesc',
        'mount:docMetaBottomRight',
    ]);

    registry.disposeAll();
    assert.deepEqual(calls.slice(-3).map((call) => `${call.mounted ? 'mount' : 'unmount'}:${call.id}`), [
        'unmount:docMetaTop',
        'unmount:docMetaDesc',
        'unmount:docMetaBottomRight',
    ]);
});

test('documentation metadata regions unmount with their renderer owner', () => {
    const registry = createLifecycleOwnerRegistry();
    const container = { id: 'docMetaDesc' };
    const calls = [];
    mountDocMetaRegion(
        registry.begin('doc-meta-render'),
        container,
        'description',
        (view, root) => calls.push({ view, id: root.id }),
    );
    registry.dispose('doc-meta-render');
    assert.deepEqual(calls, [
        { view: 'description', id: 'docMetaDesc' },
        { view: null, id: 'docMetaDesc' },
    ]);
});

test('rerendered renderer components register long-lived resources with lifecycle owners', () => {
    const root = path.resolve(__dirname, '..');
    const mainApp = fs.readFileSync(path.join(root, 'src/renderer/main/mainApp.ts'), 'utf8');
    const tree = fs.readFileSync(path.join(root, 'src/library/renderer/tree/init.ts'), 'utf8');
    const labels = fs.readFileSync(path.join(root, 'src/library/renderer/labels.ts'), 'utf8');
    const stats = fs.readFileSync(path.join(root, 'src/library/renderer/stats.ts'), 'utf8');
    const ariaTree = fs.readFileSync(path.join(root, 'src/library/renderer/tree/ariaTree.ts'), 'utf8');
    const docMeta = fs.readFileSync(path.join(root, 'src/library/renderer/docMeta.ts'), 'utf8');
    const aboutApp = fs.readFileSync(path.join(root, 'src/renderer/about/aboutApp.ts'), 'utf8');
    const pickerView = fs.readFileSync(path.join(root, 'src/renderer/picker/pickerView.ts'), 'utf8');
    const pickerData = fs.readFileSync(path.join(root, 'src/renderer/picker/pickerData.ts'), 'utf8');

    assert.match(mainApp, /mainWindowOwners\.begin\('main-window-app'\)/);
    assert.doesNotMatch(mainApp, /^\s*onMain\(/m);
    assert.match(tree, /treeInitOwners\.begin\('tree-init'\)/);
    assert.doesNotMatch(tree, /^\s*(?:coms\.on|onMain)\(/m);
    assert.match(labels, /labelsRenderOwners\.begin\('labels-render'\)/);
    assert.match(labels, /owner\.onDispose\(\(\) => sortable\.destroy\(\)\)/);
    assert.match(labels, /if \(owner\.signal\.aborted\) return;/);
    assert.match(stats, /owner\.onDispose\(coms\.on\('loadVariableDetailsStatsOnly'/);
    assert.match(ariaTree, /ariaTreeOwners\.begin\(`\$\{ownerKey\}:variable-table`\)/);
    assert.match(ariaTree, /tableOwner\.onDispose\(\(\) => sortable\.destroy\(\)\)/);
    assert.match(ariaTree, /getRendererVariablePrefetchPromise\(\) === runner/);
    assert.match(docMeta, /docMetaOwners\.begin\('doc-meta-render'\)/);
    assert.match(docMeta, /owner\.onDispose\(\(\) => \{ if \(uiTimer\) clearTimeout\(uiTimer\); \}\)/);
    assert.match(aboutApp, /owner\.onDispose\(onMain\(IpcEvent\.i18nLanguageChanged/);
    assert.match(pickerView, /owner\.onDispose\(pickerBridge\.onPickerOptions/);
    assert.match(pickerData, /if \(!isActive\(\)\) return;/);
});
