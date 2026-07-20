import { IpcEvent } from '../../transport/ipcRoutes';
import type { AppClientTransport } from '../../transport/appClient';

type PortalAuxiliaryWindowOptions = {
    invokeMain: AppClientTransport['invokeMain'];
    invokeTypedMain: AppClientTransport['invokeTypedMain'];
    sendMain: AppClientTransport['sendMain'];
    onMain: AppClientTransport['onMain'];
    sendToRenderer: (channel: string, ...args: unknown[]) => void;
    getLocale: () => string;
};

export type PortalAuxiliaryWindows = {
    openPickerWindow: (options: any) => void;
    closePickerWindow: () => void;
    createAboutWindow: () => void;
    createAppClient: (targetWindow: Window) => AppClientTransport;
};

const modalRootId = 'metadata-publisher-picker-modal';

export const createPortalAuxiliaryWindows = (
    options: PortalAuxiliaryWindowOptions
): PortalAuxiliaryWindows => {
    let pendingPickerOptions: any = null;

    const createAppClient = (_targetWindow: Window): AppClientTransport => ({
        invokeMain: (route, ...args) => options.invokeMain(route, ...args),
        invokeTypedMain: (route, ...args) => options.invokeTypedMain(route, ...args),
        sendMain: (route, ...args) => options.sendMain(route, ...args),
        onMain: (route, listener) => options.onMain(route, listener),
    });

    const sendPickerContext = () => {
        options.sendToRenderer(IpcEvent.i18nLanguageChanged, options.getLocale());
        options.sendToRenderer(IpcEvent.pickerOptions, pendingPickerOptions || { mode: 'elements' });
        pendingPickerOptions = null;
    };

    const closePickerWindow = () => {
        document.getElementById(modalRootId)?.remove();
    };

    const openPickerWindow = (pickerOptions: any) => {
        pendingPickerOptions = pickerOptions || { mode: 'elements' };

        const existingFrame = document.querySelector<HTMLIFrameElement>(`#${modalRootId} iframe`);
        if (existingFrame) {
            sendPickerContext();
            existingFrame.focus();
            return;
        }

        const root = document.createElement('div');
        root.id = modalRootId;
        root.className = 'portal-picker-modal';
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', 'DDI Element Picker');

        const panel = document.createElement('div');
        panel.className = 'portal-picker-modal__panel';

        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'portal-picker-modal__close';
        closeButton.setAttribute('aria-label', 'Close picker');
        closeButton.textContent = '×';
        closeButton.addEventListener('click', closePickerWindow);

        const iframe = document.createElement('iframe');
        iframe.className = 'portal-picker-modal__frame';
        iframe.title = 'DDI Element Picker';
        iframe.src = 'picker.html';
        iframe.addEventListener('load', sendPickerContext, { once: true });

        panel.append(closeButton, iframe);
        root.append(panel);
        document.body.append(root);
        iframe.focus();
    };

    return {
        openPickerWindow,
        closePickerWindow,
        createAboutWindow: () => {},
        createAppClient,
    };
};
