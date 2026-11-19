/** Bridges dataset spreadsheet mutations and content queries to the R backend. */

import type { IpcMain } from 'electron';
import type { Backend } from '../../modules/backend';
import { createLogger } from '../../library/logger';
import { IpcInvoke } from '../../transport/ipcRoutes';
import * as cdb from '../../modules/metadata/codebook';
import * as cdbact from '../../modules/metadata/codebookActions';

type VarXmlFragment = {
    xml: string;
    prefix: string;
    xmlns: string;
};

type DatasetEditorIpcOptions = {
    ensureVarFragmentFromBackend: (backend: Backend, varName: string) => Promise<string | null>;
    getBackend: () => Backend;
    ipcMain: IpcMain;
    readVarXmlFragmentFast: (varName: string) => Promise<VarXmlFragment | null>;
};

const log = createLogger('host:ipc:dataset-editor');

const errorMessage = (error: unknown): string => {
    return error instanceof Error ? error.message : String(error);
};

export const registerDatasetEditorIpc = (options: DatasetEditorIpcOptions): void => {
    const { ensureVarFragmentFromBackend, getBackend, ipcMain } = options;

    ipcMain.handle(IpcInvoke.getDatasetContent, async (
        _event,
        rowStart: number,
        rowCount: number,
        colStart: number,
        colCount: number
    ) => {
        try {
            const backend = getBackend();
            const res = await cdbact.getDatasetContent(backend, rowStart, rowCount, colStart, colCount) as any;
            if (res && res.columnsData) {
                // jsonlite auto_unbox emits scalar vectors for one-row windows.
                // Normalize them before indexing, or a string cell becomes its
                // first character and a true missing flag becomes false.
                const values = (value: any): any[] => Array.isArray(value) ? value : value == null ? [] : [value];
                res.rowNames = values(res.rowNames);
                const columnsData = res.columnsData.map((column: any) => ({
                    display: values(column.display), raw: values(column.raw),
                    declaredMissing: values(column.declaredMissing),
                }));
                const rows: any[][] = [];
                const actualRowCount = res.rowCount;
                const actualColCount = res.colCount;
                for (let r = 0; r < actualRowCount; r++) {
                    const rowCells: any[] = [];
                    for (let c = 0; c < actualColCount; c++) {
                        rowCells.push({
                            display: columnsData[c]?.display?.[r] ?? '',
                            raw: columnsData[c]?.raw?.[r] ?? '',
                            declaredMissing: columnsData[c]?.declaredMissing?.[r] === true
                        });
                    }
                    rows.push(rowCells);
                }
                res.rows = rows;
                delete res.columnsData;
            }
            return { ok: true, data: res };
        } catch (error) {
            log.error('failed to retrieve dataset content', { error });
            return { ok: false, error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.updateDatasetCell, async (
        _event,
        row: number,
        column: string,
        value: string
    ) => {
        try {
            cdb.markUserAction();
            const backend = getBackend();
            const res = await cdbact.updateDatasetCell(backend, row, column, value);
            if (!res.ok) return { ok: false, error: res.error || 'failed to update cell in R' };

            cdb.setDataDscrTouched(true);
            cdb.setCodebookDirty(true);

            // Evict from fast XML caches
            const name = String(column);
            const nextOverrides = new Map(cdb.getAllVarXmlOverrides());
            nextOverrides.delete(name);
            const nextFragments = new Map(cdb.getAllVarXmlFragments());
            nextFragments.delete(name);
            cdb.codebookStore.update({
                varXmlOverrides: nextOverrides,
                varXmlFragments: nextFragments
            });

            // Regenerate the variable fragment from the R backend (which recalculates the stats)
            const built = await ensureVarFragmentFromBackend(backend, name);
            if (built) {
                await cdbact.persistVarFragmentAndOrder(name, built);
                cdb.setVarXmlOverride(name, built);
                cdb.setVarXmlFragment(name, built);
            }

            cdbact.scheduleShadowRebuild();

            return { ok: true };
        } catch (error) {
            log.error('failed to update dataset cell', { column, row, error });
            return { ok: false, error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.addDatasetColumn, async (
        _event,
        columnName: string,
        positionOverride: string,
        targetColumn: string | null
    ) => {
        try {
            cdb.markUserAction();
            const backend = getBackend();
            const currentOrder = await cdbact.currentDocumentVariableOrder(backend);
            const res = await cdbact.addDatasetColumn(backend, columnName, positionOverride, targetColumn);
            if (!res.ok) return { ok: false, error: res.error || 'failed to add column in R' };

            const newVarName = String(res.name);
            cdb.setDataDscrTouched(true);
            cdb.setCodebookDirty(true);

            // Reconcile variable order
            let targetIdx = currentOrder.length;
            if (targetColumn && currentOrder.includes(targetColumn)) {
                const idx = currentOrder.indexOf(targetColumn);
                targetIdx = positionOverride === 'before' ? idx : idx + 1;
            }
            currentOrder.splice(targetIdx, 0, newVarName);
            await cdbact.setVarFragmentOrderAndPersistVoid(currentOrder, true);

            // Generate default XML fragment for the new variable
            const built = await ensureVarFragmentFromBackend(backend, newVarName);
            if (built) {
                await cdbact.persistVarFragmentAndOrder(newVarName, built);
                cdb.setVarXmlOverride(newVarName, built);
                cdb.setVarXmlFragment(newVarName, built);
            }

            cdbact.scheduleShadowRebuild();

            return { ok: true, name: newVarName };
        } catch (error) {
            log.error('failed to add dataset column', { columnName, error });
            return { ok: false, error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.removeDatasetColumn, async (
        _event,
        columnName: string
    ) => {
        try {
            cdb.markUserAction();
            const backend = getBackend();
            const currentOrder = await cdbact.currentDocumentVariableOrder(backend);
            const res = await cdbact.removeDatasetColumn(backend, columnName);
            if (!res.ok) return { ok: false, error: res.error || 'failed to remove column in R' };

            const name = String(columnName);
            cdb.setDataDscrTouched(true);
            cdb.setCodebookDirty(true);

            // Reconcile variable order
            const nextOrder = currentOrder.filter((n) => n !== name);
            await cdbact.setVarFragmentOrderAndPersistVoid(nextOrder, true);

            // Remove from XML caches
            const nextOverrides = new Map(cdb.getAllVarXmlOverrides());
            nextOverrides.delete(name);
            const nextFragments = new Map(cdb.getAllVarXmlFragments());
            nextFragments.delete(name);
            cdb.codebookStore.update({
                varXmlOverrides: nextOverrides,
                varXmlFragments: nextFragments
            });

            cdbact.scheduleShadowRebuild();

            return { ok: true };
        } catch (error) {
            log.error('failed to remove dataset column', { columnName, error });
            return { ok: false, error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.insertRow, async (
        _event,
        rowIdx: number,
        positionOverride: string
    ) => {
        try {
            cdb.markUserAction();
            const backend = getBackend();
            const res = await cdbact.insertRow(backend, rowIdx, positionOverride);
            if (!res.ok) return { ok: false, error: res.error || 'failed to insert row in R' };

            cdb.setDataDscrTouched(true);
            cdb.setCodebookDirty(true);

            // Since row addition modifies dimensions and stats, we must clear all variable caches
            // to ensure statistics (e.g. min, max, missingness) are correctly computed.
            const nextOverrides = new Map<string, any>();
            const nextFragments = new Map<string, any>();
            cdb.codebookStore.update({
                varXmlOverrides: nextOverrides,
                varXmlFragments: nextFragments
            });

            cdbact.scheduleShadowRebuild();

            return { ok: true };
        } catch (error) {
            log.error('failed to insert row', { rowIdx, error });
            return { ok: false, error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.removeRow, async (
        _event,
        rowIdx: number
    ) => {
        try {
            cdb.markUserAction();
            const backend = getBackend();
            const res = await cdbact.removeRow(backend, rowIdx);
            if (!res.ok) return { ok: false, error: res.error || 'failed to remove row in R' };

            cdb.setDataDscrTouched(true);
            cdb.setCodebookDirty(true);

            // Since row removal modifies dimensions and stats, we must clear all variable caches
            // to ensure statistics are correctly computed.
            const nextOverrides = new Map<string, any>();
            const nextFragments = new Map<string, any>();
            cdb.codebookStore.update({
                varXmlOverrides: nextOverrides,
                varXmlFragments: nextFragments
            });

            cdbact.scheduleShadowRebuild();

            return { ok: true };
        } catch (error) {
            log.error('failed to remove row', { rowIdx, error });
            return { ok: false, error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.updateRowName, async (
        _event,
        rowIdx: number,
        newName: string
    ) => {
        try {
            cdb.markUserAction();
            const backend = getBackend();
            const res = await cdbact.updateRowName(backend, rowIdx, newName);
            if (!res.ok) return { ok: false, error: res.error || 'failed to rename row in R' };

            cdb.setCodebookDirty(true);

            return { ok: true };
        } catch (error) {
            log.error('failed to update row name', { rowIdx, error });
            return { ok: false, error: errorMessage(error) };
        }
    });

    ipcMain.handle(IpcInvoke.sortRows, async (
        _event,
        columnName: string,
        decreasing: boolean
    ) => {
        try {
            cdb.markUserAction();
            const backend = getBackend();
            const res = await cdbact.sortRows(backend, columnName, decreasing);
            if (!res.ok) return { ok: false, error: res.error || 'failed to sort rows in R' };

            cdb.setCodebookDirty(true);

            return { ok: true };
        } catch (error) {
            log.error('failed to sort rows', { columnName, error });
            return { ok: false, error: errorMessage(error) };
        }
    });
};
