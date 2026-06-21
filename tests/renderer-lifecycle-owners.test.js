/** Verifies renderer lifecycle scopes dispose resources exactly once. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
    createLifecycleOwnerRegistry,
} = require('../dist/library/renderer/lifecycleOwners');
const {
    mountDocMetaRegion,
} = require('../dist/library/renderer/docMetaView');
const {
    mountStatsView,
} = require('../dist/library/renderer/statsView');
const {
    mountLabelsView,
} = require('../dist/library/renderer/labelsView');
const {
    mountVariableTableView,
} = require('../dist/library/renderer/tree/variableTableView');
const {
    mountMetaLeafView,
} = require('../dist/library/renderer/tree/metaLeafView');
const {
    mountDocTreeView,
} = require('../dist/library/renderer/docTreeView');
const {
    mountMainTreeView,
} = require('../dist/library/renderer/tree/mainTreeView');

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

test('documentation metadata region replacement unmounts the prior Preact root', () => {
    const registry = createLifecycleOwnerRegistry();
    const container = { id: 'docMetaTop' };
    const calls = [];
    const renderView = (view, container) => {
        calls.push({ mounted: view !== null, id: container.id });
    };

    mountDocMetaRegion(registry.begin('doc-meta-render'), container, 'first', renderView);
    mountDocMetaRegion(registry.begin('doc-meta-render'), container, 'second', renderView);

    assert.deepEqual(calls.map((call) => `${call.mounted ? 'mount' : 'unmount'}:${call.id}`), [
        'mount:docMetaTop',
        'unmount:docMetaTop',
        'mount:docMetaTop',
    ]);

    registry.disposeAll();
    assert.deepEqual(calls.slice(-1).map((call) => `${call.mounted ? 'mount' : 'unmount'}:${call.id}`), [
        'unmount:docMetaTop',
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

test('statistics view replacement and disposal unmount the Preact root', () => {
    const registry = createLifecycleOwnerRegistry();
    const container = { id: 'statsArea' };
    const calls = [];
    const renderView = (view, root) => calls.push({ view, id: root.id });
    mountStatsView(registry.begin('stats-render'), container, 'first', renderView);
    mountStatsView(registry.begin('stats-render'), container, 'second', renderView);
    registry.disposeAll();

    assert.deepEqual(calls, [
        { view: 'first', id: 'statsArea' },
        { view: null, id: 'statsArea' },
        { view: 'second', id: 'statsArea' },
        { view: null, id: 'statsArea' },
    ]);
});

test('labels view replacement and disposal unmount the Preact root', () => {
    const registry = createLifecycleOwnerRegistry();
    const container = { id: 'labelsArea' };
    const calls = [];
    const renderView = (view, root) => calls.push({ view, id: root.id });
    mountLabelsView(registry.begin('labels-render'), container, 'first', renderView);
    mountLabelsView(registry.begin('labels-render'), container, 'second', renderView);
    registry.disposeAll();

    assert.deepEqual(calls, [
        { view: 'first', id: 'labelsArea' },
        { view: null, id: 'labelsArea' },
        { view: 'second', id: 'labelsArea' },
        { view: null, id: 'labelsArea' },
    ]);
});

test('variable table view replacement and disposal unmount the Preact root', () => {
    const registry = createLifecycleOwnerRegistry();
    const container = { id: 'variableArea' };
    const calls = [];
    const renderView = (view, root) => calls.push({ view, id: root.id });
    mountVariableTableView(registry.begin('aria-tree:1:variable-table'), container, 'first', renderView);
    mountVariableTableView(registry.begin('aria-tree:1:variable-table'), container, 'second', renderView);
    registry.disposeAll();

    assert.deepEqual(calls, [
        { view: 'first', id: 'variableArea' },
        { view: null, id: 'variableArea' },
        { view: 'second', id: 'variableArea' },
        { view: null, id: 'variableArea' },
    ]);
});

test('metadata leaf view replacement and disposal unmount the Preact root', () => {
    const registry = createLifecycleOwnerRegistry();
    const container = { id: 'metaLeafContent' };
    const calls = [];
    const renderView = (view, root) => calls.push({ view, id: root.id });
    mountMetaLeafView(registry.begin('meta-leaf-content'), container, 'first', renderView);
    mountMetaLeafView(registry.begin('meta-leaf-content'), container, 'second', renderView);
    registry.disposeAll();

    assert.deepEqual(calls, [
        { view: 'first', id: 'metaLeafContent' },
        { view: null, id: 'metaLeafContent' },
        { view: 'second', id: 'metaLeafContent' },
        { view: null, id: 'metaLeafContent' },
    ]);
});

test('documentation tree view replacement and disposal unmount the Preact root', () => {
    const registry = createLifecycleOwnerRegistry();
    const container = { id: 'docTreeArea' };
    const calls = [];
    const renderView = (view, root) => calls.push({ view, id: root.id });
    mountDocTreeView(registry.begin('doc-tree'), container, 'first', renderView);
    mountDocTreeView(registry.begin('doc-tree'), container, 'second', renderView);
    registry.disposeAll();

    assert.deepEqual(calls, [
        { view: 'first', id: 'docTreeArea' },
        { view: null, id: 'docTreeArea' },
        { view: 'second', id: 'docTreeArea' },
        { view: null, id: 'docTreeArea' },
    ]);
});

test('main tree view replacement and disposal unmount the Preact root', () => {
    const registry = createLifecycleOwnerRegistry();
    const container = { id: 'mainTreeViewHost' };
    const calls = [];
    const renderView = (view, root) => calls.push({ view, id: root.id });

    mountMainTreeView(registry.begin('aria-tree:1'), container, 'first', renderView);
    mountMainTreeView(registry.begin('aria-tree:1'), container, 'second', renderView);
    registry.disposeAll();

    assert.deepEqual(calls, [
        { view: 'first', id: 'mainTreeViewHost' },
        { view: null, id: 'mainTreeViewHost' },
        { view: 'second', id: 'mainTreeViewHost' },
        { view: null, id: 'mainTreeViewHost' },
    ]);
});

test('rerendered renderer components register long-lived resources with lifecycle owners', () => {
    const root = path.resolve(__dirname, '..');
    const mainApp = fs.readFileSync(path.join(root, 'src/renderer/main/mainApp.ts'), 'utf8');
    const tree = fs.readFileSync(path.join(root, 'src/library/renderer/tree/init.ts'), 'utf8');
    const labels = fs.readFileSync(path.join(root, 'src/library/renderer/labels.ts'), 'utf8');
    const labelsView = fs.readFileSync(path.join(root, 'src/library/renderer/labelsView.tsx'), 'utf8');
    const variableTableView = fs.readFileSync(path.join(root, 'src/library/renderer/tree/variableTableView.tsx'), 'utf8');
    const metaLeafView = fs.readFileSync(path.join(root, 'src/library/renderer/tree/metaLeafView.tsx'), 'utf8');
    const stats = fs.readFileSync(path.join(root, 'src/library/renderer/stats.ts'), 'utf8');
    const ariaTree = fs.readFileSync(path.join(root, 'src/library/renderer/tree/ariaTree.ts'), 'utf8');
    const datasetVariablesController = fs.readFileSync(path.join(root, 'src/library/renderer/tree/datasetVariablesController.ts'), 'utf8');
    const docMeta = fs.readFileSync(path.join(root, 'src/library/renderer/docMeta.ts'), 'utf8');
    const docTree = fs.readFileSync(path.join(root, 'src/library/renderer/docTree.ts'), 'utf8');
    const docTreeView = fs.readFileSync(path.join(root, 'src/library/renderer/docTreeView.tsx'), 'utf8');
    const mainTreeView = fs.readFileSync(path.join(root, 'src/library/renderer/tree/mainTreeView.tsx'), 'utf8');
    const aboutApp = fs.readFileSync(path.join(root, 'src/renderer/about/aboutApp.ts'), 'utf8');
    const pickerView = fs.readFileSync(path.join(root, 'src/renderer/picker/pickerView.ts'), 'utf8');
    const pickerData = fs.readFileSync(path.join(root, 'src/renderer/picker/pickerData.ts'), 'utf8');

    assert.match(mainApp, /mainWindowOwners\.begin\('main-window-app'\)/);
    assert.doesNotMatch(mainApp, /^\s*onMain\(/m);
    assert.match(tree, /treeInitOwners\.begin\('tree-init'\)/);
    assert.doesNotMatch(tree, /^\s*(?:coms\.on|onMain)\(/m);
    assert.match(labels, /labelsRenderOwners\.begin\('labels-render'\)/);
    assert.match(labels, /if \(owner\.signal\.aborted\) return;/);
    assert.match(labelsView, /return \(\) => sortable\.destroy\(\)/);
    assert.match(stats, /owner\.onDispose\(coms\.on\('loadVariableDetailsStatsOnly'/);
    assert.match(ariaTree, /beginOwner: \(key\) => ariaTreeOwners\.begin\(key\)/);
    assert.match(datasetVariablesController, /beginOwner\(`\$\{ownerKey\}:variable-table`\)/);
    assert.match(variableTableView, /return \(\) => sortable\.destroy\(\)/);
    assert.match(variableTableView, /resizeCleanupRef\.current\?\.\(\)/);
    assert.match(datasetVariablesController, /getRendererVariablePrefetchPromise\(\) === runner/);
    assert.match(docMeta, /docMetaOwners\.begin\('doc-meta-render'\)/);
    assert.match(docMeta, /owner\.onDispose\(\(\) => \{ if \(uiTimer\) clearTimeout\(uiTimer\); \}\)/);
    assert.match(docTree, /docTreeOwners\.begin\('doc-tree'\)/);
    assert.match(docTreeView, /owner\.onDispose\(\(\) => renderView\(null, container\)\)/);
    assert.match(mainTreeView, /owner\.onDispose\(\(\) => renderView\(null, container\)\)/);
    assert.match(metaLeafView, /owner\.onDispose\(\(\) => renderView\(null, container\)\)/);
    assert.match(aboutApp, /owner\.onDispose\(onMain\(IpcEvent\.i18nLanguageChanged/);
    assert.match(pickerView, /owner\.onDispose\(pickerBridge\.onPickerOptions/);
    assert.match(pickerData, /if \(!isActive\(\)\) return;/);
    assert.match(tree, /if \(!addBtn\.dataset\.wired\) \{/);
    assert.match(tree, /addBtn\.dataset\.wired = 'true';/);
    assert.match(tree, /topToolbar\.querySelector\('\.font-zoom'\)/);
    assert.match(tree, /if \(addSiblingBtn && !addSiblingBtn\.dataset\.wired\) \{/);
    assert.match(tree, /addSiblingBtn\.dataset\.wired = 'true';/);
    assert.match(tree, /window\.addEventListener\('dragover',[\s\S]*?\{ signal: owner\.signal \}\);/);
    assert.match(tree, /window\.addEventListener\('drop',[\s\S]*?\{ signal: owner\.signal \}\);/);
});
