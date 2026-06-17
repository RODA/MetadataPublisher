import type { Backend } from '../../backend';
import * as Types from '../codebook.types';
import * as metadataRBackend from '../runtime/rBackend';

type CodebookBackendActionsDeps = {
    reloadLoadedDataset: metadataRBackend.LoadedDatasetReloader;
};

export const createCodebookBackendActions = (deps: CodebookBackendActionsDeps) => {
    const loadDDIBundle: Types.LoadDDIBundle = (backend) => {
        return metadataRBackend.loadDDIBundle(backend);
    };

    const listVariableNames: Types.ListVariableNames = (backend) => {
        return metadataRBackend.listVariableNames(backend, deps.reloadLoadedDataset);
    };

    const listVariableMetadata: Types.ListVariableMetadata = (backend) => {
        return metadataRBackend.listVariableMetadata(backend, deps.reloadLoadedDataset);
    };

    const getVariableMetadataBatch: Types.GetVariableMetadataBatch = (backend, names) => {
        return metadataRBackend.getVariableMetadataBatch(
            backend,
            names,
            deps.reloadLoadedDataset
        );
    };

    const getVariableMetadataOne: Types.GetVariableMetadataOne = (backend, name) => {
        return metadataRBackend.getVariableMetadataOne(
            backend,
            name,
            deps.reloadLoadedDataset
        );
    };

    const describeVariable: Types.DescribeVariable = (backend, name, weightVariableName) => {
        return metadataRBackend.describeVariable(
            backend,
            name,
            weightVariableName,
            deps.reloadLoadedDataset
        );
    };

    const describeVariableStats: Types.DescribeVariableStats = (backend, name, weightVariableName) => {
        return metadataRBackend.describeVariableStats(
            backend,
            name,
            weightVariableName,
            deps.reloadLoadedDataset
        );
    };

    const updateVariableMeta: Types.UpdateVariableMeta = (backend, name, patch) => {
        return metadataRBackend.updateVariableMeta(
            backend,
            name,
            patch,
            deps.reloadLoadedDataset
        );
    };

    const updateVariableCategories: Types.UpdateVariableCategories = (backend, name, payload) => {
        return metadataRBackend.updateVariableCategories(
            backend,
            name,
            payload,
            deps.reloadLoadedDataset
        );
    };

    const updateVariableDocState: Types.UpdateVariableDocState = (backend, name, docState) => {
        return metadataRBackend.updateVariableDocState(
            backend,
            name,
            docState,
            deps.reloadLoadedDataset
        );
    };

    const applyCodebookCommand: Types.ApplyCodebookCommand = (backend, cmdJson) => {
        return metadataRBackend.applyCodebookCommand(backend, cmdJson);
    };

    const applyVariableDocCommand = (
        backend: Backend,
        name: string,
        cmdJson: string
    ) => {
        return metadataRBackend.applyVariableDocCommand(backend, name, cmdJson);
    };

    const applyVariableDocCommandToFragmentB64 = (
        backend: Backend,
        name: string,
        varB64: string,
        xmlns: string,
        cmdJson: string
    ) => {
        return metadataRBackend.applyVariableDocCommandToFragmentB64(
            backend,
            name,
            varB64,
            xmlns,
            cmdJson
        );
    };

    const persistVarHashesJsonVoid = (
        backend: Backend,
        hashesJson: string
    ) => {
        return metadataRBackend.persistVarHashesJsonVoid(backend, hashesJson);
    };

    return {
        applyCodebookCommand,
        applyVariableDocCommand,
        applyVariableDocCommandToFragmentB64,
        describeVariable,
        describeVariableStats,
        getVariableMetadataBatch,
        getVariableMetadataOne,
        listVariableMetadata,
        listVariableNames,
        loadDDIBundle,
        persistVarHashesJsonVoid,
        updateVariableCategories,
        updateVariableDocState,
        updateVariableMeta,
    };
};
