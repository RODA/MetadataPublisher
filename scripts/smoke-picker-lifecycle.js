#!/usr/bin/env electron
const { app, BrowserWindow } = require('electron');
const path = require('path');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
require('../dist/main');

const fixture = process.argv[2] || '/Users/dusadrian/_ESS9RO_v2.xml';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (read, description, timeoutMs = 15000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const value = await read();
        if (value) return value;
        await wait(50);
    }
    throw new Error(`Timed out waiting for ${description}.`);
};

const rendererState = (win) => win.webContents.executeJavaScript(`(() => ({
    ready: window.metadataPublisherRendererReady,
    coverHidden: document.getElementById('cover')?.classList.contains('hidden') === true,
    loaderHidden: document.getElementById('loader')?.classList.contains('hidden') === true,
    stopped: document.body.classList.contains('stop-scrolling'),
    addDisabled: document.getElementById('btnAddElement')?.disabled !== false,
    variableRows: document.querySelectorAll('.vars-table__row').length,
    variablesExpanded: document.querySelector('[data-i18n="page.main.variables"]')?.closest('[role="treeitem"]')?.getAttribute('aria-expanded') === 'true',
    datasetVisible: document.querySelector('[data-dataset-navigation-view="preact"]') !== null,
    heap: performance.memory?.usedJSHeapSize || 0,
    nodes: document.getElementsByTagName('*').length,
}))()`);

const windowState = () => BrowserWindow.getAllWindows().map((win) => ({
    destroyed: win.isDestroyed(),
    title: win.isDestroyed() ? '' : win.getTitle(),
    url: win.isDestroyed() ? '' : win.webContents.getURL(),
    devtools: win.isDestroyed() ? false : win.webContents.getType() === 'remote',
}));

const main = async () => {
    await app.whenReady();
    const mainWindow = await waitFor(
        () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/main.html')),
        'main window',
    );
    await waitFor(async () => (await rendererState(mainWindow)).ready === 'main', 'main renderer');

    await mainWindow.webContents.executeJavaScript(
        `window.metadataPublisherAppClient.sendMain('send-to', 'main', 'loadFile', ${JSON.stringify(path.resolve(fixture))})`,
    );
    await waitFor(async () => {
        const state = await rendererState(mainWindow);
        return state.coverHidden && !state.addDisabled && state.datasetVisible;
    }, 'loaded codebook', 30000);

    const cyclePicker = async () => {
        await mainWindow.webContents.executeJavaScript(`document.getElementById('btnAddElement')?.click()`);
        const picker = await waitFor(
            () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/picker.html')),
            'picker window',
        );
        await waitFor(
            () => picker.webContents.executeJavaScript(`window.metadataPublisherRendererReady === 'picker'`),
            'picker renderer',
        );
        await waitFor(async () => {
            const state = await rendererState(mainWindow);
            return state.coverHidden && state.loaderHidden && !state.stopped;
        }, 'main window remains usable while picker is open');
        const devtoolsWindows = windowState().filter((win) => win.devtools || /devtools/i.test(win.url));
        if (devtoolsWindows.length) {
            throw new Error(`Picker opened detached DevTools windows: ${JSON.stringify(devtoolsWindows)}`);
        }
        await wait(500);
        picker.close();
        await waitFor(() => picker.isDestroyed(), 'picker close');
        await waitFor(async () => {
            const state = await rendererState(mainWindow);
            return state.coverHidden && state.loaderHidden && !state.stopped && !state.addDisabled;
        }, 'main window recovery');
    };

    // Warm the lazy variable prefetch before measuring picker retention.
    await cyclePicker();

    let previousNodes = -1;
    let stableSamples = 0;
    await waitFor(async () => {
        const state = await rendererState(mainWindow);
        if (state.nodes === previousNodes) stableSamples += 1;
        else stableSamples = 0;
        previousNodes = state.nodes;
        return stableSamples >= 3;
    }, 'stable main renderer DOM');

    const before = await rendererState(mainWindow);
    for (let cycle = 0; cycle < 2; cycle += 1) {
        await cyclePicker();
    }
    const after = await rendererState(mainWindow);
    const heapGrowth = after.heap - before.heap;
    const nodeGrowth = after.nodes - before.nodes;
    console.log(`[smoke-picker-lifecycle] Before: ${before.nodes} nodes, ${before.variableRows} variable rows, expanded=${before.variablesExpanded}, ${Math.round(before.heap / 1024 / 1024)} MiB. After: ${after.nodes} nodes, ${after.variableRows} variable rows, expanded=${after.variablesExpanded}, ${Math.round(after.heap / 1024 / 1024)} MiB.`);
    if (heapGrowth > 128 * 1024 * 1024) {
        throw new Error(`Picker lifecycle retained ${Math.round(heapGrowth / 1024 / 1024)} MiB of renderer heap.`);
    }
    if (nodeGrowth > 100) {
        throw new Error(`Picker lifecycle retained ${nodeGrowth} main-renderer DOM nodes.`);
    }
    console.log(`[smoke-picker-lifecycle] Main renderer recovered twice; heap growth ${Math.round(heapGrowth / 1024 / 1024)} MiB; DOM growth ${nodeGrowth}.`);
};

main()
    .catch((error) => {
        console.error('[smoke-picker-lifecycle] Smoke test failed.');
        console.error(error instanceof Error ? error.stack || error.message : String(error));
        process.exitCode = 1;
    })
    .finally(() => setTimeout(() => app.exit(process.exitCode || 0), 100));
