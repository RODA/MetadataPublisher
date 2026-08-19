import { installAppClientTransport } from './transport/appClient';
import { localIpcInstance, registerPortalWindow } from './transport/portalIpcBridge';
import { registerBackend, getBackend } from './modules/backend';
import { createWebRBackend } from './modules/backend/webRBackend';
import { registerMainProcessIpc } from './host/electron/mainProcessIpc';
import { createCodebookActions } from './modules/metadata/codebookActions';
import { cover } from './modules/cover';
import settings from './renderer/main/browserSettings';
import { installPortalMenu } from './renderer/main/portalMenu';
import { createPortalAuxiliaryWindows } from './renderer/main/portalAuxiliaryWindows';
import * as cdb from './modules/metadata/codebook';

// 1. Install the Local IPC Transport
installAppClientTransport({
    invokeMain: (route, ...args) => localIpcInstance.ipcRenderer.invoke(route, ...args),
    invokeTypedMain: (route, ...args) => localIpcInstance.ipcRenderer.invoke(route, ...args),
    sendMain: (route, ...args) => localIpcInstance.ipcRenderer.send(route, ...args),
    onMain: (route, listener) => {
        localIpcInstance.ipcRenderer.on(route, listener);
        return () => localIpcInstance.ipcRenderer.off(route, listener);
    },
});

const portalAppClientTransport = {
    invokeMain: (route: any, ...args: unknown[]) => localIpcInstance.ipcRenderer.invoke(route, ...args),
    invokeTypedMain: (route: any, ...args: any[]) => localIpcInstance.ipcRenderer.invoke(route, ...args),
    sendMain: (route: any, ...args: unknown[]) => localIpcInstance.ipcRenderer.send(route, ...args),
    onMain: (route: any, listener: (event: unknown, ...args: unknown[]) => void) => {
        localIpcInstance.ipcRenderer.on(route, listener);
        return () => localIpcInstance.ipcRenderer.off(route, listener);
    },
};

const portalAuxiliaryWindows = createPortalAuxiliaryWindows({
    ...portalAppClientTransport,
    sendToRenderer: (channel, ...args) => localIpcInstance.sendToRenderer(channel, ...args),
    getLocale: () => String(settings.get('language') || 'en'),
});

(window as any).metadataPublisherCreatePortalAppClient = portalAuxiliaryWindows.createAppClient;

const languageProfileEnvelope = () => ({
    source: 'metadata-publisher',
    contractVersion: 1,
    type: 'metadata-publisher:language-profile',
    profile: cdb.getDocumentLanguageProfile(),
});

const publishLanguageProfileToHost = () => {
    if (window.parent === window) return;
    window.parent.postMessage(languageProfileEnvelope(), window.location.origin);
};

(window as any).metadataPublisherLanguageProfile = Object.freeze({
    contractVersion: 1,
    getCurrent: () => cdb.getDocumentLanguageProfile(),
});

cdb.codebookStore.subscribe(() => publishLanguageProfileToHost());
window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    if (event.data?.type !== 'metadata-publisher:get-language-profile') return;
    const target = event.source as WindowProxy | null;
    target?.postMessage(languageProfileEnvelope(), { targetOrigin: event.origin });
});

let ddiBundlePromise: Promise<void> | null = null;

const ensureDdiBundle = async (): Promise<void> => {
    if (cdb.getDDITree() && cdb.getDDIElements()) return;
    if (ddiBundlePromise) return ddiBundlePromise;

    ddiBundlePromise = Promise.all([
        fetch('library/renderer/tree/json/tree.json').then((response) => {
            if (!response.ok) throw new Error(`Failed to fetch DDI tree: ${response.statusText}`);
            return response.json();
        }),
        fetch('library/renderer/tree/json/elements.json').then((response) => {
            if (!response.ok) throw new Error(`Failed to fetch DDI elements: ${response.statusText}`);
            return response.json();
        }),
        fetch('library/renderer/tree/json/global_attributes.json').then((response) => {
            if (!response.ok) throw new Error(`Failed to fetch DDI global attributes: ${response.statusText}`);
            return response.json();
        }),
    ]).then(([tree, elements, globalAttributes]) => {
        cdb.setDDIBundle({
            tree,
            elements,
            global_attributes: globalAttributes,
        } as any);
    }).finally(() => {
        ddiBundlePromise = null;
    });

    return ddiBundlePromise;
};

// 2. Initialize and Register the WebR Backend
const webRBackend = createWebRBackend({
    scriptsBaseUrl: 'library/R/',
    packageLibraryBaseUrl: 'webr-library/',
    onStatusChange: (status) => {
        cover.addCover(status);
    },
});
registerBackend(webRBackend);

// 3. Setup Mocks for the Main Process Environment
const mockMainWindow = {
    isDestroyed: () => false,
    webContents: {
        send: (channel: string, ...args: any[]) => {
            localIpcInstance.sendToRenderer(channel, ...args);
        },
        executeJavaScript: async () => true,
    },
};
registerPortalWindow(mockMainWindow);

const confirmDiscardUnsavedChanges = async (): Promise<boolean> => {
    if (!cdb.getLoadedCodebook() || !cdb.isCodebookDirty()) {
        return true;
    }
    return confirm('Discard unsaved changes?');
};

const codebookActions = createCodebookActions({
    getMainWindow: () => mockMainWindow as any,
    dropTempDir: '/tmp',
    confirmDiscardUnsavedChanges,
});
installPortalMenu({
    codebookActions,
    confirmDiscardUnsavedChanges,
    settings,
    sendToRenderer: (channel, ...args) => localIpcInstance.sendToRenderer(channel, ...args),
});

const mockApp = {
    getVersion: () => '1.0.0-portal',
    getPath: (name: string) => `/mock-path/${name}`,
};

const mockDialog = {
    showErrorBox: (title: string, message: string) => {
        alert(`${title}\n\n${message}`);
    },
};

const mockBackendBoot = {
    ensureBoot: async () => {
        await getBackend().ensureReady();
        await ensureDdiBundle();
    },
    isBooting: () => false,
};

// 4. Register Main Process IPC Handlers in-memory
registerMainProcessIpc({
    app: mockApp as any,
    auxiliaryWindows: portalAuxiliaryWindows as any,
    backendBoot: mockBackendBoot as any,
    codebookActions,
    dialog: mockDialog as any,
    dropTempDir: '/tmp',
    getBackend,
    getMainWindow: () => mockMainWindow as any,
    hostDirname: '',
    ipcMain: localIpcInstance.ipcMain as any,
    rebuildApplicationMenu: () => {},
    safeSend: (win, channel, ...args) => {
        localIpcInstance.sendToRenderer(channel, ...args);
    },
    setLocale: () => {},
    settings,
    t: (key) => key,
    windowIds: {},
});

// 5. Bootstrap WebR and load the UI application
(async () => {
    try {
        cover.addCover('Initializing WebR...');
        const initStatus = await getBackend().ensureReady();
        if (initStatus === 'ready') {
            await ensureDdiBundle();
            cover.removeCover();
            // Start the main editor Preact application
            await import('./renderer/main/mainApp');
        } else {
            cover.addCover('Failed to initialize WebR. R runtime refused to start.');
        }
    } catch (error) {
        console.error('Failed to bootstrap portal', error);
        cover.addCover(`Failed to bootstrap portal: ${error instanceof Error ? error.message : String(error)}`);
    }
})();
