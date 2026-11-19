/** Exports complete codebooks by combining metadata XML with optional dataset payloads. */

import * as fs from 'fs';
import * as path from 'path';
import { writeStreamToPathAtomic } from '../../storage/atomicStreamFile';
import type { Backend } from '../../backend';
import type { GetDDIElement } from '../codebook.types';
import {
    findCodebookRoot,
    toNodeRecord,
    getTopSectionsFromCodebook,
    serializeJsonNodeToXml,
    prepareBaseExportPath,
    serializeJsonNodeToXmlChunks,
} from './exportPipeline';
import {
    ensureForeignDescriptorsInCodebookTree,
    readDatasetDimensions,
} from './descriptorScaffold';
import {
    buildForeignFragmentDataDscrRows,
    buildIndexedDataDscrRows,
} from './dataDscrExport';
import { dataDscrVariableChunks, dataDscrXmlChunksFromPayload } from './dataDscrWriter';
import { createBase64EncodeStream } from './base64Streams';
import {
    asyncXmlChunksToReadableStream,
    spliceTopLevelXmlSections,
    type XmlSectionReplacement,
} from './xmlSectionStream';
import type { VarXmlIndex } from '../fragments/varXmlIndex';
import type { VarOverride } from '../fragments/shadowXml';
import { recoverPendingDataset } from '../runtime/datasetCheckpoint';
import {
    getEmbeddedDatasetB64Command,
    getEmbeddedDatasetB64Request,
    type MetadataRCommand,
} from '../runtime/rCommands';

export const writeReadableStreamToPathAtomic = (stream: ReadableStream<BlobPart>, outPath: string): Promise<void> =>
    writeStreamToPathAtomic(stream, outPath, fs);

type ExportDeps = {
    appVersion: string;
    getDdiElement: GetDDIElement;
    getLoadedCodebook: () => unknown;
    getSourcePath: () => string | null;
    getShadowPath: () => string | null;
    getIndex: () => VarXmlIndex | null;
    getOverrides: () => Map<string, VarOverride>;
    getPreferredVarOrder: () => string[];
    isVariableOrderEdited?: () => boolean;
    getFragmentCache: () => Map<string, { xml: string; prefix?: string }>;
    getFragmentStoreDir: () => string | null;
    isCodebookDirty: () => boolean;
    isDataDscrTouched: () => boolean;
    varFragFileName: (name: string) => string;
    setVarXmlFragment: (name: string, xml: string, prefix?: string) => void;
    persistVarFragmentAndOrder: (name: string, xml: string) => Promise<void>;
    setVarFragmentOrderAndPersist: (order: string[]) => Promise<void>;
    listVariableNames: (backend: Backend) => Promise<string[]>;
    getVariableMetadataBatch: (backend: Backend, names: string[]) => Promise<unknown[]>;
    runMetadataCommandOrRecoverLoadedDataset: (
        backend: Backend,
        request: MetadataRCommand,
        fallbackCommand: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
    runOrRecoverLoadedDataset: (
        backend: Backend,
        cmd: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
    runCommand: (
        backend: Backend,
        cmd: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
};

const nodeFileTextChunks = async function* (filePath: string): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    const stream = fs.createReadStream(filePath);
    for await (const chunk of stream) {
        yield decoder.decode(chunk as Uint8Array, { stream: true });
    }
    const tail = decoder.decode();
    if (tail) yield tail;
};

const iterableTextChunks = async function* (chunks: Iterable<string>): AsyncGenerator<string> {
    yield* chunks;
};

const stringReplacement = (xml: string): XmlSectionReplacement => {
    return function* () {
        yield xml;
    };
};

const openFileDscrForEmbeddedNote = (xml: string): {
    beforeClose: string;
    prefix: string;
    indent: string;
} | null => {
    const close = /<\/([A-Za-z0-9_.-]+:)?fileDscr\s*>/i.exec(xml);
    if (close && typeof close.index === 'number') {
        const lineStart = xml.lastIndexOf('\n', Math.max(0, close.index - 1)) + 1;
        const indent = xml.slice(lineStart, close.index).match(/^[ \t]*/)?.[0] || '  ';
        return {
            beforeClose: xml.slice(0, close.index).trimEnd(),
            prefix: close[1] || '',
            indent,
        };
    }

    const selfClosing = /<([A-Za-z0-9_.-]+:)?fileDscr\b([^>]*)\/\s*>/i.exec(xml);
    if (!selfClosing || typeof selfClosing.index !== 'number') return null;
    const lineStart = xml.lastIndexOf('\n', Math.max(0, selfClosing.index - 1)) + 1;
    const indent = xml.slice(lineStart, selfClosing.index).match(/^[ \t]*/)?.[0] || '  ';
    const openTag = selfClosing[0].replace(/\/\s*>$/, '>');
    return {
        beforeClose: `${xml.slice(0, selfClosing.index)}${openTag}`.trimEnd(),
        prefix: selfClosing[1] || '',
        indent,
    };
};

const fileDscrReplacement = (xml: string, embeddedB64: string): XmlSectionReplacement => {
    return function* () {
        const parts = openFileDscrForEmbeddedNote(xml);
        if (!parts) {
            yield xml;
            return;
        }

        yield `${parts.beforeClose}\n${parts.indent}  <${parts.prefix}notes ID="rawdata" subject="R dataset, serialized gzip" level="file">\n${parts.indent}    `;
        const payload = embeddedB64.replace(/\s+/g, '');
        const chunkSize = 64 * 1024;
        for (let offset = 0; offset < payload.length; offset += chunkSize) {
            yield payload.slice(offset, offset + chunkSize);
        }
        yield `\n${parts.indent}  </${parts.prefix}notes>\n${parts.indent}</${parts.prefix}fileDscr>`;
    };
};

const fileDscrBinaryReplacement = (
    xml: string,
    stream: ReadableStream<Uint8Array>
): XmlSectionReplacement => {
    return async function* () {
        const encoded = stream.pipeThrough(createBase64EncodeStream());
        const reader = encoded.getReader();
        let completed = false;
        try {
            const first = await reader.read();
            if (first.done) {
                completed = true;
                yield xml;
                return;
            }

            const parts = openFileDscrForEmbeddedNote(xml);
            if (!parts) {
                await reader.cancel();
                completed = true;
                yield xml;
                return;
            }
            yield `${parts.beforeClose}\n${parts.indent}  <${parts.prefix}notes ID="rawdata" subject="R dataset, serialized gzip" level="file">\n${parts.indent}    `;
            yield first.value;
            while (true) {
                const next = await reader.read();
                if (next.done) {
                    completed = true;
                    break;
                }
                yield next.value;
            }
            yield `\n${parts.indent}  </${parts.prefix}notes>\n${parts.indent}</${parts.prefix}fileDscr>`;
        } finally {
            if (!completed) {
                try { await reader.cancel(); } catch {}
            }
            reader.releaseLock();
        }
    };
};

const getEmbeddedDatasetReplacement = async (
    backend: Backend,
    deps: ExportDeps,
    fileDscrXml: string
): Promise<{ ok: true; replacement: XmlSectionReplacement | null } | { ok: false; error: string }> => {
    await recoverPendingDataset(backend);
    if (backend.capabilities?.supportsBinaryPayloads && backend.getEmbeddedDataset) {
        const binary = await backend.getEmbeddedDataset();
        if (!binary.ok) {
            return {
                ok: false,
                error: binary.error || 'embedded-dataset-export-failed',
            };
        }
        return {
            ok: true,
            replacement: fileDscrBinaryReplacement(fileDscrXml, binary.stream),
        };
    }

    try {
        const embedded = await deps.runMetadataCommandOrRecoverLoadedDataset(
            backend,
            getEmbeddedDatasetB64Request(),
            getEmbeddedDatasetB64Command()
        );
        if (typeof embedded === 'string' && embedded.trim()) {
            return {
                ok: true,
                replacement: fileDscrReplacement(fileDscrXml, embedded),
            };
        }
        return {
            ok: true,
            replacement: null,
        };
    } catch (error) {
        return {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
        };
    }
};

const descriptorReplacements = async (book: unknown, backend: Backend, deps: ExportDeps) => {
    const replacements = new Map<string, XmlSectionReplacement | XmlSectionReplacement[]>();
    for (const section of ['docDscr', 'stdyDscr', 'fileDscr', 'otherMat']) {
        const nodes = getTopSectionsFromCodebook(book, section);
        const datasetIndex = Math.max(0, nodes.findIndex(node => node.hasEmbeddedDataset));
        const items: XmlSectionReplacement[] = [];
        for (const [index, node] of nodes.entries()) {
            const xml = serializeJsonNodeToXml(node, 1);
            if (section === 'fileDscr' && index === datasetIndex) {
                const embedded = await getEmbeddedDatasetReplacement(backend, deps, xml);
                if (!embedded.ok) return embedded;
                items.push(embedded.replacement ?? stringReplacement(xml));
            } else {
                items.push(stringReplacement(xml));
            }
        }
        replacements.set(section, items);
    }
    return { ok: true as const, replacements };
};

const buildSourceDdiXmlStream = async (
    backend: Backend,
    deps: ExportDeps
): Promise<{ ok: true; stream: ReadableStream<BlobPart> } | { ok: false; error: string } | null> => {
    const sourcePath = deps.getSourcePath();
    const sourceExt = path.extname(sourcePath || '').toLowerCase();
    const index = deps.getIndex();
    if (sourcePath && sourceExt !== '.xml') return null;

    const prepared = await prepareBaseExportPath({
        sourcePath,
        shadowPath: deps.getShadowPath(),
        isForeignSource: false,
        index,
        overrides: deps.getOverrides(),
    });
    if (!prepared.ok) return prepared;
    const book = findCodebookRoot(deps.getLoadedCodebook());
    if (!book) return { ok: false, error: 'missing-codebook' };
    let indexedVariables;
    const editedOrder = deps.isVariableOrderEdited?.() ?? false;
    let variableSection: XmlSectionReplacement | undefined;
    if (index && (deps.isDataDscrTouched() || editedOrder || deps.getOverrides().size > 0)) {
        const builtRows = await buildIndexedDataDscrRows({
            index,
            overrides: deps.getOverrides(),
            preferredOrder: deps.getPreferredVarOrder(),
            exactOrder: editedOrder,
            fragmentCache: deps.getFragmentCache(),
            fragmentStoreDir: deps.getFragmentStoreDir(),
            varFragFileName: deps.varFragFileName,
            setVarXmlFragment: deps.setVarXmlFragment,
            persistVarFragmentAndOrder: deps.persistVarFragmentAndOrder,
            setVarFragmentOrderAndPersist: deps.setVarFragmentOrderAndPersist,
        });
        if (!builtRows.ok) return { ok: false, error: builtRows.error };
        indexedVariables = {
            retainedNames: new Set(builtRows.rows.filter(row => index.vars.has(row.name)).map(row => row.name)),
            fragments: (function* () {
                for (const row of builtRows.rows) {
                    for (const xml of dataDscrVariableChunks({ vars: [row] })) {
                        yield { xml, added: !index.vars.has(row.name) };
                    }
                }
            })(),
        };
        if (builtRows.rows.length) variableSection = () => dataDscrXmlChunksFromPayload({ vars: builtRows.rows });
    }

    const descriptors = await descriptorReplacements(book, backend, deps);
    if (!descriptors.ok) return descriptors;
    if (variableSection) descriptors.replacements.set('dataDscr', variableSection);
    const chunks = spliceTopLevelXmlSections({
        chunks: prepared.path ? nodeFileTextChunks(prepared.path) : iterableTextChunks(serializeJsonNodeToXmlChunks(book)),
        replacements: descriptors.replacements,
        indexedVariables,
        rootAttributes: toNodeRecord(book.attributes) ?? toNodeRecord(book.attrs) ?? {},
        order: ['docDscr', 'stdyDscr', 'fileDscr', 'dataDscr', 'otherMat'],
    });
    return {
        ok: true,
        stream: asyncXmlChunksToReadableStream(chunks),
    };
};

const buildForeignDdiXmlStream = async (
    backend: Backend,
    deps: ExportDeps
): Promise<{ ok: true; stream: ReadableStream<BlobPart> } | { ok: false; error: string } | null> => {
    const sourcePath = deps.getSourcePath();
    const sourceExt = path.extname(sourcePath || '').toLowerCase();
    if (!sourcePath || sourceExt === '.xml') return null;

    const builtRows = await buildForeignFragmentDataDscrRows({
        backend,
        listVariableNames: deps.isVariableOrderEdited?.() ? async () => deps.getPreferredVarOrder() : deps.listVariableNames,
        getVariableMetadataBatch: deps.getVariableMetadataBatch,
        overrides: deps.getOverrides(),
        fragmentCache: deps.getFragmentCache(),
        fragmentStoreDir: deps.getFragmentStoreDir(),
        varFragFileName: deps.varFragFileName,
        setVarXmlFragment: deps.setVarXmlFragment,
        persistVarFragmentAndOrder: deps.persistVarFragmentAndOrder,
    });
    if (!builtRows.complete || !builtRows.rows.length) {
        return { ok: false, error: 'foreign-fragment-store-incomplete' };
    }

    const loadedCodebook = deps.getLoadedCodebook();
    if (!loadedCodebook || typeof loadedCodebook !== 'object') {
        return { ok: false, error: 'missing-codebook' };
    }
    const exportTree = structuredClone(loadedCodebook) as Parameters<typeof ensureForeignDescriptorsInCodebookTree>[0];
    const dimensions = await readDatasetDimensions(backend, { runCommand: deps.runCommand });
    ensureForeignDescriptorsInCodebookTree(exportTree, {
        sourcePath,
        caseQnty: dimensions.caseQnty,
        varQnty: dimensions.varQnty,
        softwareVersion: deps.appVersion,
        getDdiElement: deps.getDdiElement,
    });

    const descriptors = await descriptorReplacements(exportTree, backend, deps);
    if (!descriptors.ok) return descriptors;
    descriptors.replacements.set('dataDscr', () => dataDscrXmlChunksFromPayload({ vars: builtRows.rows }));
    const chunks = spliceTopLevelXmlSections({
        chunks: iterableTextChunks(serializeJsonNodeToXmlChunks(exportTree)),
        replacements: descriptors.replacements,
        order: ['docDscr', 'stdyDscr', 'fileDscr', 'dataDscr', 'otherMat'],
    });
    return {
        ok: true,
        stream: asyncXmlChunksToReadableStream(chunks),
    };
};

const readBlobPartStreamText = async (stream: ReadableStream<BlobPart>): Promise<string> => {
    const reader = stream.getReader();
    const chunks: string[] = [];
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            const value = next.value;
            if (typeof value === 'string') {
                chunks.push(value);
            } else if (value instanceof Blob) {
                chunks.push(await value.text());
            } else if (value instanceof ArrayBuffer) {
                chunks.push(new TextDecoder().decode(value));
            } else if (ArrayBuffer.isView(value)) {
                chunks.push(new TextDecoder().decode(value));
            } else {
                chunks.push(String(value));
            }
        }
    } finally {
        reader.releaseLock();
    }
    return chunks.join('');
};

export const buildDdiXmlForExportWithDeps = async (
    backend: Backend,
    deps: ExportDeps
) => {
    const built = await buildDdiXmlStreamForExportWithDeps(backend, deps);
    if (!built.ok) return built;
    return { ok: true as const, xml: await readBlobPartStreamText(built.stream) };
};

export const buildDdiXmlStreamForExportWithDeps = async (backend: Backend, deps: ExportDeps) => {
    const result = await buildSourceDdiXmlStream(backend, deps) ?? await buildForeignDdiXmlStream(backend, deps);
    return result ?? { ok: false as const, error: 'missing-source' };
};

export const exportDdiXmlToPathWithDeps = async (
    backend: Backend,
    outPath: string,
    deps: ExportDeps
) => {
    if (!outPath) return { ok: false as const, error: 'no-target' };

    const built = await buildDdiXmlStreamForExportWithDeps(backend, deps);
    if (!built.ok) return built;

    await writeReadableStreamToPathAtomic(built.stream, outPath);
    return { ok: true as const };
};
