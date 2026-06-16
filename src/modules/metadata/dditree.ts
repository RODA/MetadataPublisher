import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { getHostUserDataDir, isHostPackaged } from '../../host/electron/appEnvironment';
import { R_LIBRARY_PAYLOAD_REQUIRED_FILES, resolveBundledRDir } from '../appPaths';
import type { DDIBundle, JsonValue } from './dditree.types';

export type { JsonPrimitive, JsonValue, DDIBundle } from './dditree.types';

type Meta = {
    signature: string;
    createdAt: string;
};

const REQUIRED_BUNDLE_FILES = ['tree.json', 'elements.json', 'meta.json'];

function hasBundleFiles(dir: string): boolean {
    try {
        return REQUIRED_BUNDLE_FILES.every((name) => fs.existsSync(path.join(dir, name)));
    } catch {
        return false;
    }
}

function shippedDir(): string | null {
    const resourcesPath = (process as any).resourcesPath as string | undefined;
    const candidates = [
        path.resolve(__dirname, '../../../src/library/renderer/tree/json'),
        path.resolve(__dirname, '../../src/library/renderer/tree/json'),
        path.resolve(__dirname, '../src/library/renderer/tree/json'),
        path.resolve(process.cwd(), 'src/library/renderer/tree/json'),
        resourcesPath ? path.resolve(resourcesPath, 'app.asar', 'src/library/renderer/tree/json') : '',
        resourcesPath ? path.resolve(resourcesPath, 'src/library/renderer/tree/json') : '',
    ].filter(Boolean) as string[];

    for (const candidate of candidates) {
        if (hasBundleFiles(candidate)) return candidate;
    }
    return null;
}

function cacheDir() {
    // Bump cache version to ensure new bundle format (tree + elements)
    return path.join(getHostUserDataDir(), 'ddiTreeCache', 'v2');
}

function treePath() {
    return path.join(cacheDir(), 'tree.json');
}

function metaPath() {
    return path.join(cacheDir(), 'meta.json');
}

function elementsPath() {
    return path.join(cacheDir(), 'elements.json');
}

function globalAttributesPath() {
    return path.join(cacheDir(), 'global_attributes.json');
}

export function computeSignature(): string {
    const hash = crypto.createHash('sha256');
    // Rebuild tree only when the bundled R package payload that produces the DDI tree changes.
    try {
        const libraryDir = isHostPackaged()
            ? resolveBundledRDir({
                fromDir: __dirname,
                allowAsar: true,
                requiredFiles: R_LIBRARY_PAYLOAD_REQUIRED_FILES,
            })
            : path.join(__dirname, '../src/library/R');
        // const libraryDir = path.join(__dirname, '../src/library/R');
        const pkgData = fs.readFileSync(path.join(libraryDir, 'library.data.gz'));
        hash.update(pkgData);
        const pkgMeta = fs.readFileSync(path.join(libraryDir, 'library.js.metadata'));
        hash.update(pkgMeta);
    } catch {}

    return hash.digest('hex');
}

function loadFromDir(baseDir: string, expectedSig: string, enforceSig: boolean): JsonValue | DDIBundle | null {
    try {
        const mpath = path.join(baseDir, 'meta.json');
        const tpath = path.join(baseDir, 'tree.json');
        const epath = path.join(baseDir, 'elements.json');
        const gpath = path.join(baseDir, 'global_attributes.json');

        const metaRaw = fs.readFileSync(mpath, 'utf8');
        const meta = JSON.parse(metaRaw) as Meta;
        if (enforceSig && meta.signature !== expectedSig) return null;
        const rawTree = fs.readFileSync(tpath, 'utf8');
        const parsedTree = JSON.parse(rawTree) as JsonValue;
        // If elements.json exists, return a bundle
        try {
            const eraw = fs.readFileSync(epath, 'utf8');
            const elements = JSON.parse(eraw) as JsonValue;
            let globalAttributes: JsonValue | undefined;
            try {
                const graw = fs.readFileSync(gpath, 'utf8');
                globalAttributes = JSON.parse(graw) as JsonValue;
            } catch {
                // optional file; ignore if missing for backward compatibility
            }
            // try {
            //     console.log(`[DDITreeCache] Loaded cached tree+elements${globalAttributes ? '+global_attributes' : ''} from: ${cacheDir()}`);
            // } catch {}
            return { tree: parsedTree, elements, global_attributes: globalAttributes } as DDIBundle;
        } catch {
            // no elements file – return only tree for backward compatibility
        }
        // try { console.log(`[DDITreeCache] Loaded cached tree from: ${treePath()}`); } catch {}
        return parsedTree;
    } catch {
        return null;
    }
}

function loadFromCache(expectedSig: string): JsonValue | DDIBundle | null {
    return loadFromDir(cacheDir(), expectedSig, true);
}

function loadFromShipped(expectedSig: string, enforceSig: boolean): JsonValue | DDIBundle | null {
    const dir = shippedDir();
    if (!dir) return null;
    return loadFromDir(dir, expectedSig, enforceSig);
}

function saveToCache(sig: string, payload: JsonValue | DDIBundle) {
    try {
        fs.mkdirSync(cacheDir(), { recursive: true });
        if (isBundle(payload)) {
            const bundle = payload as DDIBundle;
            fs.writeFileSync(treePath(), JSON.stringify(bundle.tree), 'utf8');
            fs.writeFileSync(elementsPath(), JSON.stringify(bundle.elements), 'utf8');
            if (bundle.global_attributes !== undefined) {
                fs.writeFileSync(globalAttributesPath(), JSON.stringify(bundle.global_attributes), 'utf8');
            }
        } else {
            fs.writeFileSync(treePath(), JSON.stringify(payload as JsonValue), 'utf8');
            // Best-effort: if an old elements.json exists, leave it as-is
        }
        const meta: Meta = { signature: sig, createdAt: new Date().toISOString() };
        fs.writeFileSync(metaPath(), JSON.stringify(meta, null, 2), 'utf8');
        // try {
        //     if (isBundle(payload)) {
        //         console.log(`[DDITreeCache] Saved tree to: ${treePath()}`);
        //         console.log(`[DDITreeCache] Saved elements to: ${elementsPath()}`);
        //         try {
        //             if ((payload as DDIBundle).global_attributes !== undefined) {
        //                 console.log(`[DDITreeCache] Saved global_attributes to: ${globalAttributesPath()}`);
        //             }
        //         } catch {}
        //     } else {
        //         console.log(`[DDITreeCache] Saved tree to: ${treePath()}`);
        //     }
        //     console.log(`[DDITreeCache] Wrote metadata to: ${metaPath()}`);
        // } catch {}
    } catch {
        // best-effort: ignore write failures
    }
}

function saveToShipped(sig: string, payload: JsonValue | DDIBundle) {
    const dir = shippedDir();
    if (!dir) return;
    try {
        fs.mkdirSync(dir, { recursive: true });
        if (isBundle(payload)) {
            const bundle = payload as DDIBundle;
            fs.writeFileSync(path.join(dir, 'tree.json'), JSON.stringify(bundle.tree), 'utf8');
            fs.writeFileSync(path.join(dir, 'elements.json'), JSON.stringify(bundle.elements), 'utf8');
            if (bundle.global_attributes !== undefined) {
                fs.writeFileSync(path.join(dir, 'global_attributes.json'), JSON.stringify(bundle.global_attributes), 'utf8');
            }
        } else {
            fs.writeFileSync(path.join(dir, 'tree.json'), JSON.stringify(payload as JsonValue), 'utf8');
        }
        const meta: Meta = { signature: sig, createdAt: new Date().toISOString() };
        fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
    } catch {
        // best-effort: ignore write failures
    }
}

function isBundle(v: unknown): v is DDIBundle {
    return !!v && typeof v === 'object' && 'tree' in (v as any) && 'elements' in (v as any);
}

export async function getOrBuildDDITree(buildFn: () => Promise<JsonValue | DDIBundle>): Promise<JsonValue | DDIBundle> {
    const sig = computeSignature();
    const development = process.env.NODE_ENV === 'development';

    // Production: prefer shipped bundle (signature not enforced).
    if (!development) {
        const shipped = loadFromShipped(sig, false);
        if (shipped) return shipped;
        const cached = loadFromCache(sig);
        if (cached) return cached;
        const fresh = await buildFn();
        saveToCache(sig, fresh);
        return fresh;
    }

    // Development: keep shipped bundle up to date by signature.
    const shipped = loadFromShipped(sig, true);
    if (shipped) return shipped;
    const fresh = await buildFn();
    saveToShipped(sig, fresh);
    return fresh;
}
