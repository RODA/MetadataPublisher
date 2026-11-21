/** Exercises the packaged renderer, real drop handlers, native R and application Save. */
import { app, BrowserWindow } from 'electron';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as rawFs from 'original-fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { getBackend } from '../../modules/backend';
import * as cdb from '../../modules/metadata/codebook';
import { createCodebookActions } from '../../modules/metadata/codebookActions';

type VariableExpectation = { name: string; label: string; type: string; xmlIncludes?: string[] };
type SmokeConfig = {
    fixture: string;
    mode: 'bytes' | 'uri';
    expected: {
        rows: number; columns: number; variables: VariableExpectation[];
        sampleRows?: string[][]; missingCells?: number[][];
    };
    savePath?: string;
    editedLabel: string;
    screenshot: string;
};

export const runPackagedImportSmoke = async (options: {
    mainWindow: BrowserWindow;
    codebookActions: ReturnType<typeof createCodebookActions>;
    configPath: string;
    outputPath: string;
}): Promise<void> => {
    const win = options.mainWindow;
    const report: Record<string, unknown> = {
        ok: false, isPackaged: app.isPackaged, appPath: app.getAppPath(),
        version: app.getVersion(), arch: process.arch, steps: [] as string[],
    };
    const steps = report.steps as string[];
    const consoleErrors: string[] = [];
    win.webContents.on('console-message', (_event, level, message) => {
        if (level >= 3) consoleErrors.push(message);
    });
    report.consoleErrors = consoleErrors;
    const evaluate = (expression: string) => win.webContents.executeJavaScript(expression, true);
    const invoke = (route: string, ...args: unknown[]) => evaluate(
        `window.metadataPublisherAppClient.invokeTypedMain(${[route, ...args].map(x => JSON.stringify(x)).join(',')})`
    );
    const waitFor = async (expression: string, description: string) => {
        const end = Date.now() + 60000;
        while (Date.now() < end) {
            if (await evaluate(expression)) return;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error(`Timed out waiting for ${description}`);
    };
    const finish = (error?: unknown) => {
        if (error) report.error = error instanceof Error ? error.stack : String(error);
        fs.writeFileSync(options.outputPath, JSON.stringify(report, null, 2));
        getBackend().shutdown?.();
        app.exit(report.ok ? 0 : 1);
    };
    const timeout = setTimeout(() => finish(new Error('Packaged import exceeded 180 seconds')), 180000);
    try {
        assert.equal(app.isPackaged, true, 'Must execute the packaged application');
        report.asarHash = createHash('sha256').update(rawFs.readFileSync(app.getAppPath())).digest('hex');
        const config: SmokeConfig = JSON.parse(fs.readFileSync(options.configPath, 'utf8'));
        await waitFor(`window.metadataPublisherRendererReady === 'main'`, 'renderer');
        const backend = getBackend();
        assert.equal(await backend.ensureReady(), 'ready');
        const identity = await backend.run(
            `jsonlite::toJSON(list(home=normalizePath(R.home(),winslash='/'), package=normalizePath(find.package('DDIwR'),winslash='/'), version=as.character(packageVersion('DDIwR'))),auto_unbox=TRUE)`
        );
        assert.equal(identity.ok, true);
        const runtime = JSON.parse(String(identity.result));
        // The portable Windows launcher can use an 8.3 TEMP path while R
        // reports its long name. Native realpath resolves both to one location.
        const canonical = (value: string) => fs.realpathSync.native(value).replaceAll('\\', '/');
        const bundled = canonical(path.join(process.resourcesPath, 'R-runtime'));
        assert.equal(canonical(runtime.home), bundled, 'R must come from this artifact');
        assert.equal(canonical(runtime.package), canonical(path.join(bundled, 'library/DDIwR')), 'DDIwR must come from this artifact');
        report.runtime = runtime;
        steps.push('bundled-runtime');

        // Dispatch actual DOM drops. Byte and file-URI routes are separate production paths.
        const payload = config.mode === 'uri'
            ? `transfer.setData('text/uri-list', ${JSON.stringify(pathToFileURL(config.fixture).href)});`
            : `transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(config.fixture).toString('base64'))}), c => c.charCodeAt(0))], ${JSON.stringify(path.basename(config.fixture))}));`;
        const handled = await evaluate(`(() => { const transfer = new DataTransfer(); ${payload}
            return !window.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer:transfer}));
        })()`);
        assert.equal(handled, true, 'Ready renderer must accept the file drop');
        await waitFor(`document.querySelector('.tree-indicator .tree__disclosure') !== null`, 'imported dataset tree');
        steps.push(`drop-${config.mode}`);
        const names: string[] = await invoke('get-variable-names');
        assert.equal(names.length, config.expected.columns, 'Variable count');
        const sampleReply = await invoke('get-dataset-content', 1, 5, 1, 3);
        assert.equal(sampleReply.ok, true, sampleReply.error || 'Read observations');
        const sample = sampleReply.data;
        assert.equal(sample.totalRowCount, config.expected.rows, 'Observation count');
        if (config.expected.sampleRows) {
            assert.deepEqual(sample.rows.map((row: { raw: string }[]) => row.map(cell => cell.raw)), config.expected.sampleRows);
            const missingCells: number[][] = [];
            sample.rows.forEach((row: { declaredMissing: boolean }[], r: number) => row.forEach((cell, c) => {
                if (cell.declaredMissing) missingCells.push([r, c]);
            }));
            assert.deepEqual(missingCells, config.expected.missingCells || [], 'Declared missing values');
        }
        report.sample = sample;
        report.names = names;

        await evaluate(`(() => {
            document.querySelector('.tree-indicator .tree__disclosure').click();
            Array.from(document.querySelectorAll('.tree-ds-children > .tree__item > .tree__row'))
                .find(row => row.textContent.includes('Variables'))?.click();
        })()`);
        for (const variable of config.expected.variables) {
            const selector = `.vars-table__row[data-var-name="${variable.name}"]`;
            await waitFor(`document.querySelector(${JSON.stringify(selector)}) !== null`, variable.name);
            await evaluate(`(() => {
                const row = document.querySelector(${JSON.stringify(selector)});
                const body = document.querySelector('.vars-table__body');
                body.scrollTop = Math.max(0, row.offsetTop - body.clientHeight / 2);
                body.dispatchEvent(new Event('scroll', {bubbles:true}));
            })()`);
            await waitFor(`(() => { const row = document.querySelector(${JSON.stringify(selector)});
                return row?.querySelector('[data-column="label"] input')?.value === ${JSON.stringify(variable.label)}
                    && row?.querySelector('[data-column="type"] select')?.value === ${JSON.stringify(variable.type.toLowerCase())};
            })()`, `${variable.name} exact rendered label/type`);
            const rows = await invoke('get-variable-meta-batch', [variable.name]);
            assert.equal(rows[0]?.label, variable.label);
            // Label/type hydration precedes the progressive XML fragment store.
            // Wait for that independent production output rather than treating
            // its first not-found response as the completed import result.
            let fragment;
            const fragmentDeadline = Date.now() + 60000;
            do {
                fragment = await invoke('get-variable-xml-fragment', variable.name);
                if (fragment?.xml?.includes('<var ')) break;
                await new Promise(resolve => setTimeout(resolve, 100));
            } while (Date.now() < fragmentDeadline);
            assert.ok(fragment?.xml?.includes('<var '), `${variable.name} XML: ${JSON.stringify(fragment)}`);
            for (const literal of variable.xmlIncludes || []) {
                assert.ok(fragment.xml.includes(literal), `${variable.name} XML missing ${literal}`);
            }
        }
        steps.push('rendered-labels-types-and-category-xml');
        fs.writeFileSync(config.screenshot, (await win.webContents.capturePage()).toPNG());
        if (config.savePath) {
            const variable = config.expected.variables[0];
            // Leave the edit focused: application Save must flush it before exporting.
            await evaluate(`(() => {
                const input = document.querySelector(${JSON.stringify(`.vars-table__row[data-var-name="${variable.name}"] [data-column="label"] input`)});
                input.focus(); input.value = ${JSON.stringify(config.editedLabel)};
                input.dispatchEvent(new Event('input', {bubbles:true}));
            })()`);
            cdb.setLoadedCodebookSavePath(config.savePath);
            assert.equal(await options.codebookActions.promptSaveDDIXml(), true, 'Application Save');
            assert.equal(cdb.isCodebookDirty(), false);
            assert.ok(fs.statSync(config.savePath).size > 0);
            steps.push('save-active-label-edit');
        }
        assert.deepEqual(consoleErrors, [], 'Renderer console errors');
        report.ok = true;
    } catch (error) {
        report.error = error instanceof Error ? error.stack : String(error);
        try {
            report.renderer = await evaluate(`Array.from(document.querySelectorAll('.vars-table__row')).map(row => ({
                name: row.dataset.varName, state: row.dataset.metadataState,
                label: row.querySelector('[data-column="label"] input')?.value,
                type: row.querySelector('[data-column="type"] select')?.value
            }))`);
            fs.writeFileSync(path.join(path.dirname(options.outputPath), 'failure.png'), (await win.webContents.capturePage()).toPNG());
        } catch { /* Keep the original failure if the renderer crashed. */ }
    } finally {
        clearTimeout(timeout);
        finish();
    }
};
