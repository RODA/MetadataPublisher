/** Exports complete codebooks by combining metadata XML with optional dataset payloads. */

import * as fs from 'fs';
import * as path from 'path';
import type { Backend } from '../../backend';
import type { GetDDIElement } from '../codebook.types';
import { upsertEmbeddedDatasetNoteInXml } from './embeddedDatasetXml';
import {
    getTopSectionXmlFromCodebook,
    patchCodebookTopSectionsFromState,
    prepareBaseExportPath,
    readBaseExportXml,
    replaceCodebookTopSection,
    sanitizeExportXml,
    serializeJsonNodeToXmlChunks,
} from './exportPipeline';
import {
    ensureForeignDescriptorsInCodebookTree,
    readDatasetDimensions,
} from './descriptorScaffold';
import {
    buildForeignFragmentDataDscrRows,
    buildIndexedDataDscrRows,
    writeDataDscrRowsToXml,
} from './dataDscrExport';
import { dataDscrXmlChunksFromPayload } from './dataDscrWriter';
import { createBase64EncodeStream } from './base64Streams';
import {
    asyncXmlChunksToReadableStream,
    spliceTopLevelXmlSections,
    type XmlSectionReplacement,
} from './xmlSectionStream';
import type { VarXmlIndex } from '../fragments/varXmlIndex';
import type { VarOverride } from '../fragments/shadowXml';
import {
    getEmbeddedDatasetB64Command,
    getEmbeddedDatasetB64Request,
    type MetadataRCommand,
} from '../runtime/rCommands';

type ExportDeps = {
    appVersion: string;
    getDdiElement: GetDDIElement;
    getLoadedCodebook: () => unknown;
    getSourcePath: () => string | null;
    getShadowPath: () => string | null;
    getIndex: () => VarXmlIndex | null;
    getOverrides: () => Map<string, VarOverride>;
    getPreferredVarOrder: () => string[];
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

export const xmlTextToReadableStream = (xml: string): ReadableStream<BlobPart> => {
    const chunkSize = 64 * 1024;
    return new ReadableStream<BlobPart>({
        start(controller) {
            for (let offset = 0; offset < xml.length; offset += chunkSize) {
                controller.enqueue(xml.slice(offset, offset + chunkSize));
            }
            controller.close();
        },
    });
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

const buildSourceDdiXmlStream = async (
    backend: Backend,
    deps: ExportDeps
): Promise<{ ok: true; stream: ReadableStream<BlobPart> } | { ok: false; error: string } | null> => {
    const sourcePath = deps.getSourcePath();
    const sourceExt = path.extname(sourcePath || '').toLowerCase();
    const index = deps.getIndex();
    if (!sourcePath || sourceExt !== '.xml') return null;

    const prepared = await prepareBaseExportPath({
        sourcePath,
        shadowPath: deps.getShadowPath(),
        isForeignSource: false,
        index,
        overrides: deps.getOverrides(),
    });
    if (!prepared.ok) return prepared;
    if (!prepared.path) return { ok: false, error: 'missing-source' };

    const replacements = new Map<string, XmlSectionReplacement>();
    for (const section of ['docDscr', 'stdyDscr', 'fileDscr', 'otherMat']) {
        const sectionXml = getTopSectionXmlFromCodebook(deps.getLoadedCodebook(), section);
        if (sectionXml?.trim()) replacements.set(section, stringReplacement(sectionXml));
    }
    if (index) {
        const builtRows = await buildIndexedDataDscrRows({
            index,
            overrides: deps.getOverrides(),
            preferredOrder: deps.getPreferredVarOrder(),
            fragmentCache: deps.getFragmentCache(),
            fragmentStoreDir: deps.getFragmentStoreDir(),
            varFragFileName: deps.varFragFileName,
            setVarXmlFragment: deps.setVarXmlFragment,
            persistVarFragmentAndOrder: deps.persistVarFragmentAndOrder,
            setVarFragmentOrderAndPersist: deps.setVarFragmentOrderAndPersist,
        });
        if (!builtRows.ok) return { ok: false, error: builtRows.error };
        replacements.set('dataDscr', () => dataDscrXmlChunksFromPayload({ vars: builtRows.rows }));
    }

    const fileDscrXml = getTopSectionXmlFromCodebook(deps.getLoadedCodebook(), 'fileDscr');
    if (fileDscrXml?.trim()) {
        const embeddedReplacement = await getEmbeddedDatasetReplacement(backend, deps, fileDscrXml);
        if (!embeddedReplacement.ok) return embeddedReplacement;
        if (embeddedReplacement.replacement) replacements.set('fileDscr', embeddedReplacement.replacement);
    }

    const chunks = spliceTopLevelXmlSections({
        chunks: nodeFileTextChunks(prepared.path),
        replacements,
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
        listVariableNames: deps.listVariableNames,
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

    const replacements = new Map<string, XmlSectionReplacement>();
    replacements.set('dataDscr', () => dataDscrXmlChunksFromPayload({ vars: builtRows.rows }));
    const fileDscrXml = getTopSectionXmlFromCodebook(exportTree, 'fileDscr');
    if (fileDscrXml?.trim()) {
        const embeddedReplacement = await getEmbeddedDatasetReplacement(backend, deps, fileDscrXml);
        if (!embeddedReplacement.ok) return embeddedReplacement;
        if (embeddedReplacement.replacement) replacements.set('fileDscr', embeddedReplacement.replacement);
    }

    const chunks = spliceTopLevelXmlSections({
        chunks: iterableTextChunks(serializeJsonNodeToXmlChunks(exportTree)),
        replacements,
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

const writeStreamChunk = async (writer: fs.WriteStream, value: BlobPart): Promise<void> => {
    let chunk: string | Uint8Array;
    if (typeof value === 'string') {
        chunk = value;
    } else if (value instanceof Blob) {
        chunk = new Uint8Array(await value.arrayBuffer());
    } else if (value instanceof ArrayBuffer) {
        chunk = new Uint8Array(value);
    } else if (ArrayBuffer.isView(value)) {
        chunk = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    } else {
        chunk = String(value);
    }

    await new Promise<void>((resolve, reject) => {
        writer.write(chunk, (error) => error ? reject(error) : resolve());
    });
};

const destroyWriteStreamAndWait = async (writer: fs.WriteStream): Promise<void> => {
    if (writer.closed) return;

    await new Promise<void>((resolve) => {
        writer.once('close', () => resolve());
        if (!writer.destroyed) {
            writer.destroy();
        }
    });
};

const atomicTempPathFor = (outPath: string): string => {
    const dir = path.dirname(outPath);
    const base = path.basename(outPath);
    const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return path.join(dir, `.${base}.${suffix}.tmp`);
};

export const writeReadableStreamToPathAtomic = async (
    stream: ReadableStream<BlobPart>,
    outPath: string
): Promise<void> => {
    const tmpPath = atomicTempPathFor(outPath);
    const reader = stream.getReader();
    const writer = fs.createWriteStream(tmpPath, { flags: 'wx' });
    let writerError: Error | null = null;
    const onWriterError = (error: Error) => {
        writerError = error;
    };
    writer.on('error', onWriterError);
    let completed = false;
    try {
        while (true) {
            if (writerError) throw writerError;
            const next = await reader.read();
            if (next.done) break;
            if (writerError) throw writerError;
            await writeStreamChunk(writer, next.value);
            if (writerError) throw writerError;
        }
        if (writerError) throw writerError;
        await new Promise<void>((resolve, reject) => {
            writer.end((error?: Error | null) => error ? reject(error) : resolve());
        });
        if (writerError) throw writerError;
        await fs.promises.rename(tmpPath, outPath);
        completed = true;
    } finally {
        if (!completed) {
            try { await reader.cancel(); } catch {}
            await destroyWriteStreamAndWait(writer);
            try { await fs.promises.unlink(tmpPath); } catch {}
        }
        writer.off('error', onWriterError);
        reader.releaseLock();
    }
};

export const buildDdiXmlForExportWithDeps = async (
    backend: Backend,
    deps: ExportDeps
) => {
    const sourcePath = deps.getSourcePath();
    const shadowPath = deps.getShadowPath();
    const index = deps.getIndex();
    const overrides = deps.getOverrides();

    const sourceExt = path.extname(sourcePath || '').toLowerCase();
    const isForeignSource = !!sourcePath && sourceExt !== '.xml';

    if (isForeignSource) {
        const streamed = await buildForeignDdiXmlStream(backend, deps);
        if (!streamed) return { ok: false as const, error: 'foreign-fragment-store-incomplete' };
        if (!streamed.ok) return streamed;
        return { ok: true as const, xml: await readBlobPartStreamText(streamed.stream) };
    }

    const baseXml = await readBaseExportXml({
        sourcePath,
        shadowPath,
        isForeignSource,
        loadedCodebook: deps.getLoadedCodebook(),
        index,
        overrides,
    });
    if (!baseXml.ok) return { ok: false as const, error: baseXml.error };

    let xml = patchCodebookTopSectionsFromState(baseXml.xml, deps.getLoadedCodebook());

    try {
        if (sourcePath && index) {
            const builtRows = await buildIndexedDataDscrRows({
                index,
                overrides,
                preferredOrder: deps.getPreferredVarOrder(),
                fragmentCache: deps.getFragmentCache(),
                fragmentStoreDir: deps.getFragmentStoreDir(),
                varFragFileName: deps.varFragFileName,
                setVarXmlFragment: deps.setVarXmlFragment,
                persistVarFragmentAndOrder: deps.persistVarFragmentAndOrder,
                setVarFragmentOrderAndPersist: deps.setVarFragmentOrderAndPersist,
            });
            if (!builtRows.ok) {
                return { ok: false as const, error: builtRows.error };
            }

            const dataDscrXml = await writeDataDscrRowsToXml(builtRows.rows);
            if (dataDscrXml && dataDscrXml.trim()) {
                xml = replaceCodebookTopSection(xml, 'dataDscr', dataDscrXml);
            }
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false as const, error: `export-dataDscr-build-failed: ${message}` };
    }

    try {
        const embedded = await deps.runMetadataCommandOrRecoverLoadedDataset(
            backend,
            getEmbeddedDatasetB64Request(),
            getEmbeddedDatasetB64Command()
        );
        if (typeof embedded === 'string' && embedded.trim()) {
            xml = upsertEmbeddedDatasetNoteInXml(xml, embedded);
        }
    } catch (error) {
        return {
            ok: false as const,
            error: error instanceof Error ? error.message : String(error),
        };
    }

    const clean = sanitizeExportXml(xml);
    if (!clean.ok) return { ok: false as const, error: clean.error };

    return { ok: true as const, xml: clean.xml };
};

export const buildDdiXmlStreamForExportWithDeps = async (
    backend: Backend,
    deps: ExportDeps
) => {
    const sourceStream = await buildSourceDdiXmlStream(backend, deps);
    if (sourceStream) return sourceStream;

    const foreignStream = await buildForeignDdiXmlStream(backend, deps);
    if (foreignStream) return foreignStream;

    const built = await buildDdiXmlForExportWithDeps(backend, deps);
    if (!built.ok) return built;

    return {
        ok: true as const,
        stream: xmlTextToReadableStream(built.xml),
    };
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
