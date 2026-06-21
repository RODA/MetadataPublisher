/** Schedules non-critical metadata indexing after the initial document becomes usable. */

export const schedulePostLoadMetadataWork = (opts: {
    effectiveLoadPath: string;
    isXmlInput: boolean;
    scheduleXmlIndex: (sourcePath: string, delayMs: number) => void;
}) => {
    if (opts.isXmlInput) {
        opts.scheduleXmlIndex(opts.effectiveLoadPath, 250);
    }
};
