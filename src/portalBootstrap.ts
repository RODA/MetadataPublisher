import { installAppClientTransport, invokeTypedMain } from './transport/appClient';
import { IpcInvoke } from './transport/ipcRoutes';
import {
    localIpcInstance,
    registerPortalExportHandler,
    registerPortalWindow,
    waitForPortalExportWrite,
} from './transport/portalIpcBridge';
import { registerBackend, getBackend } from './modules/backend';
import { createWebRBackend } from './modules/backend/webRBackend';
import { startPortalDurableAssetCache } from './portalDurableAssetCache';
import { createHttpMetadataBackend } from './modules/backend/httpMetadataBackend';
import { registerMainProcessIpc } from './host/electron/mainProcessIpc';
import { createCodebookActions } from './modules/metadata/codebookActions';
import { cover } from './modules/cover';
import settings from './renderer/main/browserSettings';
import { flushActiveDocumentEdit } from './library/renderer/flushActiveEdit';
import { installPortalMenu } from './renderer/main/portalMenu';
import { createPortalAuxiliaryWindows } from './renderer/main/portalAuxiliaryWindows';
import * as cdb from './modules/metadata/codebook';
import { writeFileSync } from './modules/storage/fsMock';
import { createBrowserDocumentRecoveryStorage, acquireBrowserDocumentRecoveryStorage } from './modules/storage/browserDocumentRecoveryStorage';
import {
    loadPortalHostConfig,
    type PortalHostConfig,
    type PortalInitialDocumentConfig,
} from './portalHostConfig';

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

// 2. Setup mocks for the main-process environment.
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

const dropTempDir = '/virtual/drops';
let documentRecoveryStorage: ReturnType<typeof createBrowserDocumentRecoveryStorage> = null;
const codebookActions = createCodebookActions({
    getDocumentRecoveryStorage: () => documentRecoveryStorage,
    getMainWindow: () => mockMainWindow as any,
    dropTempDir,
    confirmDiscardUnsavedChanges,
    flushActiveRendererEdit: () => flushActiveDocumentEdit(),
    resolveExportPath: () => '/virtual/export.xml',
    completeExport: waitForPortalExportWrite,
});

const sha256Hex = async (bytes: Uint8Array): Promise<string> => {
    const digestInput = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const digest = await crypto.subtle.digest('SHA-256', digestInput);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const showHostNotice = (notice: string) => {
    const banner = document.createElement('aside');
    banner.id = 'metadata-publisher-host-notice';
    banner.setAttribute('role', 'status');
    banner.style.cssText = [
        'position:relative',
        'z-index:1000',
        'padding:.65rem 1rem',
        'border-bottom:1px solid #9aae9a',
        'background:#e8eddf',
        'color:#173520',
        'font:600 14px/1.35 system-ui,sans-serif',
    ].join(';');
    banner.textContent = notice;
    document.body.prepend(banner);
};

const waitForInitialDocumentIndex = async (): Promise<void> => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        const index = cdb.getVarXmlIndex();
        if (index?.error) throw new Error(`The initial document metadata could not be indexed: ${index.error}`);
        if (index?.ready) return;
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('The initial document metadata index did not become ready.');
};

const refreshInitialDocumentViews = async (): Promise<void> => {
    const [{ refreshVariableList }, selection, stats] = await Promise.all([
        import('./library/renderer/variableListRefresh'),
        import('./library/renderer/datasetSelectionState'),
        import('./library/renderer/stats'),
    ]);
    const selected = selection.getRendererDatasetSelectedVariable()
        || selection.getLastRendererDatasetSelectedVariable();
    for (let attempt = 0; attempt < 40; attempt += 1) {
        if (await refreshVariableList(selected || undefined)) {
            if (selected) await stats.loadVariableDetails(selected);
            return;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
};

const loadInitialDocument = async (documentConfig: PortalInitialDocumentConfig): Promise<void> => {
    const response = await fetch(documentConfig.sourceUrl, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not open the configured metadata document (${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (await sha256Hex(bytes) !== documentConfig.sha256) {
        throw new Error('The configured metadata document failed its SHA-256 integrity check.');
    }
    const virtualPath = `/virtual/host-document-${documentConfig.sha256.slice(0, 16)}.xml`;
    writeFileSync(virtualPath, bytes);
    const loaded = await codebookActions.loadCodebookFile(virtualPath, 'unknown', {
        showSourceName: false,
    });
    if (!loaded.ok) throw new Error(loaded.error || 'MetadataPublisher could not open the configured XML.');
    if (documentConfig.language) {
        await invokeTypedMain(IpcInvoke.documentLanguageSet, documentConfig.language);
    }
    await waitForInitialDocumentIndex();
    await refreshInitialDocumentViews();
};
installPortalMenu({
    codebookActions,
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

// 3. Register main-process IPC handlers in memory.
registerMainProcessIpc({
    app: mockApp as any,
    auxiliaryWindows: portalAuxiliaryWindows as any,
    backendBoot: mockBackendBoot as any,
    codebookActions,
    dialog: mockDialog as any,
    dropTempDir,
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

const durableAssetCacheReady = startPortalDurableAssetCache();

const createConfiguredBackend = (config: PortalHostConfig) => (
    config.runtime.kind === 'remote'
        ? createHttpMetadataBackend(config.runtime.apiBaseUrl)
        : createWebRBackend({
            webrUrl: config.runtime.webrUrl
                ? new URL(config.runtime.webrUrl, document.baseURI).toString()
                : undefined,
            scriptsBaseUrl: config.runtime.scriptsBaseUrl ?? 'library/R/',
            packageLibraryBaseUrl: config.runtime.packageLibraryBaseUrl ?? 'webr-library/',
            onStatusChange: (status) => cover.addCover(status),
        })
);

const configureHostPersistence = (config: PortalHostConfig): void => {
    if (!config.persistence) {
        registerPortalExportHandler(null);
    } else {
        const persistence = config.persistence;
        registerPortalExportHandler(async (bytes) => {
            const response = await fetch(persistence.saveUrl, {
                method: 'PUT',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                    'content-type': 'application/xml; charset=utf-8',
                    'x-csrf-token': persistence.csrfToken,
                },
                body: bytes as unknown as BodyInit,
            });
            if (!response.ok) {
                const payload = await response.json().catch(() => null) as { message?: string } | null;
                throw new Error(payload?.message || `The host could not save the metadata draft (${response.status}).`);
            }
        });
    }

};

// 4. Load host configuration, initialize the runtime, and start the UI.
(async () => {
    try {
        await durableAssetCacheReady;
        const hostConfig = await loadPortalHostConfig();
        // Embedded/remote workspaces own their document identity and recovery.
        // Standalone WebR recovery stays in this browser origin's private files.
        if (window.parent === window && hostConfig.runtime.kind === 'webr' && !hostConfig.initialDocument) {
            documentRecoveryStorage = await acquireBrowserDocumentRecoveryStorage();
        }
        configureHostPersistence(hostConfig);
        registerBackend(createConfiguredBackend(hostConfig));
        cover.addCover(hostConfig.runtime.kind === 'remote'
            ? 'Initializing remote metadata workspace...'
            : 'Initializing WebR...');
        const initStatus = await getBackend().ensureReady();
        if (initStatus === 'ready') {
            await ensureDdiBundle();
            await codebookActions.recoverInterruptedDocument();
            cover.removeCover();
            // Start the main editor Preact application
            await import('./renderer/main/mainApp');
            if (hostConfig.initialDocument) {
                await loadInitialDocument(hostConfig.initialDocument);
            }
            if (hostConfig.ui?.notice) showHostNotice(hostConfig.ui.notice);
        } else {
            cover.addCover('Failed to initialize the R runtime.');
        }
    } catch (error) {
        console.error('Failed to bootstrap portal', error);
        cover.addCover(`Failed to bootstrap portal: ${error instanceof Error ? error.message : String(error)}`);
    }
})();
