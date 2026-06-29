import { h } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';

export type DatasetColumn = {
    name: string;
    type: string;
    decimals: number;
};

export type DatasetCell = {
    display: string;
    raw: string;
    declaredMissing: boolean;
};

export type DatasetContent = {
    rowStart: number;
    rowCount: number;
    totalRowCount: number;
    colStart: number;
    colCount: number;
    totalColumnCount: number;
    columns: DatasetColumn[];
    rowNames: string[];
    rows: DatasetCell[][];
};

export type DataEditorViewProps = {
    content: DatasetContent;
    isLoading: boolean;
    onCellEdit: (rowIdx: number, columnName: string, value: string) => Promise<boolean>;
    onAddColumn: (columnName: string, position: 'before' | 'after', targetColumn: string | null) => Promise<boolean>;
    onRemoveColumn: (columnName: string) => Promise<boolean>;
    onAddRow: (rowIdx: number, position: 'before' | 'after') => Promise<boolean>;
    onRemoveRow: (rowIdx: number) => Promise<boolean>;
    onSort: (columnName: string, decreasing: boolean) => Promise<boolean>;
    onScroll: (scrollTop: number, scrollLeft: number, clientWidth: number, clientHeight: number) => void;
    t: (key: string) => string;
};

const ROW_HEIGHT = 36;
const COL_WIDTH = 120;
const INDEX_WIDTH = 60;

export const DataEditorView = ({
    content,
    isLoading,
    onCellEdit,
    onAddColumn,
    onRemoveColumn,
    onAddRow,
    onRemoveRow,
    onSort,
    onScroll,
    t,
}: DataEditorViewProps) => {
    const {
        rowStart,
        totalRowCount,
        colStart,
        totalColumnCount,
        columns,
        rowNames,
        rows,
    } = content;

    const wrapperRef = useRef<HTMLDivElement>(null);

    // Local editing state
    const [editingCell, setEditingCell] = useState<{ rowIndex: number; columnName: string } | null>(null);
    const [editValue, setEditValue] = useState<string>('');
    const editInputRef = useRef<HTMLInputElement>(null);

    // Context menu state
    const [contextMenu, setContextMenu] = useState<{
        x: number;
        y: number;
        type: 'cell' | 'col' | 'row';
        rowIdx?: number;
        columnName?: string;
    } | null>(null);

    // Modal dialog state
    const [showAddColDialog, setShowAddColDialog] = useState<boolean>(false);
    const [newColName, setNewColName] = useState<string>('');
    const [addColTarget, setAddColTarget] = useState<string | null>(null);
    const [addColPos, setAddColPos] = useState<'before' | 'after'>('after');

    // Local selection state
    const [selectedCell, setSelectedCell] = useState<{ rowIndex: number; columnName: string } | null>(null);

    // Auto-focus the input when entering edit mode and place the caret at the end of the text
    useEffect(() => {
        if (editingCell && editInputRef.current) {
            editInputRef.current.focus();
            const len = editInputRef.current.value.length;
            editInputRef.current.setSelectionRange(len, len);
        }
    }, [editingCell]);

    // Close menus on click outside
    useEffect(() => {
        const handleClickOutside = () => {
            setContextMenu(null);
        };
        window.addEventListener('click', handleClickOutside);
        return () => window.removeEventListener('click', handleClickOutside);
    }, []);

    // Reset scroll and selection on dataset reload
    useEffect(() => {
        if (rowStart === 1 && colStart === 1 && wrapperRef.current) {
            wrapperRef.current.scrollTop = 0;
            wrapperRef.current.scrollLeft = 0;
            setSelectedCell(null);
        }
    }, [rowStart, colStart]);

    const handleScroll = () => {
        if (wrapperRef.current) {
            const { scrollTop, scrollLeft, clientWidth, clientHeight } = wrapperRef.current;
            onScroll(scrollTop, scrollLeft, clientWidth, clientHeight);
        }
    };

    const handleCellClick = (rowIndex: number, columnName: string, currentValue: string) => {
        if (isLoading) return;
        setEditingCell({ rowIndex, columnName });
        setEditValue(currentValue);
    };

    const handleCellSubmit = async () => {
        if (!editingCell) return;
        const { rowIndex, columnName } = editingCell;
        setEditingCell(null);
        await onCellEdit(rowIndex, columnName, editValue);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
            handleCellSubmit();
        } else if (e.key === 'Escape') {
            setEditingCell(null);
        }
    };

    const triggerAddColumn = (targetColumn: string | null, pos: 'before' | 'after') => {
        setAddColTarget(targetColumn);
        setAddColPos(pos);
        setNewColName('');
        setShowAddColDialog(true);
    };

    const submitAddColumn = async () => {
        if (!newColName.trim()) return;
        setShowAddColDialog(false);
        await onAddColumn(newColName.trim(), addColPos, addColTarget);
    };

    const handleContextMenu = (
        e: MouseEvent,
        type: 'cell' | 'col' | 'row',
        rowIdx?: number,
        columnName?: string
    ) => {
        e.preventDefault();
        e.stopPropagation();
        if (isLoading) return;

        // Position menu relative to the viewport accounting for scroll offsets
        const rect = wrapperRef.current?.getBoundingClientRect();
        const scrollTop = wrapperRef.current?.scrollTop || 0;
        const scrollLeft = wrapperRef.current?.scrollLeft || 0;
        const x = e.clientX - (rect?.left || 0) + scrollLeft;
        const y = e.clientY - (rect?.top || 0) + scrollTop;

        setContextMenu({
            x,
            y,
            type,
            rowIdx,
            columnName
        });
    };

    // Calculate canvas size to drive scrollbars
    const canvasWidth = INDEX_WIDTH + totalColumnCount * COL_WIDTH;
    const canvasHeight = (totalRowCount + 1) * ROW_HEIGHT;

    // Calculate positioning for absolute overlay table
    const overlayTop = (rowStart - 1) * ROW_HEIGHT;
    const overlayLeft = (colStart - 1) * COL_WIDTH;
    const overlayWidth = INDEX_WIDTH + columns.length * COL_WIDTH;

    return (
        <div class="data-editor-container">
            {isLoading && (
                <div class="editor-loading-overlay-mini">
                    <div class="spinner-mini"></div>
                </div>
            )}

            {/* Virtual Scroll Area */}
            <div
                ref={wrapperRef}
                class="data-editor-grid-wrapper"
                onScroll={handleScroll}
            >
                <div
                    class="dataset-sheet__canvas"
                    style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px` }}
                >
                    <div
                        class="dataset-sheet__overlay"
                        style={{
                            top: `${overlayTop}px`,
                            left: `${overlayLeft}px`,
                            width: `${overlayWidth}px`
                        }}
                    >
                        <table class="data-editor-grid">
                            <colgroup>
                                <col style={{ width: `${INDEX_WIDTH}px` }} />
                                {columns.map((col) => (
                                    <col key={col.name} style={{ width: `${COL_WIDTH}px` }} />
                                ))}
                            </colgroup>
                            <thead>
                                <tr>
                                    <th class="row-header-corner-cell"></th>
                                    {columns.map((col) => (
                                        <th
                                            key={col.name}
                                            class="col-header-cell"
                                            onContextMenu={(e) => handleContextMenu(e, 'col', undefined, col.name)}
                                        >
                                            <div class="col-header-content">
                                                <span class="col-name-label" title={col.name}>
                                                    {col.name}
                                                </span>
                                            </div>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rowNames.map((rName, rIdx) => {
                                    const actualRowIdx = rowStart + rIdx;
                                    return (
                                        <tr key={actualRowIdx}>
                                            <td
                                                class="row-header-cell"
                                                onContextMenu={(e) => handleContextMenu(e, 'row', actualRowIdx)}
                                            >
                                                <div class="row-header-content">
                                                    <span class="row-index-label">{actualRowIdx}</span>
                                                </div>
                                            </td>
                                            {columns.map((col, cIdx) => {
                                                const cell = rows[rIdx]?.[cIdx] || { display: '', raw: '', declaredMissing: false };
                                                const isEditing = editingCell?.rowIndex === rIdx && editingCell?.columnName === col.name;
                                                const isSelected = selectedCell?.rowIndex === rIdx && selectedCell?.columnName === col.name;

                                                return (
                                                    <td
                                                        key={col.name}
                                                        class={`grid-cell${cell.declaredMissing ? ' cell-missing' : ''}${isSelected ? ' cell-selected' : ''}`}
                                                        onClick={() => setSelectedCell({ rowIndex: rIdx, columnName: col.name })}
                                                        onDblClick={() => handleCellClick(rIdx, col.name, cell.raw)}
                                                        onContextMenu={(e) => {
                                                            setSelectedCell({ rowIndex: rIdx, columnName: col.name });
                                                            handleContextMenu(e, 'cell', actualRowIdx, col.name);
                                                        }}
                                                    >
                                                        {isEditing ? (
                                                            <input
                                                                ref={editInputRef}
                                                                class="cell-editor-input"
                                                                value={editValue}
                                                                onInput={(e) => setEditValue((e.target as HTMLInputElement).value)}
                                                                onBlur={handleCellSubmit}
                                                                onKeyDown={handleKeyDown}
                                                            />
                                                        ) : (
                                                            <span class="cell-value">{cell.display}</span>
                                                        )}
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Right-Click Context Menu */}
                {contextMenu && (
                    <div
                        class="editor-dropdown-menu context-menu"
                        style={{
                            left: `${contextMenu.x}px`,
                            top: `${contextMenu.y}px`
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {contextMenu.type === 'col' && (
                            <>
                                <button onClick={() => { setContextMenu(null); onSort(contextMenu.columnName!, false); }}>
                                    ▲ {t('editor.sort_asc') || 'Sort Ascending'}
                                </button>
                                <button onClick={() => { setContextMenu(null); onSort(contextMenu.columnName!, true); }}>
                                    ▼ {t('editor.sort_desc') || 'Sort Descending'}
                                </button>
                                <hr />
                                <button onClick={() => { setContextMenu(null); triggerAddColumn(contextMenu.columnName!, 'before'); }}>
                                    + {t('editor.add_var_before') || 'Insert Variable Before'}
                                </button>
                                <button onClick={() => { setContextMenu(null); triggerAddColumn(contextMenu.columnName!, 'after'); }}>
                                    + {t('editor.add_var_after') || 'Insert Variable After'}
                                </button>
                                <hr />
                                <button class="danger-item" onClick={() => { setContextMenu(null); onRemoveColumn(contextMenu.columnName!); }}>
                                    🗑 {t('editor.delete_var') || 'Delete Variable'}
                                </button>
                            </>
                        )}

                        {contextMenu.type === 'row' && (
                            <>
                                <button onClick={() => { setContextMenu(null); onAddRow(contextMenu.rowIdx!, 'before'); }}>
                                    + {t('editor.insert_row_above') || 'Insert Row Above'}
                                </button>
                                <button onClick={() => { setContextMenu(null); onAddRow(contextMenu.rowIdx!, 'after'); }}>
                                    + {t('editor.insert_row_below') || 'Insert Row Below'}
                                </button>
                                <hr />
                                <button class="danger-item" onClick={() => { setContextMenu(null); onRemoveRow(contextMenu.rowIdx!); }}>
                                    🗑 {t('editor.delete_row') || 'Delete Row'}
                                </button>
                            </>
                        )}

                        {contextMenu.type === 'cell' && (
                            <>
                                <button onClick={() => { setContextMenu(null); handleCellClick(contextMenu.rowIdx! - rowStart, contextMenu.columnName!, rows[contextMenu.rowIdx! - rowStart]?.[columns.findIndex(c => c.name === contextMenu.columnName!)]?.raw || ''); }}>
                                    ✏️ {t('editor.edit_cell') || 'Edit Cell'}
                                </button>
                                <hr />
                                <button onClick={() => { setContextMenu(null); onAddRow(contextMenu.rowIdx!, 'before'); }}>
                                    + {t('editor.insert_row_above') || 'Insert Row Above'}
                                </button>
                                <button onClick={() => { setContextMenu(null); onAddRow(contextMenu.rowIdx!, 'after'); }}>
                                    + {t('editor.insert_row_below') || 'Insert Row Below'}
                                </button>
                                <hr />
                                <button class="danger-item" onClick={() => { setContextMenu(null); onRemoveRow(contextMenu.rowIdx!); }}>
                                    🗑 {t('editor.delete_row') || 'Delete Row'}
                                </button>
                            </>
                        )}
                    </div>
                )}
            </div>

            {/* Modal Dialog for Add Variable */}
            {showAddColDialog && (
                <div class="editor-modal-overlay">
                    <div class="editor-modal-box">
                        <h3>{t('editor.add_var_title') || 'Add New Variable'}</h3>
                        <p>{t('editor.add_var_desc') || 'Enter a unique name for the new variable:'}</p>
                        <input
                            type="text"
                            class="editor-input-field"
                            placeholder="e.g. V_new"
                            value={newColName}
                            onInput={(e) => setNewColName((e.target as HTMLInputElement).value)}
                            onKeyDown={(e) => e.key === 'Enter' && submitAddColumn()}
                        />
                        <div class="modal-buttons">
                            <button class="editor-btn action-btn text-btn" onClick={() => setShowAddColDialog(false)}>
                                {t('editor.cancel') || 'Cancel'}
                            </button>
                            <button
                                class="editor-btn action-btn primary-action"
                                onClick={submitAddColumn}
                                disabled={!newColName.trim()}
                            >
                                {t('editor.create') || 'Create'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
