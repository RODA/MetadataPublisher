import * as fs from 'fs';
import * as path from 'path';
import type { Backend } from '../../backend';
import type { GetDDIElement } from '../codebook.types';
import {
    patchCodebookTopSectionsFromState,
    readBaseExportXml,
    replaceCodebookTopSection,
    sanitizeExportXml,
} from './exportPipeline';
import { upsertEmbeddedDatasetNoteInXml } from './embeddedDatasetXml';
import { upsertForeignDocAndFileDescriptors } from './descriptorScaffold';
import {
    buildForeignFragmentDataDscrRows,
    buildIndexedDataDscrRows,
    getForeignDataDscrSectionXml,
    writeDataDscrRowsToXml,
} from './dataDscrExport';
import type { VarXmlIndex } from '../fragments/varXmlIndex';
import type { VarOverride } from '../fragments/shadowXml';
import {
    getDataDscrFromConvertCommand,
    getDataDscrFromConvertRequest,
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
        } else if (isForeignSource) {
            let dataDscrXml: string | null = null;
            const canUseConvertFastPath = !deps.isDataDscrTouched() && overrides.size === 0;

            if (canUseConvertFastPath) {
                try {
                    const fromConvert = await deps.runMetadataCommandOrRecoverLoadedDataset(
                        backend,
                        getDataDscrFromConvertRequest(),
                        getDataDscrFromConvertCommand()
                    );
                    if (typeof fromConvert === 'string' && fromConvert.trim()) {
                        dataDscrXml = fromConvert;
                    }
                } catch {}
            }

            try {
                if (!dataDscrXml) {
                    const builtRows = await buildForeignFragmentDataDscrRows({
                        backend,
                        listVariableNames: deps.listVariableNames,
                        getVariableMetadataBatch: deps.getVariableMetadataBatch,
                        overrides,
                        fragmentCache: deps.getFragmentCache(),
                        fragmentStoreDir: deps.getFragmentStoreDir(),
                        varFragFileName: deps.varFragFileName,
                        setVarXmlFragment: deps.setVarXmlFragment,
                        persistVarFragmentAndOrder: deps.persistVarFragmentAndOrder,
                    });
                    if (builtRows.complete && builtRows.rows.length) {
                        dataDscrXml = await writeDataDscrRowsToXml(builtRows.rows);
                    }
                }
            } catch {}

            if (!dataDscrXml) {
                dataDscrXml = await getForeignDataDscrSectionXml(
                    backend,
                    String(sourcePath || ''),
                    {
                        canUseCache: !deps.isCodebookDirty(),
                        runMetadataCommandOrRecoverLoadedDataset: deps.runMetadataCommandOrRecoverLoadedDataset,
                        runOrRecoverLoadedDataset: deps.runOrRecoverLoadedDataset,
                    }
                );
            }
            if (dataDscrXml && dataDscrXml.trim()) {
                xml = replaceCodebookTopSection(xml, 'dataDscr', dataDscrXml);
            }
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false as const, error: `export-dataDscr-build-failed: ${message}` };
    }

    try {
        if (sourceExt && sourceExt !== '.xml' && sourcePath) {
            xml = await upsertForeignDocAndFileDescriptors(xml, backend, {
                sourcePath: sourcePath || '',
                softwareVersion: deps.appVersion,
                getDdiElement: deps.getDdiElement,
                runCommand: deps.runCommand,
            });
        }
    } catch {}

    try {
        const embedded = await deps.runMetadataCommandOrRecoverLoadedDataset(
            backend,
            getEmbeddedDatasetB64Request(),
            getEmbeddedDatasetB64Command()
        );
        if (typeof embedded === 'string' && embedded.trim()) {
            xml = upsertEmbeddedDatasetNoteInXml(xml, embedded);
        }
    } catch {}

    const clean = sanitizeExportXml(xml);
    if (!clean.ok) return { ok: false as const, error: clean.error };

    return { ok: true as const, xml: clean.xml };
};

export const buildDdiXmlStreamForExportWithDeps = async (
    backend: Backend,
    deps: ExportDeps
) => {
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

    const built = await buildDdiXmlForExportWithDeps(backend, deps);
    if (!built.ok) return built;

    await fs.promises.writeFile(outPath, built.xml, 'utf8');
    return { ok: true as const };
};
