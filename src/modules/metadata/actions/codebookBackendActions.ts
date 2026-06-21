/** Runs backend metadata queries and normalizes their results for codebook consumers. */

import * as Types from '../codebook.types';
import * as metadataRBackend from '../runtime/rBackend';

type CodebookBackendActionsDeps = {
    reloadLoadedDataset: metadataRBackend.LoadedDatasetReloader;
};

export const createCodebookBackendActions = (deps: CodebookBackendActionsDeps) => {
    // Keep the recovery policy outside the R adapter. This thin facade gives
    // every dataset-dependent query the same reload callback without making
    // callers know how an interrupted backend session is repaired.
    const loadDDIBundle: Types.LoadDDIBundle = (backend) => {
        return metadataRBackend.loadDDIBundle(backend);
    };

    const loadDDIBundleResult: Types.LoadDDIBundleResultLoader = (backend) => {
        return metadataRBackend.loadDDIBundleResult(backend);
    };

    const listVariableNames: Types.ListVariableNames = (backend) => {
        return metadataRBackend.listVariableNames(backend, deps.reloadLoadedDataset);
    };

    const listVariableMetadata: Types.ListVariableMetadata = (backend) => {
        return metadataRBackend.listVariableMetadata(backend, deps.reloadLoadedDataset);
    };

    const getVariableMetadataBatch: Types.GetVariableMetadataBatch = (backend, names, opts) => {
        return metadataRBackend.getVariableMetadataBatch(
            backend,
            names,
            deps.reloadLoadedDataset,
            opts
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

    return {
        describeVariable,
        describeVariableStats,
        getVariableMetadataBatch,
        getVariableMetadataOne,
        listVariableMetadata,
        listVariableNames,
        loadDDIBundle,
        loadDDIBundleResult,
        updateVariableCategories,
        updateVariableDocState,
        updateVariableMeta,
    };
};
