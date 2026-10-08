"use strict";

const fs = require("fs");
const path = require("path");
const os = require('os');
const { spawn } = require("child_process");
const { createRequire } = require("module");

const rootDir = path.resolve(__dirname, "..");
const requestedFixture = process.argv[2] || process.env.MP_WEB_SMOKE_FILE || "";
const fixtureCandidates = [
    requestedFixture,
    "/Users/dusadrian/ESS9RO.sav",
    "/Users/dusadrian/_ESS9RO.sav",
    "/Users/dusadrian/Documents/Facultate/Statistica/ESS9ROe01/ESS9ROe01.sav",
].filter(Boolean);

function resolveFixturePath() {
    for (const candidate of fixtureCandidates) {
        if (fs.existsSync(candidate)) {
            return candidate;
        }
    }
    throw new Error(`No ESS9RO .sav fixture found. Checked: ${fixtureCandidates.join(", ")}`);
}

function resolvePlaywright() {
    const moduleRoots = [
        path.join(rootDir, "node_modules"),
        "/Users/dusadrian/Documents/GitHub/DialogCreator/node_modules",
    ];

    for (const moduleRoot of moduleRoots) {
        try {
            const req = createRequire(path.join(moduleRoot, "package.json"));
            return req("playwright");
        } catch {}
    }

    throw new Error("Playwright is not installed. Run npm install playwright or keep DialogCreator/node_modules available.");
}

function runBuild() {
    return new Promise((resolve, reject) => {
        const child = spawn("npm", ["run", "build:web"], {
            cwd: rootDir,
            stdio: "inherit",
        });
        child.on("error", reject);
        child.on("exit", (code) => {
            if (code === 0) resolve();
            else reject(new Error(`npm run build:web exited with ${code}`));
        });
    });
}

function startServer() {
    return new Promise((resolve, reject) => {
        const child = spawn(
            process.execPath,
            ["scripts/serve-web.js", "--no-build", "--replace-port", "--port", "8765"],
            { cwd: rootDir, stdio: ["ignore", "pipe", "pipe"] }
        );

        let settled = false;
        const timeout = setTimeout(() => {
            if (!settled) {
                child.kill();
                reject(new Error("Timed out waiting for web server startup."));
            }
        }, 15000);

        const inspect = (chunk) => {
            const text = String(chunk);
            process.stdout.write(text);
            const match = text.match(/MetadataPublisher web server running at (http:\/\/127\.0\.0\.1:\d+)/);
            if (match && !settled) {
                settled = true;
                clearTimeout(timeout);
                resolve({ child, url: match[1] });
            }
        };

        child.stdout.on("data", inspect);
        child.stderr.on("data", (chunk) => process.stderr.write(String(chunk)));
        child.on("error", (error) => {
            if (!settled) {
                settled = true;
                clearTimeout(timeout);
                reject(error);
            }
        });
        child.on("exit", (code) => {
            if (!settled) {
                settled = true;
                clearTimeout(timeout);
                reject(new Error(`web server exited before startup with ${code}`));
            }
        });
    });
}

async function waitForLoadedTree(page) {
    await page.waitForFunction(() => {
        const body = document.body.innerText || "";
        const treeText = document.querySelector(".tree-wrapper")?.textContent || "";
        const drop = document.querySelector(".drop-area");
        const dropVisible = !!drop && !drop.hasAttribute("hidden") && getComputedStyle(drop).display !== "none";
        return !body.includes("Failed to initialize WebR") &&
            !body.includes("Drop or select a (meta)data file") &&
            treeText.trim().length > 0 &&
            !dropVisible;
    }, null, { timeout: 120000 });
}

async function readPageState(page) {
    const pageState = await page.evaluate(() => ({
        bodyText: document.body.innerText.slice(0, 1200),
        coverText: document.querySelector("#cover")?.textContent?.trim() || "",
        treeText: document.querySelector(".tree-wrapper")?.textContent?.trim().slice(0, 800) || "",
        selectedInputFile: document.querySelector("#metadata-publisher-browser-file-input")?.files?.[0]?.name || "",
        pickerModalVisible: !!document.querySelector("#metadata-publisher-picker-modal iframe"),
        languages: Array.from(document.querySelectorAll('[data-portal-language]'), item => ({
            text: item.textContent, checked: item.getAttribute('aria-checked'),
        })),
        dropDisplay: (() => {
            const drop = document.querySelector(".drop-area");
            return drop ? getComputedStyle(drop).display : "";
        })(),
        metadataDisplay: (() => {
            const meta = document.querySelector(".meta-content");
            return meta ? getComputedStyle(meta).display : "";
        })(),
    }));
    const frame = page.frames().find((candidate) => candidate.url().includes("picker.html"));
    if (!frame) {
        return { ...pageState, pickerFrame: null };
    }
    const pickerFrame = await frame.evaluate(() => ({
        url: location.href,
        ready: (window).metadataPublisherRendererReady || "",
        bodyText: document.body.innerText.slice(0, 1200),
        resultHtml: document.querySelector("#results")?.innerHTML.slice(0, 1200) || "",
        resultText: document.querySelector("#results")?.textContent?.slice(0, 1200) || "",
    })).catch((error) => ({ error: error instanceof Error ? error.message : String(error) }));
    return { ...pageState, pickerFrame };
}

async function verifyPickerModal(page) {
    await page.getByRole("button", { name: "Element" }).click();
    const frameElement = await page.waitForSelector("#metadata-publisher-picker-modal iframe", { timeout: 30000 });
    const frame = await frameElement.contentFrame();
    if (!frame) {
        throw new Error("Picker iframe did not expose a content frame.");
    }
    await frame.waitForFunction(() => (
        window.metadataPublisherRendererReady === "picker" &&
        document.querySelectorAll("#results .tree__item, #results [role='treeitem']").length > 0
    ), null, { timeout: 30000 });
    const pickerText = await frame.locator("body").innerText({ timeout: 10000 });
    console.log(`[smoke-web-load-sav] Picker modal: ${pickerText.replace(/\s+/g, " ").slice(0, 180)}`);
    await page.getByRole("button", { name: "Close picker", exact: true }).click();
    await page.locator("#metadata-publisher-picker-modal").waitFor({ state: "detached", timeout: 10000 });
}

async function verifyTranslation(page) {
    await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.id = 'i18n-parity-probe';
        probe.hidden = true;
        probe.setAttribute('data-i18n', 'pdf.contents');
        probe.setAttribute('data-i18n-attr', 'title: pdf.contents; aria-label: pdf.contents');
        document.body.appendChild(probe);
    });
    await page.getByRole('button', { name: 'Language', exact: true }).click();
    await page.getByRole('menuitemradio', { name: 'Română', exact: true }).click();
    await page.waitForFunction(() => {
        const probe = document.getElementById('i18n-parity-probe');
        return probe?.textContent === 'Cuprins' && probe?.title === 'Cuprins'
            && probe?.getAttribute('aria-label') === 'Cuprins'
            && document.querySelector('[data-i18n="page.main.dataset"]')?.textContent === 'Conexiune set de date';
    }, null, { timeout: 10000 });
    await page.getByRole('button', { name: 'Language', exact: true }).click();
    await page.getByRole('menuitemradio', { name: 'English', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('i18n-parity-probe')?.textContent === 'Contents');
    await page.evaluate(() => document.getElementById('i18n-parity-probe')?.remove());
    console.log('[smoke-web-load-sav] Romanian/English text and attribute translation passed.');
}

async function verifySettings(page) {
    await page.waitForFunction(() => window.metadataPublisherRendererReady === 'main'
        && document.querySelector('[data-portal-language="en"]')?.getAttribute('aria-checked') === 'true',
    null, { timeout: 180000 });
    const chooseLanguage = async name => {
        await page.getByRole('button', { name: 'Language', exact: true }).click();
        // Selected entries include the CSS check mark in their accessible name.
        await page.getByRole('menuitemradio', { name: new RegExp(`${name}$`) }).click();
    };
    await chooseLanguage('English');
    await page.evaluate(() => {
        const original = Storage.prototype.setItem;
        window.restoreSettingsSmokeStorage = () => { Storage.prototype.setItem = original; };
        Storage.prototype.setItem = function (key, value) {
            if (key === 'mp-setting:language') throw new DOMException('Smoke storage quota exceeded', 'QuotaExceededError');
            return original.call(this, key, value);
        };
    });
    const dialogPromise = page.waitForEvent('dialog', { timeout: 10000 }).then(async dialog => {
        const message = dialog.message();
        await dialog.dismiss();
        return message;
    });
    await chooseLanguage('Română');
    const errorMessage = await dialogPromise;
    if (!errorMessage.includes('Smoke storage quota exceeded')) throw new Error(`Unexpected settings error: ${errorMessage}`);
    const retained = await page.evaluate(() => ({
        language: localStorage.getItem('mp-setting:language'),
        selected: document.querySelector('[data-portal-language="en"]')?.getAttribute('aria-checked'),
    }));
    if (retained.language !== '"en"' || retained.selected !== 'true') {
        throw new Error(`Failed settings write changed the interface: ${JSON.stringify(retained)}`);
    }
    await page.evaluate(() => window.restoreSettingsSmokeStorage());
    await chooseLanguage('Română');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.metadataPublisherRendererReady === 'main'
        && document.querySelector('[data-portal-language="ro"]')?.getAttribute('aria-checked') === 'true',
    null, { timeout: 180000 });
    await chooseLanguage('English');
    await page.waitForFunction(() => document.body.innerText.includes('Drop or select a (meta)data file'),
        null, { timeout: 180000 });
    console.log('[smoke-web-load-sav] Settings failure notification, retained preference, and reload persistence passed.');
}

async function verifyRoundtrip(page) {
    const errors = [];
    let reportFailure;
    const dialogFailure = new Promise(resolve => { reportFailure = resolve; });
    const reportDialog = async dialog => {
        errors.push(dialog.message());
        console.log(`[smoke-web-load-sav] Roundtrip dialog: ${dialog.message()}`);
        reportFailure(dialog.message());
        await dialog.dismiss();
    };
    page.on('dialog', reportDialog);
    const selectVariables = async () => {
        const variables = page.locator('.tree-ds-children > .tree__item > .tree__row').filter({ hasText: 'Variables' });
        if (!await variables.isVisible()) {
            await page.locator('.tree-indicator .tree__disclosure').click();
        }
        await variables.click();
        await page.locator('.vars-table__row[data-var-name="B8_trstplc"]').waitFor({ timeout: 30000 });
    };
    const input = page.locator('.vars-table__row[data-var-name="B8_trstplc"] [data-column="label"] input');
    const readData = () => page.evaluate(() => window.metadataPublisherCreatePortalAppClient()
        .invokeTypedMain('get-dataset-content', 1, 5, 1, 12));
    const before = await readData();
    if (!before?.ok || !before.data?.totalRowCount) throw new Error('Source observations are missing.');
    await selectVariables();
    console.log('[smoke-web-load-sav] Roundtrip variable editor ready.');
    const label = `WebR roundtrip România & <label> "quoted" ${Date.now()}`;
    await input.fill(label);
    // Keep the edit active until Save; the adapter must flush and await it.
    await page.evaluate(() => {
        Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    });
    const downloaded = Promise.race([
        page.waitForEvent('download', { timeout: 30000 }),
        dialogFailure.then(message => { throw new Error(`Save dialog: ${message}`); }),
    ]);
    await page.evaluate(() => document.getElementById('metadata-publisher-browser-save').click());
    console.log('[smoke-web-load-sav] Roundtrip Save requested with an active label edit.');
    const download = await downloaded;
    console.log('[smoke-web-load-sav] Roundtrip download started.');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-web-roundtrip-'));
    const saved = path.join(dir, 'roundtrip.xml');
    try {
        await download.saveAs(saved);
        await page.evaluate(() => {
            window.roundtripReloaded = false;
            const off = window.metadataPublisherCreatePortalAppClient().onMain('xmlcodebook', () => {
                window.roundtripReloaded = true;
                off();
            });
        });
        const chooserPromise = page.waitForEvent('filechooser', { timeout: 30000 });
        await page.getByRole('button', { name: 'File', exact: true }).click();
        await page.getByRole('menuitem', { name: /Load/ }).click();
        await (await chooserPromise).setFiles(saved);
        await page.waitForFunction(() => window.roundtripReloaded === true, null, { timeout: 120000 });
        await waitForLoadedTree(page);
        await selectVariables();
        try {
            await page.waitForFunction(expected => {
                const input = document.querySelector('.vars-table__row[data-var-name="B8_trstplc"] [data-column="label"] input');
                return input?.value === expected;
            }, label, { timeout: 30000 });
        } catch (error) {
            console.log('[smoke-web-load-sav] Reopen metadata diagnostics:', JSON.stringify(await page.evaluate(async () => {
                const client = window.metadataPublisherCreatePortalAppClient();
                const input = document.querySelector('.vars-table__row[data-var-name="B8_trstplc"] [data-column="label"] input');
                return { label: input?.value, active: document.activeElement?.outerHTML?.slice(0, 200),
                    language: await client.invokeTypedMain('get-document-language'),
                    metadata: await client.invokeTypedMain('get-variable-meta-batch', ['B8_trstplc']) };
            })));
            const xml = fs.readFileSync(saved, 'utf8');
            const pos = xml.indexOf('B8_trstplc');
            console.log('[smoke-web-load-sav] Saved label context:', xml.slice(pos, pos + 800));
            throw error;
        }
        const after = await readData();
        if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error('Dataset dimensions or sample observations changed on reopen.');
        console.log('[smoke-web-load-sav] Active label edit survived application Save, download, and reopen exactly.');
        console.log('[smoke-web-load-sav] Dataset dimensions and sample observations survived reopen.');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
        page.off('dialog', reportDialog);
    }
    if (errors.length) throw new Error(`Unexpected save/reopen dialogs: ${errors.join('; ')}`);
}

async function verifyFailedLoads(page) {
    const variables = page.locator('.tree-ds-children > .tree__item > .tree__row').filter({ hasText: 'Variables' });
    if (!await variables.isVisible()) await page.locator('.tree-indicator .tree__disclosure').click();
    await variables.click();
    const input = page.locator('.vars-table__row[data-var-name="B8_trstplc"] [data-column="label"] input');
    await input.waitFor({ timeout: 30000 });
    const column = await page.evaluate(async () => (await window.metadataPublisherCreatePortalAppClient()
        .invokeTypedMain('get-variable-names')).indexOf('B8_trstplc') + 1);
    const readCell = () => page.evaluate(column => window.metadataPublisherCreatePortalAppClient()
        .invokeTypedMain('get-dataset-content', 1, 1, column, 1), column);
    const beforeCell = await readCell();
    const value = String(beforeCell.data?.rows?.[0]?.[0]?.raw) === '7' ? '8' : '7';
    const update = await page.evaluate(value => window.metadataPublisherCreatePortalAppClient()
        .invokeTypedMain('update-dataset-cell', 1, 'B8_trstplc', value), value);
    if (!update?.ok) throw new Error(`Cell edit failed: ${update?.error}`);
    const label = `Unsaved failed-load România "quotes" ${Date.now()}`;
    await input.fill(label);
    await page.evaluate(async () => { await window.metadataPublisherFlushActiveEdit(); window.failedLoadPublished = 0;
        window.failedLoadOff = window.metadataPublisherCreatePortalAppClient().onMain('xmlcodebook', () => { window.failedLoadPublished++; }); });
    const before = await page.evaluate(async () => {
        const client = window.metadataPublisherCreatePortalAppClient();
        return { book: await client.invokeTypedMain('get-xmlcodebook'),
            languages: await client.invokeTypedMain('get-document-language'),
            data: await client.invokeTypedMain('get-dataset-content', 1, 5, 1, 12) };
    });
    let confirmations = 0; let errors = 0;
    const answer = async dialog => {
        if (dialog.type() === 'confirm') { confirmations++; await dialog.accept(); }
        else { errors++; console.log('[smoke-web-load-sav] Expected load failure:', dialog.message()); await dialog.dismiss(); }
    };
    page.on('dialog', answer);
    try {
        for (const [name, content] of [
            ['invalid-root.xml', 'This is not XML'],
            ['corrupt-data.xml', '<codeBook><fileDscr><notes ID="rawdata" subject="R serialized gzip">AAAA</notes></fileDscr></codeBook>'],
        ]) {
            const failure = page.waitForEvent('dialog', { predicate: dialog => dialog.type() === 'alert', timeout: 120000 });
            const chooser = page.waitForEvent('filechooser', { timeout: 30000 });
            await page.getByRole('button', { name: 'File', exact: true }).click();
            await page.getByRole('menuitem', { name: /Load/ }).click();
            await (await chooser).setFiles({ name, mimeType: 'text/xml', buffer: Buffer.from(content) });
            await failure;
            const after = await page.evaluate(async () => {
                const client = window.metadataPublisherCreatePortalAppClient();
                return { book: await client.invokeTypedMain('get-xmlcodebook'),
                    languages: await client.invokeTypedMain('get-document-language'),
                    data: await client.invokeTypedMain('get-dataset-content', 1, 5, 1, 12) };
            });
            if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error('Failed WebR load changed the previous document, language state or unsaved observations.');
            if (String((await readCell()).data?.rows?.[0]?.[0]?.raw) !== value) throw new Error('Failed WebR load lost the cell edit.');
            const meta = await page.evaluate(() => window.metadataPublisherCreatePortalAppClient()
                .invokeTypedMain('get-variable-meta-batch', ['B8_trstplc']));
            if (meta?.[0]?.label !== label) throw new Error('Failed WebR load lost the label edit.');
        }
        if (confirmations !== 2 || errors !== 2 || await page.evaluate(() => window.failedLoadPublished) !== 0) {
            throw new Error('Failed loads did not retain dirty state or published a replacement document.');
        }
    } finally { page.off('dialog', answer); await page.evaluate(() => window.failedLoadOff?.()); }
    console.log('[smoke-web-load-sav] Rejected XML and corrupt embedded data retained unsaved label/cell edits and document languages.');
}

async function verifySessionReset(page) {
    const variables = page.locator('.tree-ds-children > .tree__item > .tree__row').filter({ hasText: 'Variables' });
    if (!await variables.isVisible()) await page.locator('.tree-indicator .tree__disclosure').click();
    await variables.click();
    const input = page.locator('.vars-table__row[data-var-name="B8_trstplc"] [data-column="label"] input');
    await input.waitFor({ timeout: 30000 });
    const readData = () => page.evaluate(() => window.metadataPublisherCreatePortalAppClient()
        .invokeTypedMain('get-dataset-content', 1, 5, 1, 12));
    const before = await readData();
    const draft = `Cancelled WebR close România ${Date.now()}`;
    await input.fill(draft);
    const invoke = action => page.evaluate(action => {
        document.getElementById(`metadata-publisher-browser-${action}`).click();
    }, action);
    for (const action of ['close', 'new']) {
        const asked = page.waitForEvent('dialog', { timeout: 30000 });
        const clicking = invoke(action);
        const dialog = await asked;
        if (dialog.type() !== 'confirm' || dialog.message() !== 'Discard unsaved changes?') {
            await dialog.dismiss();
            throw new Error(`Unexpected ${action} dialog: ${dialog.message()}`);
        }
        await dialog.dismiss();
        await clicking;
        if (await input.inputValue() !== draft) throw new Error(`Cancelled ${action} lost the active draft.`);
        const meta = await page.evaluate(() => window.metadataPublisherCreatePortalAppClient()
            .invokeTypedMain('get-variable-meta-batch', ['B8_trstplc']));
        if (meta?.[0]?.label !== draft) throw new Error(`Cancelled ${action} lost the committed label.`);
        if (JSON.stringify(await readData()) !== JSON.stringify(before)) throw new Error(`Cancelled ${action} changed observations.`);
    }
    await page.evaluate(() => {
        window.sessionResetCompleted = false;
        const off = window.metadataPublisherCreatePortalAppClient().onMain('newDocument', () => {
            window.sessionResetCompleted = true; off();
        });
    });
    const asked = page.waitForEvent('dialog', { timeout: 30000 });
    const closing = invoke('close');
    await (await asked).accept();
    await closing;
    await page.waitForFunction(() => window.sessionResetCompleted, null, { timeout: 30000 });
    const empty = await readData();
    if (!empty?.ok || empty.data?.totalRowCount !== 0) throw new Error('WebR Close retained observations.');
    const language = await page.evaluate(() => window.metadataPublisherCreatePortalAppClient()
        .invokeTypedMain('get-document-language'));
    if (!Array.isArray(language?.languages) || language.languages.length !== 0 || language.selectedLanguage !== null) {
        throw new Error('WebR Close retained document languages or did not return language state.');
    }
    await page.evaluate(() => {
        window.sessionResetCompleted = false;
        const off = window.metadataPublisherCreatePortalAppClient().onMain('newDocument', () => {
            window.sessionResetCompleted = true; off();
        });
    });
    await invoke('new');
    await page.waitForFunction(() => window.sessionResetCompleted, null, { timeout: 30000 });
    const newBook = await page.evaluate(() => window.metadataPublisherCreatePortalAppClient()
        .invokeTypedMain('get-xmlcodebook'));
    if (newBook?.name !== 'codeBook' || newBook.children?.length !== 0) throw new Error('WebR New did not create a clean document.');
    const newData = await readData();
    if (!newData?.ok || newData.data?.totalRowCount !== 0) throw new Error('WebR New exposed old observations.');
    console.log('[smoke-web-load-sav] Close/New cancellation retained active draft and observations; accepted reset cleared data and languages.');
}

(async () => {
    const fixturePath = resolveFixturePath();
    const { chromium } = resolvePlaywright();

    await runBuild();
    const server = await startServer();
    let browser;
    let logs = [];

    try {
        browser = await chromium.launch({
            headless: process.env.MP_PLAYWRIGHT_HEADLESS === "1",
            slowMo: Number(process.env.MP_PLAYWRIGHT_SLOWMO || "80"),
        });
        const context = await browser.newContext();
        const page = await context.newPage();
        page.on("console", (message) => logs.push(`${message.type()}: ${message.text()}`));
        page.on("pageerror", (error) => logs.push(`pageerror: ${error.message}`));

        await page.goto(`${server.url}/?smoke=${Date.now()}`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("#metadata-publisher-web-menu", { timeout: 30000 });
        await page.waitForFunction(() => {
            const body = document.body.innerText || "";
            return body.includes("Drop or select a (meta)data file") &&
                !body.includes("Failed to initialize WebR");
        }, null, { timeout: 180000 });

        await verifySettings(page);
        const fileChooserPromise = page.waitForEvent("filechooser", { timeout: 30000 });
        await page.getByRole("button", { name: "File" }).click();
        await page.getByRole("menuitem", { name: /Load/ }).click();
        const chooser = await fileChooserPromise;
        await chooser.setFiles(fixturePath);
        const selectedInputFile = await page.evaluate(() => (
            document.querySelector("#metadata-publisher-browser-file-input")?.files?.[0]?.name || ""
        ));
        console.log(`[smoke-web-load-sav] Selected ${selectedInputFile || "(no file reported by input)"}`);

        await waitForLoadedTree(page);

        const state = await page.evaluate(() => ({
            treeText: document.querySelector(".tree-wrapper")?.textContent?.trim().slice(0, 500) || "",
            bodyText: document.body.innerText.slice(0, 800),
        }));

        if (!state.treeText) {
            throw new Error(`Tree did not render after loading ${fixturePath}`);
        }

        console.log(`[smoke-web-load-sav] Loaded ${fixturePath}`);
        console.log(`[smoke-web-load-sav] Tree: ${state.treeText.replace(/\s+/g, " ").slice(0, 300)}`);
        await verifyTranslation(page);
        await verifyFailedLoads(page);
        await verifyRoundtrip(page);
        await page.locator('[data-main-tree-view="preact"] > .tree__item > .tree__row').first().click();
        await verifyPickerModal(page);
        await verifySessionReset(page);
        if (logs.some(entry => entry.startsWith('pageerror:'))) {
            throw new Error('Browser reported an uncaught application error.');
        }
        if (process.env.MP_WEB_SMOKE_LOGS === "1") {
            console.log("[smoke-web-load-sav] Browser logs:");
            console.log(logs.join("\n"));
        }
    } catch (error) {
        console.error("[smoke-web-load-sav] Failed.");
        try {
            const pages = browser ? browser.contexts().flatMap((context) => context.pages()) : [];
            const page = pages[0];
            if (page) {
                console.error("[smoke-web-load-sav] Page state:");
                console.error(JSON.stringify(await readPageState(page), null, 2));
            }
        } catch (stateError) {
            console.error("[smoke-web-load-sav] Failed to read page state:", stateError);
        }
        console.error("[smoke-web-load-sav] Browser logs:");
        console.error(logs.slice(-80).join("\n"));
        console.error(error);
        throw error;
    } finally {
        if (browser) await browser.close();
        server.child.kill();
    }
})().catch(() => {
    process.exit(1);
});
