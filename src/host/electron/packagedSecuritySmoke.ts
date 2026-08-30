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
    loadFailures: string[];
    inspectError?: string;
};

const envMs = (name: string, fallback: number): number => {
    return Number(process.env[name]) || fallback;
};

// Cold CI runners are far slower to first paint than a warm developer machine, so
// these are generous. The overall budget is what actually bounds the run: it must
// stay below the harness timeout in scripts/smoke-packaged-security.js so that this
// side always wins the race and gets to write a diagnostic report.
const TOTAL_MS = envMs('MP_PACKAGED_SECURITY_SMOKE_TOTAL_MS', 45000);
const WINDOW_MS = envMs('MP_PACKAGED_SECURITY_SMOKE_WINDOW_MS', 10000);
const LOAD_MS = envMs('MP_PACKAGED_SECURITY_SMOKE_LOAD_MS', 20000);
const POLL_MS = envMs('MP_PACKAGED_SECURITY_SMOKE_POLL_MS', 10000);
const EXIT_GRACE_MS = envMs('MP_PACKAGED_SECURITY_SMOKE_EXIT_GRACE_MS', 5000);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Deadline = {
    /** Caps a per-step wait so the sum of steps can never outlive the total budget. */
    budget: (requested: number) => number;
    expired: () => boolean;
};

const createDeadline = (totalMs: number): Deadline => {
    const endsAt = Date.now() + totalMs;
    return {
        budget: (requested) => Math.max(0, Math.min(requested, endsAt - Date.now())),
        expired: () => Date.now() >= endsAt,
    };
};

const describeError = (error: unknown): string => {
    return error instanceof Error ? error.stack || error.message : String(error);
};

const waitForWindow = async (
    predicate: (win: BrowserWindow) => boolean,
    deadline: Deadline,
    timeoutMs = WINDOW_MS
): Promise<BrowserWindow> => {
    const started = Date.now();
    const budget = deadline.budget(timeoutMs);
    while (Date.now() - started < budget) {
        const win = BrowserWindow.getAllWindows().find((candidate) => {
            return !candidate.isDestroyed() && predicate(candidate);
        });
        if (win) return win;
        await wait(50);
    }
    throw new Error(`Timed out waiting for packaged smoke window after ${budget}ms.`);
};

/**
 * Records every load failure for the lifetime of the inspection. A `once` listener is
 * not enough: when the load is merely slow the wait below rejects first, and the real
 * ERR_* code then arrives with nobody listening for it.
 */
const trackLoadFailures = (win: BrowserWindow, sink: string[]): (() => void) => {
    const onFailLoad = (
        _event: Electron.Event,
        code: number,
        description: string,
        url: string,
        isMainFrame: boolean
    ) => {
        sink.push(`${code} ${description} url=${url} mainFrame=${isMainFrame}`);
    };
    win.webContents.on('did-fail-load', onFailLoad);
    return () => win.webContents.removeListener('did-fail-load', onFailLoad);
};

const waitForLoad = async (
    win: BrowserWindow,
    deadline: Deadline,
    loadFailures: string[]
): Promise<void> => {
    if (!win.webContents.isLoading()) return;
    const budget = deadline.budget(LOAD_MS);
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            const seen = loadFailures.length
                ? ` Load failures so far: ${loadFailures.join('; ')}.`
                : ' No load failure was reported yet; the load is simply outstanding.';
            reject(new Error(
                `Timed out after ${budget}ms loading ` +
                `${win.webContents.getURL() || 'window'}.${seen}`
            ));
        }, budget);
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
    readyExpression: string,
    deadline: Deadline
): Promise<WindowSecurityReport> => {
    const consoleMessages: string[] = [];
    const loadFailures: string[] = [];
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
    const stopTrackingLoadFailures = trackLoadFailures(win, loadFailures);

    let rendererState = {
        bridgeAvailable: false,
        rendererReady: false,
        contextIsolated: false,
        sandboxed: false,
        nodeIntegration: false,
        documentReadyState: '',
        scriptSources: [] as string[],
    };
    let inspectError = '';

    try {
        await waitForLoad(win, deadline, loadFailures);
        const started = Date.now();
        const budget = deadline.budget(POLL_MS);
        while (Date.now() - started < budget) {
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
    } catch (error) {
        // Swallowed so the caller can still report what was learned about this window
        // instead of aborting with an empty window list.
        inspectError = describeError(error);
    } finally {
        win.webContents.removeListener('console-message', onConsoleMessage);
        stopTrackingLoadFailures();
    }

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
        loadFailures,
        ...(inspectError ? { inspectError } : {}),
    };
};

const assertSecure = (report: WindowSecurityReport): void => {
    if (report.inspectError) {
        throw new Error(`${report.name} could not be inspected: ${report.inspectError}`);
    }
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

/**
 * Quits the packaged app and guarantees the process actually goes away.
 *
 * `app.exit()` alone has been observed to leave the process alive past the harness
 * timeout, so the smoke was reported as a bare timeout even though it had already
 * written its verdict. Escalating here keeps the exit code meaningful and makes a
 * blocked shutdown visible as itself rather than as a lost run.
 */
const exitDecisively = (code: number): void => {
    const escalate = (stage: string, act: () => void) => {
        const timer = setTimeout(() => {
            process.stderr.write(
                `[packaged-security-smoke] ${stage} did not release the process ` +
                `within ${EXIT_GRACE_MS}ms; escalating.\n`
            );
            act();
        }, EXIT_GRACE_MS);
        // Do not let this timer hold the loop open if the quit succeeds normally.
        timer.unref?.();
    };

    escalate('app.exit()', () => {
        escalate('process.exit()', () => {
            try {
                process.kill(process.pid, 'SIGKILL');
            } catch {
                // Nothing further is available; the harness timeout is the last resort.
            }
        });
        process.exit(code);
    });

    app.exit(code);
};

export const runPackagedSecuritySmoke = async (
    options: PackagedSecuritySmokeOptions
): Promise<void> => {
    const deadline = createDeadline(TOTAL_MS);
    const startedAt = Date.now();
    const report = {
        ok: false,
        isPackaged: app.isPackaged,
        appPath: app.getAppPath(),
        windows: [] as WindowSecurityReport[],
        error: '',
        durationMs: 0,
        budgetExpired: false,
    };

    try {
        const mainReport = await inspectWindow(
            'main',
            options.mainWindow,
            "window.metadataPublisherRendererReady === 'main'",
            deadline
        );
        report.windows.push(mainReport);
        assertSecure(mainReport);

        options.auxiliaryWindows.createAboutWindow();
        const aboutWindow = await waitForWindow((win) => {
            return win.webContents.getURL().endsWith('/about.html');
        }, deadline);
        const aboutReport = await inspectWindow(
            'about',
            aboutWindow,
            "window.metadataPublisherRendererReady === 'about'",
            deadline
        );
        report.windows.push(aboutReport);
        assertSecure(aboutReport);

        options.auxiliaryWindows.openPickerWindow({ mode: 'elements' });
        const pickerWindow = await waitForWindow((win) => {
            return win.webContents.getURL().endsWith('/picker.html');
        }, deadline);
        const pickerReport = await inspectWindow(
            'picker',
            pickerWindow,
            "window.metadataPublisherRendererReady === 'picker'",
            deadline
        );
        report.windows.push(pickerReport);
        assertSecure(pickerReport);

        if (!report.isPackaged) {
            throw new Error('Security smoke did not run from a packaged application.');
        }

        report.ok = true;
    } catch (error) {
        report.error = describeError(error);
    }

    report.durationMs = Date.now() - startedAt;
    report.budgetExpired = deadline.expired();

    fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
    fs.writeFileSync(options.outputPath, JSON.stringify(report, null, 2), 'utf8');
    exitDecisively(report.ok ? 0 : 1);
};
