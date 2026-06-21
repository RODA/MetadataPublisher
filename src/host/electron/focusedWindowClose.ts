/** Closes a focused auxiliary window without treating the main window as a dialog. */

type ClosableWindow = {
    close: () => void;
};

export const closeFocusedAuxiliaryWindow = (
    focusedWindow: ClosableWindow | null,
    mainWindow: ClosableWindow | null,
): boolean => {
    if (!focusedWindow || !mainWindow || focusedWindow === mainWindow) return false;
    focusedWindow.close();
    return true;
};
