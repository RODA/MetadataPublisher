#!/usr/bin/env electron
/** Runs broad renderer lifecycle, isolation, navigation, and editing regression checks. */

const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { registerSmokeRendererIpc } = require('./smoke-renderer-ipc');

const rootDir = path.resolve(__dirname, '..');
const names = Array.from({ length: 25 }, (_, index) => {
    if (index === 19) return 'B8_trstplc';
    if (index === 20) return 'B9_trstplt';
    return `V${String(index + 1).padStart(2, '0')}`;
});

const metadataFor = (name) => ({
    name,
    label: name === 'B8_trstplc' ? 'Incredere in politie' : name === 'B9_trstplt' ? 'Incredere in politicieni' : `Label ${name}`,
    type: 'Numeric',
    width: 2,
    decimals: 0,
    measure: '',
    possible_weight: name === 'V01',
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let variableNamesMode = 'normal';
let variableNamesRaceCall = 0;
let metadataFailureMode = false;
let docCommandFailureMode = false;
const fragmentCompletions = [];
const statsRequests = [];
const docCommands = [];
const docCommandCompletions = [];
const metadataUpdates = [];
const categoryUpdates = [];
const variableOrders = [];

const waitFor = async (win, expression, description, timeoutMs = 8000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const value = await win.webContents.executeJavaScript(expression, true);
        if (value) return value;
        await wait(50);
    }
    const rows = await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.vars-table__row')).map((row) => ({
        name: row.dataset.varName || '',
        metadataState: row.dataset.metadataState || '',
        possibleWeightHydrated: row.dataset.possibleWeightHydrated || ''
    }))`, true).catch(() => []);
    console.error(`[smoke-renderer-hardening] Live variable rows at timeout: ${JSON.stringify(rows)}`);
    throw new Error(`Timed out waiting for ${description}.`);
};

const inspectAccessibilityTree = async (win) => {
    const debug = win.webContents.debugger;
    let attachedHere = false;
    if (!debug.isAttached()) {
        debug.attach('1.3');
        attachedHere = true;
    }
    try {
        await debug.sendCommand('Accessibility.enable');
        const result = await debug.sendCommand('Accessibility.getFullAXTree');
        const nodes = Array.isArray(result?.nodes) ? result.nodes : [];
        const roleOf = (node) => String(node?.role?.value || '').toLowerCase();
        const nameOf = (node) => String(node?.name?.value || '').trim();
        const propertyOf = (node, name) => node?.properties
            ?.find((property) => property.name === name)?.value?.value;
        const requireNode = (description, predicate) => {
            const node = nodes.find(predicate);
            if (!node) throw new Error(`Accessibility tree is missing ${description}.`);
            return node;
        };

        requireNode('a named dataset button', (node) => roleOf(node) === 'button' && /dataset/i.test(nameOf(node)));
        requireNode('the main tree', (node) => roleOf(node) === 'tree');
        requireNode('a selected tree item', (node) => roleOf(node) === 'treeitem' && propertyOf(node, 'selected') === true);
        requireNode('the variable grid', (node) => roleOf(node) === 'grid');
        requireNode('a named column separator', (node) => roleOf(node) === 'separator' && !!nameOf(node));
        requireNode('a named checkbox', (node) => roleOf(node) === 'checkbox' && !!nameOf(node));
        requireNode('a keyboard reorder shortcut', (node) => (
            propertyOf(node, 'keyshortcuts') === 'ArrowUp ArrowDown'
            && !!nameOf(node)
        ));
    } finally {
        if (attachedHere && debug.isAttached()) debug.detach();
    }
};

const main = async () => {
    process.env.NODE_ENV = process.env.NODE_ENV || 'development';
    await app.whenReady();
    app.setAccessibilitySupportEnabled(true);

    registerSmokeRendererIpc(ipcMain, {
        forwardSendTo: true,
        omitRoutes: [
            'get-variable-names',
            'get-variable-meta-batch',
            'get-variable-metadata',
            'set-variable-order',
        ],
    });
    ipcMain.handle('get-variable-names', async () => {
        if (variableNamesMode === 'failure') return ['FAIL_VAR'];
        if (variableNamesMode !== 'race') return [...names];
        variableNamesRaceCall += 1;
        if (variableNamesRaceCall === 1) {
            await wait(350);
            return ['OLD_DATASET_VARIABLE'];
        }
        return ['NEW_DATASET_VARIABLE'];
    });
    ipcMain.handle('get-variable-meta-batch', async (_event, requested) => {
        await wait(25);
        if (metadataFailureMode) throw new Error('synthetic metadata failure');
        return (Array.isArray(requested) ? requested : []).map((name) => metadataFor(String(name)));
    });
    ipcMain.handle('get-variable-metadata', () => names.map(metadataFor));
    ipcMain.handle('set-variable-order', (_event, orderedNames) => {
        variableOrders.push(Array.isArray(orderedNames) ? [...orderedNames] : []);
        return { ok: true };
    });
    ipcMain.handle('prime-variable-fragments-batch', (_event, requested) => ({
        ok: true,
        processed: Array.isArray(requested) ? requested : [],
        remaining: [],
    }));
    ipcMain.handle('update-variable-meta', (_event, variableName, patch) => {
        metadataUpdates.push({ variableName: String(variableName || ''), patch });
        return { ok: false, reason: 'synthetic failure' };
    });
    ipcMain.handle('update-variable-categories', (_event, variableName, payload) => {
        categoryUpdates.push({ variableName: String(variableName || ''), payload });
        return { ok: true };
    });
    ipcMain.handle('get-variable-categories-from-fragment', () => null);
    ipcMain.handle('describe-variable-stats', (_event, variableName, weightVariableName) => {
        statsRequests.push({ variableName: String(variableName || ''), weightVariableName: weightVariableName ?? null });
        return {
            possible_weight: false,
            categories: {
                values: ['1', '2'],
                labels: ['One', 'Two'],
                type: 'numeric',
            },
            unweighted_summary: {
                names: ['Min.', 'Median', 'Mean'],
                values: ['1', '2', '1.5'],
            },
            unweighted_table: {
                output: 'Synthetic R output',
                output_nolabels: 'Synthetic R output without labels',
                values: ['1', '2'],
                names: ['One', 'Two'],
                fre: ['10', '5'],
                rel: ['0.6667', '0.3333'],
                per: ['66.67', '33.33'],
                vld: ['1', '1'],
                cpd: ['66.67', '100'],
            },
        };
    });
    ipcMain.handle('get-variable-xml-fragment', async (_event, variableName) => {
        const name = String(variableName || '');
        await wait(name === 'B8_trstplc' ? 300 : 20);
        fragmentCompletions.push(name);
        return {
            ok: true,
            xml: `<var name="${name}" dcml="0"><labl>Documentation ${name}</labl><varFormat type="numeric">F2.0</varFormat></var>`,
            xmlns: '',
        };
    });
    ipcMain.handle('update-variable-doc-state', () => ({ ok: true }));
    ipcMain.handle('apply-variable-doc-command', async (_event, variableName, payload) => {
        const command = JSON.parse(String(payload || '{}'));
        docCommands.push({ variableName: String(variableName || ''), command });
        if (command.value === 'Delayed stale edit') await wait(200);
        const result = docCommandFailureMode
            ? { ok: false, reason: 'synthetic documentation command failure' }
            : { ok: true };
        docCommandCompletions.push({ variableName: String(variableName || ''), command });
        return result;
    });

    const win = new BrowserWindow({
        width: 1400,
        height: 900,
        show: true,
        webPreferences: {
            preload: path.join(rootDir, 'dist/preload/preloadMain.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });

    await win.loadFile(path.join(rootDir, 'src/pages/main.html'));
    await waitFor(win, 'window.metadataPublisherRendererReady === "main"', 'renderer readiness');
    await wait(500);
    win.webContents.send('xmlcodebook', { name: 'codeBook', children: [], dataset_missing: false });
    await waitFor(win, 'document.querySelector("[data-dataset-navigation-view=\\"preact\\"] .tree__disclosure") !== null', 'Preact dataset tree');
    await waitFor(win, 'document.querySelector("[data-main-tree-view=\\"preact\\"] #tree-root") !== null', 'Preact main tree');
    await win.webContents.executeJavaScript(`(() => {
        const root = document.querySelector('#tree-root');
        root?.focus();
        root?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('[data-meta-leaf-content-view="preact"]') !== null && document.querySelector('[data-meta-leaf-spec-view="preact"]') !== null`,
        'Preact metadata leaf editor'
    );
    console.log('[smoke-renderer-hardening] Preact main tree mount passed.');

    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.tree-indicator .tree__disclosure')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const rows = Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'));
        rows.find((row) => row.textContent && row.textContent.includes('Data editor'))
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(win, 'document.querySelector(".tree-ds-children > .tree__item:first-child")?.classList.contains("is-selected") === true', 'Preact Data Editor selection');
    await win.webContents.executeJavaScript(`(() => {
        const rows = Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'));
        rows.find((row) => row.textContent && row.textContent.includes('Variables'))
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(win, 'document.querySelectorAll(".vars-table__row").length === 25', 'variable rows');
    await waitFor(
        win,
        `document.querySelector('#variableArea [data-variable-table-view="preact"] .vars-table__row[data-var-name="B9_trstplt"]') !== null`,
        'Preact variable table'
    );
    await win.webContents.executeJavaScript(`(() => {
        const handle = document.querySelector('.vars-table__row[data-var-name="V01"] .vars-table__cell--rownum');
        handle?.focus();
        handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        return true;
    })()`, true);
    const variableReorderStarted = Date.now();
    while (!variableOrders.some((order) => order[0] === 'V02' && order[1] === 'V01') && Date.now() - variableReorderStarted < 2000) {
        await wait(20);
    }
    if (!variableOrders.some((order) => order[0] === 'V02' && order[1] === 'V01')) {
        throw new Error(`Keyboard variable reorder did not reach the backend: ${JSON.stringify(variableOrders)}`);
    }

    // Clicking before the initial probe deliberately exercises pause-and-reschedule behavior.
    await win.webContents.executeJavaScript(`(() => {
        const row = document.querySelector('.vars-table__row[data-var-name="B9_trstplt"]');
        row?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const body = document.querySelector('.vars-table__body');
        if (body && row) {
            body.scrollTop = row.offsetTop;
            body.dispatchEvent(new Event('scroll', { bubbles: true }));
        }
        return true;
    })()`, true);

    await waitFor(
        win,
        `(() => {
            const row = document.querySelector('.vars-table__row[data-var-name="B9_trstplt"]');
            const checkbox = row?.querySelector('.vars-table__cell--weight .custom-checkbox');
            return row?.dataset.possibleWeightHydrated === 'true' && checkbox?.getAttribute('aria-disabled') === 'true';
        })()`,
        'B9 weight metadata convergence'
    );
    await waitFor(
        win,
        `document.querySelector('#statsArea [data-stats-view="preact"] .ds-stats-table') !== null`,
        'Preact statistics table'
    );
    await win.webContents.executeJavaScript(`(() => {
        const option = Array.from(document.querySelectorAll('#statsArea .ds-stats-checkbox'))
            .find((candidate) => candidate.querySelector('.ds-stats-checkbox__text')?.textContent === 'Labels');
        option?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('#statsArea .ds-stats-table__label') === null`,
        'Preact statistics option rerender'
    );
    await waitFor(
        win,
        `document.querySelector('#labelsArea [data-labels-table-view="preact"] .ds-labels-data-row') !== null`,
        'Preact labels table'
    );
    await inspectAccessibilityTree(win);
    await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#labelsArea .ds-labels-data-row .ds-labels-table__label input');
        if (!input) return false;
        input.value = 'Uno';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.blur();
        return true;
    })()`, true);
    const labelsCommitStarted = Date.now();
    while (!categoryUpdates.some((update) => update.variableName === 'B9_trstplt' && update.payload?.labels?.[0] === 'Uno')
        && Date.now() - labelsCommitStarted < 3000) {
        await wait(50);
    }
    if (!categoryUpdates.some((update) => update.variableName === 'B9_trstplt' && update.payload?.labels?.[0] === 'Uno')) {
        throw new Error('Timed out waiting for Preact labels edit commit.');
    }
    await win.webContents.executeJavaScript(`(() => {
        const handle = document.querySelector('#labelsArea .ds-labels-data-row .ds-labels-drag');
        handle?.focus();
        handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        return true;
    })()`, true);
    const labelsReorderStarted = Date.now();
    while (!categoryUpdates.some((update) => (
        update.variableName === 'B9_trstplt'
        && update.payload?.labels?.[0] === 'Two'
        && update.payload?.labels?.[1] === 'Uno'
    )) && Date.now() - labelsReorderStarted < 3000) {
        await wait(50);
    }
    if (!categoryUpdates.some((update) => (
        update.variableName === 'B9_trstplt'
        && update.payload?.labels?.[0] === 'Two'
        && update.payload?.labels?.[1] === 'Uno'
    ))) {
        throw new Error(`Keyboard labels reorder did not reach the backend: ${JSON.stringify(categoryUpdates)}`);
    }

    await win.webContents.executeJavaScript(`(() => {
        const row = document.querySelector('.vars-table__row[data-var-name="B9_trstplt"]');
        const input = row?.querySelector('.vars-table__cell[data-column="label"] input');
        if (!input) return false;
        input.value = 'Unsaved synthetic label';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.blur();
        return true;
    })()`, true);

    await waitFor(
        win,
        `document.querySelector('.vars-table__row[data-var-name="B9_trstplt"] .vars-table__cell[data-column="label"] input')?.value === 'Incredere in politicieni'`,
        'failed label edit rollback'
    );

    // A slow documentation response for B8 must not overwrite a later B9 selection.
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.vars-table__row[data-var-name="B8_trstplc"]')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.getElementById('btnBottomDoc')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await wait(30);
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.vars-table__row[data-var-name="B9_trstplt"]')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    const completionStarted = Date.now();
    while (fragmentCompletions.length < 2 && Date.now() - completionStarted < 2000) await wait(20);
    if (fragmentCompletions.join(',') !== 'B9_trstplt,B8_trstplc') {
        throw new Error(`Documentation requests did not complete out of order: ${fragmentCompletions.join(',')}`);
    }
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('#docTreeArea .tree__item[data-doc-path="0"] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `Array.from(document.querySelectorAll('#docMetaTop textarea, #docMetaTop input')).some((el) => el.value === 'Documentation B9_trstplt')`,
        'rapid documentation selection convergence'
    );
    await waitFor(
        win,
        `document.querySelector('#docTreeArea [data-doc-tree-view="preact"] .tree__item[data-doc-path="0"]') !== null`,
        'Preact documentation tree mount'
    );
    await waitFor(
        win,
        `document.querySelector('#docMetaDesc [data-doc-meta-view="preact"]') !== null`,
        'Preact documentation metadata mount'
    );
    await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"] textarea');
        if (!input) return false;
        input.value = 'Updated documentation label';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    })()`, true);
    const contentEditStarted = Date.now();
    while (!docCommands.some(({ variableName, command }) => (
        variableName === 'B9_trstplt' &&
        command.op === 'changeContent' &&
        command.value === 'Updated documentation label'
    )) && Date.now() - contentEditStarted < 2000) await wait(20);
    if (!docCommands.some(({ variableName, command }) => (
        variableName === 'B9_trstplt' &&
        command.op === 'changeContent' &&
        command.value === 'Updated documentation label'
    ))) {
        throw new Error(`Preact content edit did not reach the backend: ${JSON.stringify(docCommands)}`);
    }
    await waitFor(
        win,
        `document.querySelector('#docTreeArea .tree__item[data-doc-path="0"] > .tree__row .tree__label-text')?.textContent?.includes('Updated documentation label') === true`,
        'Preact documentation tree-label synchronization'
    );
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('#docMetaBottomRight [data-doc-meta-content-toggle="preact"]')
            ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"]') === null`,
        'Preact documentation content removal'
    );
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('#docMetaBottomRight [data-doc-meta-content-toggle="preact"]')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"] textarea')?.value === 'Updated documentation label'`,
        'Preact documentation content restoration'
    );
    const varFormatSelection = await win.webContents.executeJavaScript(`(() => {
        const items = Array.from(document.querySelectorAll('#docTreeArea .tree__item[data-doc-path]'));
        const item = items.find((candidate) => (
            candidate.getAttribute('data-doc-path') &&
            /varformat|F2\.0/i.test(candidate.textContent || '')
        ));
        item?.focus();
        item?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return {
            path: item?.getAttribute('data-doc-path') || '',
            items: items.map((candidate) => ({
                path: candidate.getAttribute('data-doc-path') || '',
                text: candidate.textContent || '',
            })),
        };
    })()`, true);
    const varFormatPath = varFormatSelection.path;
    if (!varFormatPath) throw new Error(`Could not locate the varFormat documentation node: ${JSON.stringify(varFormatSelection.items)}`);
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-doc-meta-attribute-view="preact"][data-attr-name="type"]') !== null`,
        'Preact documentation attribute editor'
    );
    await win.webContents.executeJavaScript(`(() => {
        const select = document.querySelector('#docMetaTop [data-doc-meta-attribute-view="preact"][data-attr-name="type"]');
        if (!select) return false;
        select.value = 'character';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    })()`, true);
    const attributeEditStarted = Date.now();
    while (!docCommands.some(({ command }) => (
        command.op === 'changeAttributes' && command.attrs?.type === 'character'
    )) && Date.now() - attributeEditStarted < 2000) await wait(20);
    if (!docCommands.some(({ command }) => (
        command.op === 'changeAttributes' && command.attrs?.type === 'character'
    ))) {
        throw new Error(`Preact attribute edit did not reach the backend: ${JSON.stringify(docCommands)}`);
    }
    docCommandFailureMode = true;
    await win.webContents.executeJavaScript(`(() => {
        const select = document.querySelector('#docMetaTop [data-doc-meta-attribute-view="preact"][data-attr-name="type"]');
        if (!select) return false;
        select.value = 'numeric';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    })()`, true);
    await wait(50);
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('#docTreeArea .tree__item[data-doc-path="0"] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.querySelector('#docTreeArea .tree__item[data-doc-path="${varFormatPath}"] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-doc-meta-attribute-view="preact"][data-attr-name="type"]')?.value === 'character'`,
        'failed Preact documentation attribute rollback'
    );
    docCommandFailureMode = false;
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('#docTreeArea .tree__item[data-doc-path=""] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-doc-meta-attribute-view="preact"][data-attr-name="name"]') !== null`,
        'Preact variable name attribute editor'
    );
    await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#docMetaTop [data-doc-meta-attribute-view="preact"][data-attr-name="name"]');
        if (!input) return false;
        input.value = 'B9_renamed';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    })()`, true);
    const renameStarted = Date.now();
    while (!metadataUpdates.some(({ variableName, patch }) => (
        variableName === 'B9_trstplt' && patch?.name === 'B9_renamed'
    )) && Date.now() - renameStarted < 2000) await wait(20);
    if (!metadataUpdates.some(({ variableName, patch }) => (
        variableName === 'B9_trstplt' && patch?.name === 'B9_renamed'
    ))) {
        throw new Error(`Preact variable rename did not use update-variable-meta: ${JSON.stringify(metadataUpdates)}`);
    }
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('#docTreeArea .tree__item[data-doc-path="0"] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.querySelector('#docTreeArea .tree__item[data-doc-path=""] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-doc-meta-attribute-view="preact"][data-attr-name="name"]')?.value === 'B9_trstplt'`,
        'failed Preact variable rename rollback'
    );
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('#docTreeArea .tree__item[data-doc-path="0"] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"] textarea') !== null`,
        'Preact documentation content editor before locale update'
    );
    const localeFocusEstablished = await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"] textarea');
        input?.focus();
        input?.setSelectionRange(3, 3);
        return document.activeElement === input && input?.selectionStart === 3 && input?.selectionEnd === 3;
    })()`, true);
    if (!localeFocusEstablished) throw new Error('Could not focus the Preact editor before locale update.');
    await win.webContents.executeJavaScript(`(() => {
        const probe = document.createElement('span');
        probe.id = 'i18n-parity-probe';
        probe.hidden = true;
        probe.setAttribute('data-i18n', 'pdf.contents');
        probe.setAttribute('data-i18n-attr', 'title: pdf.contents; aria-label: pdf.contents');
        document.body.appendChild(probe);
    })()`, true);
    win.webContents.send('i18nLanguageChanged', ' RO_ro ');
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-i18n="page.metadata.content"]')?.textContent === 'Conținut' && document.querySelector('[data-dataset-navigation-view="preact"] [data-i18n="page.main.dataset"]')?.textContent === 'Conexiune set de date'`,
        'Preact documentation locale update'
    );
    const translationProbe = await win.webContents.executeJavaScript(`(() => {
        const probe = document.getElementById('i18n-parity-probe');
        return [probe?.textContent, probe?.title, probe?.getAttribute('aria-label')];
    })()`, true);
    if (translationProbe.some((value) => value !== 'Cuprins')) {
        throw new Error(`Regional locale text/attribute translation failed: ${JSON.stringify(translationProbe)}`);
    }
    const literalInterpolation = await win.webContents.executeJavaScript(
        'window.i18n.t("{name}", {name: "$& $$ {other} România", other: "changed"})', true
    );
    if (literalInterpolation !== '$& $$ {other} România') {
        throw new Error(`Sandbox locale bridge altered literal interpolation: ${literalInterpolation}`);
    }
    const localeFocusPreserved = await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"] textarea');
        return document.activeElement === input && input.selectionStart === 3 && input.selectionEnd === 3;
    })()`, true);
    if (!localeFocusPreserved) throw new Error('Documentation locale update replaced the focused Preact editor.');
    await win.webContents.executeJavaScript('document.getElementById("i18n-parity-probe")?.remove()', true);
    win.webContents.send('i18nLanguageChanged', 'en');
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-i18n="page.metadata.content"]')?.textContent === 'Content' && document.querySelector('[data-dataset-navigation-view="preact"] [data-i18n="page.main.dataset"]')?.textContent === 'Dataset connection'`,
        'Preact documentation locale restoration'
    );
    await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"] textarea');
        if (!input) return false;
        input.style.height = '77px';
        input.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        document.querySelector('#docTreeArea .tree__item[data-doc-path="${varFormatPath}"] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.querySelector('#docTreeArea .tree__item[data-doc-path="0"] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"] textarea')?.style.height === '77px'`,
        'Preact documentation textarea height restoration'
    );
    await win.webContents.executeJavaScript(`(() => {
        const input = document.querySelector('#docMetaTop [data-doc-meta-content-view="preact"] textarea');
        if (!input) return false;
        input.value = 'Delayed stale edit';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelector('#docTreeArea .tree__item[data-doc-path="${varFormatPath}"] > .tree__row')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    const staleEditStarted = Date.now();
    while (!docCommandCompletions.some(({ command }) => command.value === 'Delayed stale edit') && Date.now() - staleEditStarted < 2000) {
        await wait(20);
    }
    if (!docCommandCompletions.some(({ command }) => command.value === 'Delayed stale edit')) {
        throw new Error('Delayed Documentation Metadata command did not complete.');
    }
    const staleEditWasIgnored = await win.webContents.executeJavaScript(`(() => ({
        replacementVisible: document.querySelector('#docMetaTop [data-doc-meta-attribute-view="preact"][data-attr-name="type"]') !== null,
        staleTreeLabel: document.querySelector('#docTreeArea .tree__item[data-doc-path="0"] > .tree__row .tree__label-text')?.textContent?.includes('Delayed stale edit') === true,
    }))()`, true);
    if (!staleEditWasIgnored.replacementVisible || staleEditWasIgnored.staleTreeLabel) {
        throw new Error(`Stale Documentation Metadata work affected the replacement view: ${JSON.stringify(staleEditWasIgnored)}`);
    }

    // An older dataset's delayed name request must not overwrite the replacement dataset.
    await win.webContents.executeJavaScript(`(() => {
        const row = document.querySelector('.vars-table__row[data-var-name="V01"]');
        row?.querySelector('.vars-table__cell--weight .custom-checkbox')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    const weightStarted = Date.now();
    while (!statsRequests.some((request) => request.weightVariableName === 'V01') && Date.now() - weightStarted < 2000) await wait(20);
    if (!statsRequests.some((request) => request.weightVariableName === 'V01')) {
        throw new Error('Synthetic weight variable was not selected before dataset replacement.');
    }
    variableNamesMode = 'race';
    variableNamesRaceCall = 0;
    win.webContents.send('xmlcodebook', { name: 'codeBook', children: [], dataset_missing: false });
    await wait(30);
    win.webContents.send('xmlcodebook', { name: 'codeBook', children: [], dataset_missing: false });
    await waitFor(win, 'document.querySelector(".tree-indicator .tree__disclosure") !== null', 'replacement dataset tree');
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.tree-indicator .tree__disclosure')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const rows = Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'));
        rows.find((row) => row.textContent && row.textContent.includes('Variables'))
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('.vars-table__row[data-var-name="NEW_DATASET_VARIABLE"]') !== null`,
        'replacement dataset variables'
    );
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.vars-table__row[data-var-name="NEW_DATASET_VARIABLE"]')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    const newStatsStarted = Date.now();
    while (!statsRequests.some((request) => request.variableName === 'NEW_DATASET_VARIABLE') && Date.now() - newStatsStarted < 2000) await wait(20);
    const replacementRequest = [...statsRequests].reverse().find((request) => request.variableName === 'NEW_DATASET_VARIABLE');
    if (!replacementRequest || replacementRequest.weightVariableName !== null) {
        throw new Error(`Weight selection leaked into replacement dataset: ${JSON.stringify(replacementRequest)}`);
    }
    await wait(450);
    const staleDatasetVisible = await win.webContents.executeJavaScript(
        `document.querySelector('.vars-table__row[data-var-name="OLD_DATASET_VARIABLE"]') !== null`,
        true
    );
    if (staleDatasetVisible) throw new Error('Stale dataset metadata replaced the current dataset.');

    // Rejected metadata IPC calls must remain visibly incomplete and surface an error state.
    variableNamesMode = 'failure';
    metadataFailureMode = true;
    win.webContents.send('xmlcodebook', { name: 'codeBook', children: [], dataset_missing: false });
    await wait(300);
    await waitFor(win, 'document.querySelector(".tree-indicator .tree__disclosure") !== null', 'failure dataset tree');
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.tree-indicator .tree__disclosure')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const rows = Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'));
        rows.find((row) => row.textContent && row.textContent.includes('Variables'))
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(win, `document.querySelector('.vars-table__row[data-var-name="FAIL_VAR"]') !== null`, 'failure variable row');
    await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.vars-table__body')?.dispatchEvent(new Event('scroll', { bubbles: true }));
        return true;
    })()`, true);
    await waitFor(
        win,
        `document.querySelector('.vars-table__row[data-var-name="FAIL_VAR"]')?.dataset.metadataState === 'error'`,
        'visible metadata failure state'
    );

    win.webContents.send('xmlcodebook', { name: 'codeBook', children: [], dataset_missing: true });
    await waitFor(
        win,
        `document.querySelector('[data-main-tree-view="preact"] #tree-root') !== null && document.querySelector('[data-dataset-navigation-view="preact"]') === null`,
        'dataset-missing Preact tree'
    );

    console.log('[smoke-renderer-hardening] Hydration convergence passed.');
    console.log('[smoke-renderer-hardening] Preact variable table mount passed.');
    console.log('[smoke-renderer-hardening] Preact metadata leaf editor mount passed.');
    console.log('[smoke-renderer-hardening] Preact documentation tree mount passed.');
    console.log('[smoke-renderer-hardening] Failed-edit rollback passed.');
    console.log('[smoke-renderer-hardening] Rapid documentation selection passed.');
    console.log('[smoke-renderer-hardening] Preact documentation mount passed.');
    console.log('[smoke-renderer-hardening] Preact documentation content edit passed.');
    console.log('[smoke-renderer-hardening] Preact documentation content toggle passed.');
    console.log('[smoke-renderer-hardening] Preact documentation attribute edit and rollback passed.');
    console.log('[smoke-renderer-hardening] Preact documentation rename routing passed.');
    console.log('[smoke-renderer-hardening] Preact documentation locale and focus passed.');
    console.log('[smoke-renderer-hardening] Preact documentation stale work cancellation passed.');
    console.log('[smoke-renderer-hardening] Preact statistics render and options passed.');
    console.log('[smoke-renderer-hardening] Preact labels edit commit passed.');
    console.log('[smoke-renderer-hardening] Keyboard table reordering passed.');
    console.log('[smoke-renderer-hardening] Electron accessibility tree passed.');
    console.log('[smoke-renderer-hardening] Dataset replacement race passed.');
    console.log('[smoke-renderer-hardening] IPC metadata failure state passed.');
    console.log('[smoke-renderer-hardening] Preact dataset navigation passed.');
    win.close();
};

main()
    .catch((error) => {
        console.error('[smoke-renderer-hardening] Smoke test failed.');
        console.error(error instanceof Error ? error.stack || error.message : String(error));
        process.exitCode = 1;
    })
    .finally(() => setTimeout(() => app.exit(process.exitCode || 0), 100));
