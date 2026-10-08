/** Describes how the process was launched, so host code can avoid blocking on a human. */

/**
 * True when nobody is at the keyboard to dismiss a modal.
 *
 * Modal dialogs are synchronous: `dialog.showErrorBox` and `showMessageBoxSync` block
 * the main process until dismissed. In an automated run that is an unkillable hang
 * which also swallows the very failure the dialog was reporting, so unattended callers
 * must log instead of prompting.
 *
 * The packaged security smoke sets its own output variable; `MP_UNATTENDED` exists for
 * any other automation that needs the same guarantee.
 */
export const isUnattendedRun = (): boolean => {
    return typeof process !== 'undefined' && Boolean(
        process.env.MP_PACKAGED_SECURITY_SMOKE_OUTPUT
        || process.env.MP_UNATTENDED
    );
};
