import { h, render } from 'preact';
import { invokeTypedMain } from '../../transport/appClient';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { i18n } from '../../i18n';
import { coms } from '../../modules/coms';
import { createLifecycleOwnerRegistry } from './lifecycleOwners';
import { DataEditorView, DatasetContent } from './dataEditorView';
import { getRendererDatasetSelectedVariable, getLastRendererDatasetSelectedVariable } from './datasetSelectionState';

const dataEditorOwners = createLifecycleOwnerRegistry();
let dataEditorArea: HTMLElement | null = null;

const state = {
    rowStart: 1,
    colStart: 1,
    rowCount: 50,
    colCount: 20,
    isLoading: false,
    content: null as DatasetContent | null,
};

const getDefaultContent = (): DatasetContent => ({
    rowStart: 1,
    rowCount: 0,
    totalRowCount: 0,
    colStart: 1,
    colCount: 0,
    totalColumnCount: 0,
    columns: [],
    rowNames: [],
    rows: [],
});

export const initDataEditor = (): void => {
    dataEditorArea = document.getElementById('dataEditorArea');
    if (!dataEditorArea) return;

    const owner = dataEditorOwners.begin('data-editor-lifecycle');

    // Subscribe to codebook loaded events to reset and reload
    owner.onDispose(coms.on('xmlcodebook', () => {
        resetPagination();
        void loadDatasetContent();
    }));

    owner.onDispose(coms.on('newDocument', () => {
        resetPagination();
        void loadDatasetContent();
    }));

    // Trigger initial load if a dataset is already loaded
    void loadDatasetContent();
};

let pendingScroll: { scrollTop: number; scrollLeft: number; clientWidth: number; clientHeight: number } | null = null;

const resetPagination = () => {
    state.rowStart = 1;
    state.colStart = 1;
    state.rowCount = 50;
    state.colCount = 20;
    pendingScroll = null;
};

const loadDatasetContent = async (): Promise<void> => {
    if (!dataEditorArea) return;

    state.isLoading = true;
    renderEditor();

    try {
        const res = await invokeTypedMain(
            IpcInvoke.getDatasetContent,
            state.rowStart,
            state.rowCount,
            state.colStart,
            state.colCount
        );
        if (res.ok && res.data) {
            state.content = res.data;
        } else {
            state.content = null;
        }
    } catch (error) {
        console.error('Failed to load dataset content', error);
        state.content = null;
    } finally {
        state.isLoading = false;
        renderEditor();

        // If a scroll occurred while we were loading, process the queued check immediately
        if (pendingScroll) {
            const { scrollTop, scrollLeft, clientWidth, clientHeight } = pendingScroll;
            pendingScroll = null;
            checkAndLoadViewport(scrollTop, scrollLeft, clientWidth, clientHeight);
        }
    }
};

const checkAndLoadViewport = (scrollTop: number, scrollLeft: number, clientWidth: number, clientHeight: number) => {
    if (state.isLoading) {
        pendingScroll = { scrollTop, scrollLeft, clientWidth, clientHeight };
        return;
    }

    const rowHeight = 36;
    const colWidth = 120;

    const visibleRows = Math.ceil(clientHeight / rowHeight);
    const visibleCols = Math.ceil(clientWidth / colWidth);

    const startRow = Math.floor(scrollTop / rowHeight) + 1;
    const endRow = startRow + visibleRows;

    const startCol = Math.floor(scrollLeft / colWidth) + 1;
    const endCol = startCol + visibleCols;

    const totalRows = state.content?.totalRowCount ?? 0;
    const totalCols = state.content?.totalColumnCount ?? 0;

    const loadedRowStart = state.content?.rowStart ?? 1;
    const loadedColStart = state.content?.colStart ?? 1;
    const loadedRowEnd = loadedRowStart + (state.content?.rowCount ?? 0) - 1;
    const loadedColEnd = loadedColStart + (state.content?.colCount ?? 0) - 1;

    let needsReload = false;

    // Check vertical boundaries (with 5-row threshold buffer)
    if (startRow < loadedRowStart + 5 && loadedRowStart > 1) {
        needsReload = true;
    } else if (endRow > loadedRowEnd - 5 && loadedRowEnd < totalRows) {
        needsReload = true;
    }

    // Check horizontal boundaries (with 2-column threshold buffer)
    if (startCol < loadedColStart + 2 && loadedColStart > 1) {
        needsReload = true;
    } else if (endCol > loadedColEnd - 2 && loadedColEnd < totalCols) {
        needsReload = true;
    }

    if (needsReload) {
        const overscanRows = 25;
        const overscanCols = 10;

        state.rowStart = Math.max(1, startRow - overscanRows);
        state.colStart = Math.max(1, startCol - overscanCols);
        state.rowCount = visibleRows + 2 * overscanRows;
        state.colCount = visibleCols + 2 * overscanCols;

        void loadDatasetContent();
    }
};

const renderEditor = () => {
    if (!dataEditorArea) return;

    const content = state.content || getDefaultContent();

    render(
        h(DataEditorView, {
            content,
            isLoading: state.isLoading,
            t: (key) => i18n.t(key),
            onScroll: (scrollTop, scrollLeft, clientWidth, clientHeight) => {
                checkAndLoadViewport(scrollTop, scrollLeft, clientWidth, clientHeight);
            },
            onCellEdit: async (rowIdx, columnName, value) => {
                const actualRow = content.rowStart + rowIdx;
                try {
                    const res = await invokeTypedMain(IpcInvoke.updateDatasetCell, actualRow, columnName, value);
                    if (res.ok) {
                        void loadDatasetContent();

                        // If the edited variable is currently selected (or was the last selected variable), trigger a full details update
                        const selectedVar = getRendererDatasetSelectedVariable() || getLastRendererDatasetSelectedVariable();
                        if (selectedVar === columnName) {
                            coms.emit('reloadVariableDetails', columnName);
                            coms.emit('docVarChanged');
                        }
                        return true;
                    }
                } catch (error) {
                    console.error('Failed to edit cell', error);
                }
                return false;
            },
            onAddColumn: async (columnName, position, targetColumn) => {
                try {
                    const res = await invokeTypedMain(IpcInvoke.addDatasetColumn, columnName, position, targetColumn);
                    if (res.ok) {
                        // Notify variable list to refresh
                        coms.emit('docVarChanged');
                        void loadDatasetContent();
                        return true;
                    }
                } catch (error) {
                    console.error('Failed to add column', error);
                }
                return false;
            },
            onRemoveColumn: async (columnName) => {
                try {
                    const res = await invokeTypedMain(IpcInvoke.removeDatasetColumn, columnName);
                    if (res.ok) {
                        // Notify variable list to refresh
                        coms.emit('docVarChanged');
                        void loadDatasetContent();
                        return true;
                    }
                } catch (error) {
                    console.error('Failed to remove column', error);
                }
                return false;
            },
            onAddRow: async (rowIdx, position) => {
                try {
                    const res = await invokeTypedMain(IpcInvoke.insertRow, rowIdx, position);
                    if (res.ok) {
                        void loadDatasetContent();

                        // Refresh active details if any
                        const selectedVar = getRendererDatasetSelectedVariable() || getLastRendererDatasetSelectedVariable();
                        if (selectedVar) {
                            coms.emit('reloadVariableDetails', selectedVar);
                            coms.emit('docVarChanged');
                        }
                        return true;
                    }
                } catch (error) {
                    console.error('Failed to add row', error);
                }
                return false;
            },
            onRemoveRow: async (rowIdx) => {
                try {
                    const res = await invokeTypedMain(IpcInvoke.removeRow, rowIdx);
                    if (res.ok) {
                        void loadDatasetContent();

                        // Refresh active details if any
                        const selectedVar = getRendererDatasetSelectedVariable() || getLastRendererDatasetSelectedVariable();
                        if (selectedVar) {
                            coms.emit('reloadVariableDetails', selectedVar);
                            coms.emit('docVarChanged');
                        }
                        return true;
                    }
                } catch (error) {
                    console.error('Failed to remove row', error);
                }
                return false;
            },
            onSort: async (columnName, decreasing) => {
                try {
                    const res = await invokeTypedMain(IpcInvoke.sortRows, columnName, decreasing);
                    if (res.ok) {
                        void loadDatasetContent();
                        return true;
                    }
                } catch (error) {
                    console.error('Failed to sort rows', error);
                }
                return false;
            },
        }),
        dataEditorArea
    );
};
