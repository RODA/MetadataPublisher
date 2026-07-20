"use strict";

const fs = require("fs");
const path = require("path");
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
        await verifyPickerModal(page);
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
