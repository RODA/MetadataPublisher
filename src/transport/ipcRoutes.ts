/** Central registry of invoke, send, and host-to-renderer event channel names. */

export const IpcInvoke = {
    addDatasetColumn: 'add-dataset-column',
    applyCodebookCommand: 'apply-codebook-command',
    applyVariableDocCommand: 'apply-variable-doc-command',
    ddiGetElement: 'ddi-get-element',
    ddiGlobalAttributes: 'get-ddi-global-attributes',
    ddiInsertElement: 'ddi-insert-element',
    ddiSearchElements: 'ddi-search-elements',
    ddiTree: 'get-ddi-tree',
    ddiElements: 'get-ddi-elements',
    describeVariable: 'describe-variable',
    describeVariableStats: 'describe-variable-stats',
    documentLanguageConfirm: 'confirm-document-language-reviews',
    documentLanguageGet: 'get-document-language',
    documentLanguageSet: 'set-document-language',
    fontScaleGet: 'get-font-scale',
    fontScaleSet: 'set-font-scale',
    getAboutInfo: 'get-about-info',
    getDatasetContent: 'get-dataset-content',
    getTreeLabelMode: 'get-tree-label-mode',
    getXmlCodebook: 'get-xmlcodebook',
    insertRow: 'insert-row',
    loadDroppedFile: 'load-dropped-file',
    monolangGet: 'get-monolang',
    primeVariableFragmentsBatch: 'prime-variable-fragments-batch',
    removeDatasetColumn: 'remove-dataset-column',
    removeRow: 'remove-row',
    sortRows: 'sort-rows',
    splitDatasetGet: 'get-dataset-split',
    splitDocGet: 'get-doc-split',
    splitMetaGet: 'get-meta-split',
    updateDatasetCell: 'update-dataset-cell',
    updateRowName: 'update-row-name',
    updateVariableCategories: 'update-variable-categories',
    updateVariableDocState: 'update-variable-doc-state',
    updateVariableMeta: 'update-variable-meta',
    variableCategoriesFromFragment: 'get-variable-categories-from-fragment',
    variableLanguageProjection: 'get-variable-language-projection',
    variableMetaBatch: 'get-variable-meta-batch',
    variableMetadata: 'get-variable-metadata',
    variableNames: 'get-variable-names',
    variableOrderSet: 'set-variable-order',
    variableXmlFragment: 'get-variable-xml-fragment',
} as const;

export const IpcSend = {
    sendTo: 'send-to',
    appUpdateAction: 'app-update-action',
    splitDatasetSet: 'set-dataset-split',
    splitDocSet: 'set-doc-split',
    splitMetaSet: 'set-meta-split',
} as const;

export const IpcEvent = {
    appUpdateState: 'app-update-state',
    fontScaleChanged: 'fontScaleChanged',
    i18nLanguageChanged: 'i18nLanguageChanged',
    documentLanguageChanged: 'documentLanguageChanged',
    monolangChanged: 'monolangChanged',
    pickerOptions: 'pickerOptions',
    treeLabelModeChanged: 'treeLabelModeChanged',
} as const;

export type IpcInvokeRoute = typeof IpcInvoke[keyof typeof IpcInvoke];
export type IpcSendRoute = typeof IpcSend[keyof typeof IpcSend];
export type IpcEventRoute = typeof IpcEvent[keyof typeof IpcEvent];
