import type { IpcMain } from 'electron';
import { IpcInvoke, IpcSend } from '../../transport/ipcRoutes';

type SettingsStore = {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
};

type RegisterLayoutSettingsIpcOptions = {
    ipcMain: IpcMain;
    settings: SettingsStore;
};

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

export const registerLayoutSettingsIpc = (options: RegisterLayoutSettingsIpcOptions): void => {
    const { ipcMain, settings } = options;

    ipcMain.handle(IpcInvoke.splitDatasetGet, () => {
        let topLeft = 0.5, top = 0.5;
        try {
            const v = settings.get('dsSplit') as any;
            if (v && typeof v === 'object') {
                const lfTop = Number((v as any).topLeft ?? (v as any).left);
                const tf = Number(v.top);
                if (!Number.isNaN(lfTop) && lfTop > 0 && lfTop < 1) topLeft = lfTop;
                if (!Number.isNaN(tf) && tf > 0 && tf < 1) top = tf;
            }
        } catch {}
        return { topLeft, top };
    });

    ipcMain.on(IpcSend.splitDatasetSet, (_event, topLeftFrac: unknown, topFrac: unknown) => {
        let topLeft = Number(topLeftFrac);
        let top = Number(topFrac);
        if (
            Number.isFinite(topLeft) && Number.isFinite(top) &&
            topLeft > 0 && topLeft < 1 && top > 0 && top < 1
        ) {
            topLeft = round3(topLeft); top = round3(top);
            try { settings.set('dsSplit', { topLeft, top }); } catch {}
        }
    });

    ipcMain.handle(IpcInvoke.splitMetaGet, () => {
        let top = 0.55, left = 0.5;
        try {
            const v = settings.get('metaSplit') as any;
            if (v && typeof v === 'object') {
                const t = Number(v.top);
                const l = Number(v.left);
                if (!Number.isNaN(t) && t > 0 && t < 1) top = t;
                if (!Number.isNaN(l) && l > 0 && l < 1) left = l;
            }
        } catch {}
        return { top, left };
    });

    ipcMain.on(IpcSend.splitMetaSet, (_event, topFrac: unknown, leftFrac: unknown) => {
        let top = Number(topFrac);
        let left = Number(leftFrac);
        if (
            Number.isFinite(top) && Number.isFinite(left) &&
            top > 0 && top < 1 && left > 0 && left < 1
        ) {
            top = round3(top); left = round3(left);
            try { settings.set('metaSplit', { top, left }); } catch {}
        }
    });

    ipcMain.handle(IpcInvoke.splitDocGet, () => {
        let left = 0.5;
        try {
            const v = settings.get('docSplit') as any;
            if (v && typeof v === 'object') {
                const l = Number(v.left);
                if (!Number.isNaN(l) && l > 0 && l < 1) left = l;
            }
        } catch {}
        return { left };
    });

    ipcMain.on(IpcSend.splitDocSet, (_event, leftFrac: unknown) => {
        let left = Number(leftFrac);
        if (Number.isFinite(left) && left > 0 && left < 1) {
            left = round3(left);
            try { settings.set('docSplit', { left }); } catch {}
        }
    });

    ipcMain.handle(IpcInvoke.getTreeLabelMode, () => {
        const v = settings.get('treeLabelMode');
        const mode = (v === 'name' || v === 'title' || v === 'both') ? (v as string) : 'both';
        return mode;
    });
};
