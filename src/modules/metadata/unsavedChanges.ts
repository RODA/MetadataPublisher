/** Host-neutral decision flow for saving, discarding, or canceling destructive actions. */

export type UnsavedChangesDecision = 'save' | 'discard' | 'cancel';

export type ConfirmUnsavedChangesOptions = {
    hasUnsavedChanges: () => boolean;
    choose: () => UnsavedChangesDecision | Promise<UnsavedChangesDecision>;
    save: () => boolean | Promise<boolean>;
};

export const confirmUnsavedChanges = async (
    options: ConfirmUnsavedChangesOptions,
): Promise<boolean> => {
    if (!options.hasUnsavedChanges()) return true;

    const decision = await options.choose();
    if (decision === 'discard') return true;
    if (decision !== 'save') return false;

    const saved = await options.save();
    return saved === true && !options.hasUnsavedChanges();
};
