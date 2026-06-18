import type { Backend } from '../../backend';
import type { MetadataRCommand } from '../runtime/rCommands';

export const schedulePostLoadMetadataWork = (opts: {
    backend: Backend;
    effectiveLoadPath: string;
    isXmlInput: boolean;
    enableForeignDataDscrPrebuild: boolean;
    scheduleXmlIndex: (sourcePath: string, delayMs: number) => void;
    scheduleForeignDataDscrPrebuild: (
        backend: Backend,
        sourcePath: string,
        deps: {
            runMetadataCommandOrRecoverLoadedDataset: (
                backend: Backend,
                request: MetadataRCommand,
                fallbackCommand: string,
                opts?: { returnValue?: boolean }
            ) => Promise<unknown>;
            runOrRecoverLoadedDataset: (backend: Backend, cmd: string, opts?: { returnValue?: boolean }) => Promise<unknown>;
            isUserActive: (idleMs?: number) => boolean;
        }
    ) => void;
    runMetadataCommandOrRecoverLoadedDataset: (
        backend: Backend,
        request: MetadataRCommand,
        fallbackCommand: string,
        opts?: { returnValue?: boolean }
    ) => Promise<unknown>;
    runOrRecoverLoadedDataset: (backend: Backend, cmd: string, opts?: { returnValue?: boolean }) => Promise<unknown>;
    isUserActive: (idleMs?: number) => boolean;
}) => {
    if (opts.isXmlInput) {
        opts.scheduleXmlIndex(opts.effectiveLoadPath, 250);
        return;
    }

    if (!opts.enableForeignDataDscrPrebuild) {
        return;
    }

    opts.scheduleForeignDataDscrPrebuild(
        opts.backend,
        opts.effectiveLoadPath,
        {
            runMetadataCommandOrRecoverLoadedDataset: opts.runMetadataCommandOrRecoverLoadedDataset,
            runOrRecoverLoadedDataset: opts.runOrRecoverLoadedDataset,
            isUserActive: opts.isUserActive,
        }
    );
};
