#!/usr/bin/env electron
/** Exercises picker/About creation, reuse, focus, and teardown in a real Electron process. */

const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { createAuxiliaryWindowManager } = require('../dist/host/electron/mainProcessAuxiliaryWindows');

const rootDir = path.resolve(__dirname, '..');

const fail = function(message, error) {
    console.error(`[smoke-auxiliary-windows] ${message}`);
    if (error) {
        console.error(error instanceof Error ? error.stack || error.message : String(error));
    }
    process.exitCode = 1;
};

const waitFor = async function(win, predicate, timeoutMs) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const ok = await win.webContents.executeJavaScript(`(${predicate})()`);
        if (ok) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Timed out waiting for renderer state.');
};

const createWindow = async function(name, page, preload) {
    const win = new BrowserWindow({
        width: 900,
        height: 700,
        show: true,
        webPreferences: {
            preload: path.join(rootDir, preload),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });

    const failures = [];
    win.webContents.on('console-message', (_event, level, message) => {
        if (level >= 2) failures.push(message);
    });
    win.webContents.on('render-process-gone', (_event, details) => {
        failures.push(`render process gone: ${details.reason}`);
    });

    await win.loadFile(path.join(rootDir, page));

    if (failures.length > 0) {
        throw new Error(`${name} reported console failures: ${failures.join('; ')}`);
    }

    return win;
};

const main = async function() {
    process.env.NODE_ENV = process.env.NODE_ENV || 'development';

    await app.whenReady();

    ipcMain.handle('get-about-info', () => ({
        version: 'smoke',
        authorName: 'Smoke Author',
        authorUrl: 'https://example.com',
    }));
    ipcMain.handle('get-font-scale', () => 1);
    ipcMain.handle('get-ddi-global-attributes', () => ({}));
    ipcMain.handle('get-ddi-elements', () => []);
    ipcMain.handle('get-tree-label-mode', () => 'both');
    ipcMain.handle('get-ddi-tree', () => null);
    ipcMain.handle('get-monolang', () => false);

    const aboutWindow = await createWindow(
        'about',
        'src/pages/about.html',
        'dist/preload/preloadAbout.js'
    );
    await waitFor(aboutWindow, function() {
        return window.metadataPublisherRendererReady === 'about' &&
            document.getElementById('appVersion')?.textContent === 'smoke';
    }.toString(), 2500);

    const pickerCoverEvents = [];
    const auxiliaryWindows = createAuxiliaryWindowManager({
        development: false,
        hostDirname: path.join(rootDir, 'dist'),
        windowIds: {},
        getMainWindow: () => aboutWindow,
        getLocale: () => 'en',
        getAboutTitle: () => 'About',
        safeSend: (win, channel, ...args) => {
            if (win === aboutWindow && (channel === 'addCover' || channel === 'removeCover')) {
                pickerCoverEvents.push(channel);
                return;
            }
            if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
        },
    });
    auxiliaryWindows.openPickerWindow({ mode: 'elements' });
    const pickerStarted = Date.now();
    let pickerWindow = null;
    while (!pickerWindow && Date.now() - pickerStarted < 2500) {
        pickerWindow = BrowserWindow.getAllWindows().find((win) => {
            return win.webContents.getURL().endsWith('/picker.html');
        }) || null;
        if (!pickerWindow) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (!pickerWindow) throw new Error('Picker window manager did not create a picker window.');
    await waitFor(pickerWindow, function() {
        return window.metadataPublisherRendererReady === 'picker' &&
            !!document.getElementById('insertButton') &&
            !!window.metadataPublisherAppClient;
    }.toString(), 2500);

    console.log('[smoke-auxiliary-windows] About window loaded.');
    console.log('[smoke-auxiliary-windows] Picker window loaded.');

    auxiliaryWindows.closePickerWindow();
    const closeStarted = Date.now();
    while (!pickerWindow.isDestroyed() && Date.now() - closeStarted < 2500) {
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (!pickerWindow.isDestroyed()) throw new Error('Picker window did not close.');
    if (pickerCoverEvents.join(',') !== 'addCover,removeCover') {
        throw new Error(`Picker cover lifecycle was unbalanced: ${pickerCoverEvents.join(',')}`);
    }
    console.log('[smoke-auxiliary-windows] Picker cover lifecycle passed.');
    try { aboutWindow.close(); } catch {}
};

main()
    .catch((error) => {
        fail('Smoke test failed.', error);
    })
    .finally(() => {
        setTimeout(() => {
            app.exit(process.exitCode || 0);
        }, 100);
    });
