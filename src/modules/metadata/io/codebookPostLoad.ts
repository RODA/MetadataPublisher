import type { Backend } from '../../backend';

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
            runOrRecoverLoadedDataset: (backend: Backend, cmd: string, opts?: { returnValue?: boolean }) => Promise<unknown>;
            isUserActive: (idleMs?: number) => boolean;
        }
    ) => void;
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
            runOrRecoverLoadedDataset: opts.runOrRecoverLoadedDataset,
            isUserActive: opts.isUserActive,
        }
    );
};
