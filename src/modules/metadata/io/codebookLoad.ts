/** Detects input formats, loads codebooks and datasets, and initializes session state. */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Backend } from '../../backend';
import type * as Types from '../codebook.types';
import type { JsonValue } from '../dditree.types';
import * as metadataRBackend from '../runtime/rBackend';
import {
    convertDatasetCommand,
    convertDatasetRequest,
    loadEmbeddedDatasetB64Command,
    loadEmbeddedDatasetB64Request,
    loadEmbeddedDatasetB64FileCommand,
    loadEmbeddedDatasetB64FileRequest,
    normalizeCodebookCommand,
    normalizeCodebookRequest,
    setDatasetOriginCommand,
    setDatasetOriginRequest,
} from '../runtime/rCommands';
import { createLogger } from '../../../library/logger';
import { parseCodebookXmlJs, parseCodebookXmlJsFromStream } from './xmlLoad';
import type { ParsedCodebookXml, ParseCodebookXmlOptions } from './xmlLoad';
import { discoverDocumentLanguagesFromTree } from '../language/multilingualLabels';
import { classifyDdiLanguageProfileFromTree } from '../language/ddiLanguageEvidenceFromTree';
import { createBase64DecodeStream } from './base64Streams';
import { preserveDataset } from '../runtime/datasetCheckpoint';
import {
    createMinimalCodebookRoot,
    ensureForeignDescriptorsInCodebookTree,
    readDatasetDimensions,
} from './descriptorScaffold';

type TimingLogger = (label: string, details?: Record<string, unknown>) => void;

const log = createLogger('metadata:load');
class InvalidCodebookError extends Error {}
const activeLoads = new WeakSet<Backend>();

// File, stream and storage consumers use the same rollback boundary. The menu
// action keeps its checkpoint through shadow/session publication instead.
const preservingDataset = async (
    backend: Backend,
    operation: () => Promise<Types.LoadCodebookResult>,
    opts?: Parameters<Types.LoadCodebook>[2]
): Promise<Types.LoadCodebookResult> => {
    if (opts?.preserveCurrentDataset === false) return operation();
    if (activeLoads.has(backend)) return loadFailure('load-failed', 'Another dataset load is in progress.');
    activeLoads.add(backend);
    try {
        if (!await metadataRBackend.ensureBackendReadyNoUi(backend)) {
            return loadFailure('backend-not-ready', 'Backend is not ready.');
        }
        return await preserveDataset(backend, operation, result => !result.ok);
    } catch (error) {
        return loadFailure('load-failed', error);
    } finally { activeLoads.delete(backend); }
};

type CodebookLoadDeps = {
    appVersion: string;
    getDdiElement: Types.GetDDIElement;
    timingLog?: TimingLogger;
};

const loadFailure = (
    reason: Types.LoadCodebookFailureReason,
    error: unknown
): Types.LoadCodebookResult => {
    const message = error instanceof Error ? error.message : String(error || reason);
    return {
        ok: false,
        reason,
        error: message || reason,
    };
};

const tnow = () => Date.now();

const logTiming = (
    deps: CodebookLoadDeps,
    label: string,
    details?: Record<string, unknown>
) => {
    try {
        deps.timingLog?.(label, details);
    } catch (error) {
        log.debug('timing logger failed', { label, error });
    }
};

const sendEmbeddedDatasetB64ToR = async (
    backend: Backend,
    b64: string,
    timingLog?: TimingLogger
): Promise<void> => {
    const payload = (b64 || '').replace(/\s+/g, '');
    if (!payload) {
        await metadataRBackend.runMetadataCommandOrThrowNoUi(
            backend,
            loadEmbeddedDatasetB64Request(''),
            loadEmbeddedDatasetB64Command(''),
            { returnValue: false }
        );
        return;
    }

    // Hand off via a temp .b64 file instead of passing raw base64 in the command.
    // This avoids large IPC/escaping overhead and command-size edge cases.
    const tmpDir = os.tmpdir();
    const prepStart = tnow();
    const fileName = `mp-rawdata-${Date.now()}-${Math.random().toString(36).slice(2)}.b64`;
    const hostPath = path.join(tmpDir, fileName);
    await fs.promises.writeFile(hostPath, payload, 'utf8');
    try {
        timingLog?.('dataset-b64:write-temp', { ms: tnow() - prepStart, bytes: payload.length });
    } catch (error) {
        log.debug('timing logger failed for embedded dataset temp write', { error });
    }

    try {
        if (backend?.capabilities?.supportsHostMounts && typeof backend.mount === 'function') {
            const mountStart = tnow();
            await backend.mount({ what: tmpDir, where: '/hosttmpb64' });
            try {
                timingLog?.('dataset-b64:mount-tempdir', { ms: tnow() - mountStart });
            } catch (error) {
                log.debug('timing logger failed for embedded dataset mount', { error });
            }
            const loadStart = tnow();
            await metadataRBackend.runMetadataCommandOrThrowNoUi(
                backend,
                loadEmbeddedDatasetB64FileRequest(`/hosttmpb64/${fileName}`),
                loadEmbeddedDatasetB64FileCommand(`/hosttmpb64/${fileName}`),
                { returnValue: false }
            );
            try {
                timingLog?.('dataset-b64:run-load-file', { ms: tnow() - loadStart });
            } catch (error) {
                log.debug('timing logger failed for embedded dataset load', { error });
            }
            return;
        }

        const loadStart = tnow();
        await metadataRBackend.runMetadataCommandOrThrowNoUi(
            backend,
            loadEmbeddedDatasetB64FileRequest(hostPath),
            loadEmbeddedDatasetB64FileCommand(hostPath),
            { returnValue: false }
        );
        try {
            timingLog?.('dataset-b64:run-load-file', { ms: tnow() - loadStart });
        } catch (error) {
            log.debug('timing logger failed for embedded dataset load', { error });
        }
    } finally {
        try { await fs.promises.unlink(hostPath); } catch (error) {
            log.warn('failed to remove embedded dataset temp file', { hostPath, error });
        }
    }
};

const parseAndLoadEmbeddedDataset = async (
    backend: Backend,
    parse: (options: ParseCodebookXmlOptions) => Promise<ParsedCodebookXml>,
    timingLog?: TimingLogger
): Promise<ParsedCodebookXml> => {
    if (!backend.capabilities?.supportsBinaryPayloads || !backend.loadEmbeddedDataset) {
        const parsed = await parse({});
        if (!parsed.tree) throw new InvalidCodebookError('The XML did not contain a valid codeBook root.');
        await sendEmbeddedDatasetB64ToR(backend, parsed.embeddedB64 || '', timingLog);
        return parsed;
    }

    const decoder = createBase64DecodeStream();
    const writer = decoder.writable.getWriter();
    // A backend can fail before taking a reader. Cancel the readable side
    // immediately so a parser waiting on writer backpressure also settles.
    let backendFailure: string | undefined;
    const loadPromise = backend.loadEmbeddedDataset(decoder.readable).catch(error => ({
        ok: false, error: error instanceof Error ? error.message : String(error),
    })).then(async result => {
        if (!result.ok) {
            backendFailure = result.error || 'Embedded dataset load failed';
            await decoder.readable.cancel(backendFailure).catch(() => {});
        }
        return result;
    });
    try {
        const parsed = await parse({
            onEmbeddedBase64Chunk: (chunk) => writer.write(chunk),
        });
        if (!parsed.tree) throw new InvalidCodebookError('The XML did not contain a valid codeBook root.');
        await writer.close();
        const loaded = await loadPromise;
        if (!loaded.ok) {
            throw new Error(loaded.error || 'Embedded dataset load failed');
        }
        return parsed;
    } catch (error) {
        const cause = backendFailure ? new Error(backendFailure) : error;
        try { await writer.abort(cause); } catch {}
        await loadPromise;
        throw cause;
    } finally {
        writer.releaseLock();
    }
};

const loadCodebookFileAttempt = async (
    backend: Backend,
    hostFilePath: string,
    deps: CodebookLoadDeps,
    opts?: Parameters<Types.LoadCodebook>[2]
): Promise<Types.LoadCodebookResult> => {
    const totalStart = tnow();
    logTiming(deps, 'loadCodebook:start', { backend: backend.mode, hostFilePath });
    const readyStart = tnow();
    const ready = await metadataRBackend.ensureBackendReadyNoUi(backend);
    logTiming(deps, 'loadCodebook:ensureBackendReady', { ms: tnow() - readyStart, ready });
    if (!ready) {
        logTiming(deps, 'loadCodebook:not-ready', { ms: tnow() - totalStart });
        return loadFailure('backend-not-ready', 'Backend is not ready.');
    }

    try {
        let filePath = hostFilePath;
        const ext = path.extname(hostFilePath || '').toLowerCase();
        const isXmlInput = ext === '.xml';

        if (backend.capabilities.supportsHostMounts) {
            if (!backend.mount) {
                throw new Error('Backend does not support host mounts');
            }
            const dirname = path.dirname(hostFilePath);
            const filename = path.basename(hostFilePath);
            const mountStart = tnow();
            opts?.onStage?.('loading-file');
            try {
                await backend.mount({ what: dirname, where: '/hostfile' });
            } catch (error) {
                return loadFailure('host-mount-failed', error);
            }
            filePath = `/hostfile/${filename}`;
            logTiming(deps, 'loadCodebook:mount', { ms: tnow() - mountStart });
        }

        let parsedFromJs: JsonValue | null = null;
        let documentLanguages: string[] = [];
        let languageProfile: import('../language/ddiLanguageProfile').DdiLanguageProfile | undefined;
        await metadataRBackend.runMetadataCommandOrThrowNoUi(
            backend,
            setDatasetOriginRequest(isXmlInput ? 'xml' : 'foreign'),
            setDatasetOriginCommand(isXmlInput ? 'xml' : 'foreign'),
            { returnValue: false }
        );

        if (isXmlInput) {
            const jsParseStart = tnow();
            opts?.onStage?.('loading-file');
            let parsed: ParsedCodebookXml;
            try {
                parsed = await parseAndLoadEmbeddedDataset(
                    backend,
                    (options) => parseCodebookXmlJs(hostFilePath, options),
                    deps.timingLog
                );
            } catch (error) {
                return loadFailure(error instanceof InvalidCodebookError ? 'invalid-codebook' : 'xml-load-failed', error);
            }
            parsedFromJs = parsed.tree;
            documentLanguages = parsed.languages;
            languageProfile = parsed.languageProfile;
            logTiming(deps, 'loadCodebook:parseCodebookXmlJs', { ms: tnow() - jsParseStart, ok: !!parsedFromJs });
            if (!parsedFromJs) return loadFailure('invalid-codebook', 'The XML did not contain a valid codeBook root.');
        } else {
            opts?.onStage?.('loading-file');
            try {
                await metadataRBackend.runMetadataCommandOrThrowNoUi(
                    backend,
                    convertDatasetRequest(filePath),
                    convertDatasetCommand(filePath),
                    { returnValue: false }
                );
            } catch (error) {
                return loadFailure('foreign-convert-failed', error);
            }
        }

        if (isXmlInput) {
            logTiming(deps, 'loadCodebook:load_embedded_dataset', {
                found: !(parsedFromJs as any)?.dataset_missing,
                transport: backend.capabilities?.supportsBinaryPayloads ? 'binary-stream' : 'base64',
            });
        }

        let normalized: JsonValue | null = parsedFromJs;
        if (!normalized) {
            if (!isXmlInput) {
                normalized = createMinimalCodebookRoot(deps.getDdiElement);
            } else {
                const normalizeStart = tnow();
                try {
                    normalized = await metadataRBackend.runMetadataCommandOrThrowNoUi(
                        backend,
                        normalizeCodebookRequest(),
                        normalizeCodebookCommand()
                    ) as JsonValue;
                } catch (error) {
                    return loadFailure('normalize-failed', error);
                }
                logTiming(deps, 'loadCodebook:normalize_codebook', { ms: tnow() - normalizeStart });
            }
        }

        if (!isXmlInput && normalized) {
            try {
                const { caseQnty, varQnty } = await readDatasetDimensions(backend, {
                    runCommand: metadataRBackend.runOrThrowNoUi,
                });
                normalized = ensureForeignDescriptorsInCodebookTree(normalized, {
                    sourcePath: hostFilePath,
                    caseQnty,
                    varQnty,
                    softwareVersion: deps.appVersion,
                    getDdiElement: deps.getDdiElement,
                });
            } catch (error) {
                return loadFailure('descriptor-build-failed', error);
            }
        }

        logTiming(deps, 'loadCodebook:done', { ms: tnow() - totalStart });
        if (!normalized) {
            return loadFailure('invalid-codebook', 'No codebook was produced.');
        }
        return {
            ok: true,
            codebook: normalized as JsonValue,
            documentLanguages: languageProfile?.selectableDocumentLanguages
                ?? (documentLanguages.length
                    ? documentLanguages
                    : discoverDocumentLanguagesFromTree(normalized as any)),
            languageProfile: languageProfile ?? classifyDdiLanguageProfileFromTree(normalized as any),
        };
    } catch (err) {
        logTiming(deps, 'loadCodebook:failed', {
            ms: tnow() - totalStart,
            error: err instanceof Error ? err.message : String(err),
        });
        return loadFailure('load-failed', err);
    }
};

export const loadCodebookResultWithDeps = (
    backend: Backend, hostFilePath: string, deps: CodebookLoadDeps,
    opts?: Parameters<Types.LoadCodebook>[2]
): Promise<Types.LoadCodebookResult> => preservingDataset(
    backend, () => loadCodebookFileAttempt(backend, hostFilePath, deps, opts), opts
);

export const loadCodebookWithDeps = async (
    backend: Backend,
    hostFilePath: string,
    deps: CodebookLoadDeps,
    opts?: Parameters<Types.LoadCodebook>[2]
): Promise<JsonValue | null> => {
    const result = await loadCodebookResultWithDeps(backend, hostFilePath, deps, opts);
    return result.ok ? result.codebook : null;
};

const loadCodebookStreamAttempt = async (
    backend: Backend,
    xmlStream: ReadableStream<Uint8Array | string>,
    deps: CodebookLoadDeps,
    opts?: Parameters<Types.LoadCodebook>[2]
): Promise<Types.LoadCodebookResult> => {
    const totalStart = tnow();
    logTiming(deps, 'loadCodebookXmlStream:start', { backend: backend.mode });
    const readyStart = tnow();
    const ready = await metadataRBackend.ensureBackendReadyNoUi(backend);
    logTiming(deps, 'loadCodebookXmlStream:ensureBackendReady', { ms: tnow() - readyStart, ready });
    if (!ready) {
        logTiming(deps, 'loadCodebookXmlStream:not-ready', { ms: tnow() - totalStart });
        return loadFailure('backend-not-ready', 'Backend is not ready.');
    }

    try {
        opts?.onStage?.('loading-file');
        await metadataRBackend.runMetadataCommandOrThrowNoUi(
            backend,
            setDatasetOriginRequest('xml'),
            setDatasetOriginCommand('xml'),
            { returnValue: false }
        );

        const jsParseStart = tnow();
        let parsed: ParsedCodebookXml;
        try {
            parsed = await parseAndLoadEmbeddedDataset(
                backend,
                (options) => parseCodebookXmlJsFromStream(xmlStream, options),
                deps.timingLog
            );
        } catch (error) {
            return loadFailure(error instanceof InvalidCodebookError ? 'invalid-codebook' : 'xml-load-failed', error);
        }
        const parsedFromJs = parsed.tree;
        const documentLanguages = parsed.languages;
        const languageProfile = parsed.languageProfile;
        logTiming(deps, 'loadCodebookXmlStream:parseCodebookXmlJs', {
            ms: tnow() - jsParseStart,
            ok: !!parsedFromJs,
        });
        if (!parsedFromJs) return loadFailure('invalid-codebook', 'The XML did not contain a valid codeBook root.');

        logTiming(deps, 'loadCodebookXmlStream:load_embedded_dataset', {
            found: !(parsedFromJs as any)?.dataset_missing,
            transport: backend.capabilities?.supportsBinaryPayloads ? 'binary-stream' : 'base64',
        });

        logTiming(deps, 'loadCodebookXmlStream:done', { ms: tnow() - totalStart });
        return {
            ok: true,
            codebook: parsedFromJs as JsonValue,
            documentLanguages: languageProfile?.selectableDocumentLanguages
                ?? (documentLanguages.length
                    ? documentLanguages
                    : discoverDocumentLanguagesFromTree(parsedFromJs as any)),
            languageProfile: languageProfile ?? classifyDdiLanguageProfileFromTree(parsedFromJs as any),
        };
    } catch (err) {
        logTiming(deps, 'loadCodebookXmlStream:failed', {
            ms: tnow() - totalStart,
            error: err instanceof Error ? err.message : String(err),
        });
        return loadFailure('load-failed', err);
    }
};

export const loadCodebookXmlStreamResultWithDeps = (
    backend: Backend, xmlStream: ReadableStream<Uint8Array | string>, deps: CodebookLoadDeps,
    opts?: Parameters<Types.LoadCodebook>[2]
): Promise<Types.LoadCodebookResult> => preservingDataset(
    backend, () => loadCodebookStreamAttempt(backend, xmlStream, deps, opts), opts
);

export const loadCodebookXmlStreamWithDeps = async (
    backend: Backend,
    xmlStream: ReadableStream<Uint8Array | string>,
    deps: CodebookLoadDeps,
    opts?: Parameters<Types.LoadCodebook>[2]
): Promise<JsonValue | null> => {
    const result = await loadCodebookXmlStreamResultWithDeps(backend, xmlStream, deps, opts);
    return result.ok ? result.codebook : null;
};
