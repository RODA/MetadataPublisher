/** Exposes read-only DDI schema lookup and search operations to renderers. */

import type { IpcMain } from 'electron';
import { IpcInvoke } from '../../transport/ipcRoutes';
import type { SearchOptions } from '../../modules/metadata/codebook.types';
import * as cdb from '../../modules/metadata/codebook';

type RegisterDdiLookupIpcOptions = {
    ipcMain: IpcMain;
};

export const registerDdiLookupIpc = (options: RegisterDdiLookupIpcOptions): void => {
    const { ipcMain } = options;

    ipcMain.handle(IpcInvoke.ddiElements, () => cdb.getDDIElements());
    ipcMain.handle(IpcInvoke.ddiTree, () => cdb.getDDITree());
    ipcMain.handle(IpcInvoke.ddiGlobalAttributes, () => cdb.getDDIGlobalAttributes());
    ipcMain.handle(IpcInvoke.ddiSearchElements, (_event, query: unknown, opts: unknown) => {
        const q = typeof query === 'string' ? query : '';
        const searchOptions = (opts && typeof opts === 'object') ? opts as SearchOptions : undefined;
        return cdb.searchDDIElements(q, searchOptions);
    });
    ipcMain.handle(IpcInvoke.ddiGetElement, (_event, name: unknown) => {
        const key = typeof name === 'string' ? name : '';
        if (!key) return null;
        return cdb.getDDIElement(key);
    });
};
