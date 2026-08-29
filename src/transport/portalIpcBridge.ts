import { EventEmitter } from '../renderer/main/browserEvents';
import { writeFileSync, registerWriteHook } from '../modules/storage/fsMock';

class LocalIpc {
    private handlers = new Map<string, (event: any, ...args: any[]) => any>();
    private mainEmitter = new EventEmitter();
    private rendererEmitter = new EventEmitter();

    constructor() {
        registerWriteHook((path, data) => {
            if (path === '/virtual/export.xml') {
                pendingPortalExport = handleVirtualExportWrite(data).then(
                    () => ({}),
                    (error) => ({ error })
                );
            }
        });
    }

    public readonly ipcMain = {
        handle: (channel: string, handler: (event: any, ...args: any[]) => any) => {
            this.handlers.set(channel, handler);
        },
        removeHandler: (channel: string) => {
            this.handlers.delete(channel);
        },
        on: (channel: string, listener: (event: any, ...args: any[]) => void) => {
            this.mainEmitter.on(channel, listener as any);
        },
        off: (channel: string, listener: (event: any, ...args: any[]) => void) => {
            this.mainEmitter.off(channel, listener as any);
        },
        removeListener: (channel: string, listener: (event: any, ...args: any[]) => void) => {
            this.mainEmitter.off(channel, listener as any);
        },
    };

    public readonly ipcRenderer = {
        invoke: async (channel: string, ...args: any[]): Promise<any> => {
            const handler = this.handlers.get(channel);
            if (!handler) {
                throw new Error(`IPC channel "${channel}" has no registered handler`);
            }
            return handler({}, ...args);
        },
        send: (channel: string, ...args: any[]) => {
            this.mainEmitter.emit(channel, {}, ...args);
        },
        on: (channel: string, listener: (event: any, ...args: any[]) => void) => {
            this.rendererEmitter.on(channel, listener as any);
        },
        off: (channel: string, listener: (event: any, ...args: any[]) => void) => {
            this.rendererEmitter.off(channel, listener as any);
        },
    };

    sendToRenderer(channel: string, ...args: any[]): void {
        this.rendererEmitter.emit(channel, {}, ...args);
    }
}

export const localIpcInstance = new LocalIpc();
export const ipcMain = localIpcInstance.ipcMain;
export const ipcRenderer = localIpcInstance.ipcRenderer;

// Mock other Electron exports
export const app = {
    getVersion: () => '1.0.0-portal',
    getPath: (name: string) => `/mock-path/${name}`,
};

export const shell = {
    openExternal: async () => {},
};

const portalWindows = new Set<any>();

export const registerPortalWindow = (win: any): void => {
    portalWindows.add(win);
};

export const unregisterPortalWindow = (win: any): void => {
    portalWindows.delete(win);
};

let saveFileHandle: any = null;
let portalExportHandler: ((bytes: Uint8Array, filename: string) => Promise<void>) | null = null;
let pendingPortalExport: Promise<{ error?: unknown }> = Promise.resolve({});
const portalOpenFileInputId = 'metadata-publisher-browser-file-input';

export const registerPortalExportHandler = (
    handler: ((bytes: Uint8Array, filename: string) => Promise<void>) | null
): void => {
    portalExportHandler = handler;
};

export const waitForPortalExportWrite = async (): Promise<void> => {
    const result = await pendingPortalExport;
    pendingPortalExport = Promise.resolve({});
    if (result.error) throw result.error;
};

const triggerDownload = (bytes: Uint8Array, filename: string) => {
    const blob = new Blob([bytes as any], { type: 'text/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
};

export const handleVirtualExportWrite = async (data: string | Uint8Array, filename = 'codebook.xml') => {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    if (portalExportHandler) {
        await portalExportHandler(bytes, filename);
        return;
    }
    if (saveFileHandle) {
        try {
            const writable = await saveFileHandle.createWritable();
            await writable.write(bytes);
            await writable.close();
            return;
        } catch (err) {
            console.error('Failed to write to save file handle, falling back to download', err);
        }
    }
    triggerDownload(bytes, filename);
};

const acceptExtensions = '.xml,.sav,.por,.dta,.rds,.sas7bdat,.xls,.xlsx';

const fileToVirtualPath = async (file: File): Promise<string> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const virtualPath = `/virtual/${file.name}`;
    writeFileSync(virtualPath, bytes);
    return virtualPath;
};

const chooseFileWithInput = (): Promise<{ canceled: boolean; filePaths: string[] }> => {
    return new Promise((resolve) => {
        const input = (
            document.getElementById(portalOpenFileInputId) as HTMLInputElement | null
        ) ?? document.createElement('input');

        if (!input.id) {
            input.id = portalOpenFileInputId;
            input.hidden = true;
            document.body.appendChild(input);
        }

        input.type = 'file';
        input.accept = acceptExtensions;
        input.value = '';

        let settled = false;
        const cleanup = () => {
            input.removeEventListener('change', handleSelection);
            input.removeEventListener('input', handleSelection);
            input.removeEventListener('cancel', handleCancel);
        };
        const finish = (result: { canceled: boolean; filePaths: string[] }) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(result);
        };
        const handleSelection = async () => {
            const file = input.files?.[0];
            if (!file) {
                finish({ canceled: true, filePaths: [] });
                return;
            }
            finish({ canceled: false, filePaths: [await fileToVirtualPath(file)] });
        };
        const handleCancel = () => {
            finish({ canceled: true, filePaths: [] });
        };

        input.addEventListener('change', handleSelection);
        input.addEventListener('input', handleSelection);
        input.addEventListener('cancel', handleCancel);
        input.click();
    });
};

export const dialog = {
    showErrorBox: (title: string, message: string) => {
        console.error(title, message);
        alert(`${title}\n\n${message}`);
    },
    showOpenDialog: async (win: any, options: any) => {
        return chooseFileWithInput();
    },
    showSaveDialog: async (win: any, options: any) => {
        if (portalExportHandler) {
            saveFileHandle = null;
            return { canceled: false, filePath: '/virtual/export.xml' };
        }
        try {
            if (typeof window !== 'undefined' && 'showSaveFilePicker' in window) {
                const handle = await (window as any).showSaveFilePicker({
                    suggestedName: options.defaultPath ? options.defaultPath.split('/').pop() : 'codebook.xml',
                    types: [{
                        description: 'DDI XML Codebook',
                        accept: { 'text/xml': ['.xml'] },
                    }],
                });
                saveFileHandle = handle;
                const virtualPath = `/virtual/export.xml`;
                return { canceled: false, filePath: virtualPath };
            }
        } catch (err: any) {
            if (err.name === 'AbortError') return { canceled: true, filePath: undefined };
        }

        saveFileHandle = null;
        const virtualPath = `/virtual/export.xml`;
        return { canceled: false, filePath: virtualPath };
    },
};

export class BrowserWindow {
    static getAllWindows(): any[] {
        return Array.from(portalWindows).filter((win) => !win?.isDestroyed?.());
    }

    static getFocusedWindow(): any | null {
        return BrowserWindow.getAllWindows()[0] ?? null;
    }
}
