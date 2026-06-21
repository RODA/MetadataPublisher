/**
 * Runs the in-app half of the packaged security smoke: it inspects every window's
 * isolation settings and bridge availability, then writes a report for CI.
 */

import { app, BrowserWindow } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import type { AuxiliaryWindowManager } from './mainProcessAuxiliaryWindows';

type PackagedSecuritySmokeOptions = {
    mainWindow: BrowserWindow;
    auxiliaryWindows: AuxiliaryWindowManager;
    outputPath: string;
};

type WindowSecurityReport = {
    name: string;
    url: string;
    contextIsolation: boolean;
    nodeIntegration: boolean;
    sandbox: boolean;
    bridgeAvailable: boolean;
    rendererReady: boolean;
    documentReadyState: string;
    scriptSources: string[];
    consoleMessages: string[];
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForWindow = async (
    predicate: (win: BrowserWindow) => boolean,
    timeoutMs = 5000
): Promise<BrowserWindow> => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const win = BrowserWindow.getAllWindows().find((candidate) => {
            return !candidate.isDestroyed() && predicate(candidate);
        });
        if (win) return win;
        await wait(50);
    }
    throw new Error('Timed out waiting for packaged smoke window.');
};

const waitForLoad = async (win: BrowserWindow): Promise<void> => {
    if (!win.webContents.isLoading()) return;
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error(`Timed out loading ${win.webContents.getURL() || 'window'}.`));
        }, 5000);
        win.webContents.once('did-finish-load', () => {
            clearTimeout(timer);
            resolve();
        });
        win.webContents.once('did-fail-load', (_event, code, description) => {
            clearTimeout(timer);
            reject(new Error(`Window load failed: ${code} ${description}`));
        });
    });
};

const inspectWindow = async (
    name: string,
    win: BrowserWindow,
    readyExpression: string
): Promise<WindowSecurityReport> => {
    const consoleMessages: string[] = [];
    const onConsoleMessage = (
        _event: Electron.Event,
        level: number,
        message: string,
        line: number,
        sourceId: string
    ) => {
        if (level >= 2) {
            consoleMessages.push(`${sourceId}:${line} ${message}`);
        }
    };
    win.webContents.on('console-message', onConsoleMessage);
    await waitForLoad(win);
    const started = Date.now();
    let rendererState = {
        bridgeAvailable: false,
        rendererReady: false,
        contextIsolated: false,
        sandboxed: false,
        nodeIntegration: false,
        documentReadyState: '',
        scriptSources: [] as string[],
    };
    while (Date.now() - started < 5000) {
        rendererState = await win.webContents.executeJavaScript(`({
            bridgeAvailable: typeof window.metadataPublisherAppClient === 'object',
            rendererReady: Boolean(${readyExpression}),
            contextIsolated: window.metadataPublisherSecurity?.contextIsolated === true,
            sandboxed: window.metadataPublisherSecurity?.sandboxed === true,
            nodeIntegration: typeof window.require === 'function' || typeof window.process === 'object',
            documentReadyState: document.readyState,
            scriptSources: Array.from(document.scripts).map((script) => script.src)
        })`);
        if (rendererState.bridgeAvailable && rendererState.rendererReady) break;
        await wait(50);
    }

    win.webContents.removeListener('console-message', onConsoleMessage);

    return {
        name,
        url: win.webContents.getURL(),
        contextIsolation: rendererState.contextIsolated === true,
        nodeIntegration: rendererState.nodeIntegration === true,
        sandbox: rendererState.sandboxed === true,
        bridgeAvailable: rendererState.bridgeAvailable === true,
        rendererReady: rendererState.rendererReady === true,
        documentReadyState: rendererState.documentReadyState,
        scriptSources: rendererState.scriptSources,
        consoleMessages,
    };
};

const assertSecure = (report: WindowSecurityReport): void => {
    if (!report.contextIsolation) {
        throw new Error(`${report.name} does not enable contextIsolation.`);
    }
    if (report.nodeIntegration) {
        throw new Error(`${report.name} enables nodeIntegration.`);
    }
    if (!report.sandbox) {
        throw new Error(`${report.name} does not enable sandbox.`);
    }
    if (!report.bridgeAvailable) {
        throw new Error(`${report.name} preload bridge is unavailable.`);
    }
    if (!report.rendererReady) {
        throw new Error(`${report.name} renderer did not initialize.`);
    }
};

export const runPackagedSecuritySmoke = async (
    options: PackagedSecuritySmokeOptions
): Promise<void> => {
    const report = {
        ok: false,
        isPackaged: app.isPackaged,
        appPath: app.getAppPath(),
        windows: [] as WindowSecurityReport[],
        error: '',
    };

    try {
        const mainReport = await inspectWindow(
            'main',
            options.mainWindow,
            "window.metadataPublisherRendererReady === 'main'"
        );
        report.windows.push(mainReport);
        assertSecure(mainReport);

        options.auxiliaryWindows.createAboutWindow();
        const aboutWindow = await waitForWindow((win) => {
            return win.webContents.getURL().endsWith('/about.html');
        });
        const aboutReport = await inspectWindow(
            'about',
            aboutWindow,
            "window.metadataPublisherRendererReady === 'about'"
        );
        report.windows.push(aboutReport);
        assertSecure(aboutReport);

        options.auxiliaryWindows.openPickerWindow({ mode: 'elements' });
        const pickerWindow = await waitForWindow((win) => {
            return win.webContents.getURL().endsWith('/picker.html');
        });
        const pickerReport = await inspectWindow(
            'picker',
            pickerWindow,
            "window.metadataPublisherRendererReady === 'picker'"
        );
        report.windows.push(pickerReport);
        assertSecure(pickerReport);

        if (!report.isPackaged) {
            throw new Error('Security smoke did not run from a packaged application.');
        }

        report.ok = true;
    } catch (error) {
        report.error = error instanceof Error ? error.stack || error.message : String(error);
    }

    fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
    fs.writeFileSync(options.outputPath, JSON.stringify(report, null, 2), 'utf8');
    app.exit(report.ok ? 0 : 1);
};
