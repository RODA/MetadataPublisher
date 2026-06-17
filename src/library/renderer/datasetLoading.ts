type DatasetLoadingHandler = (visible: boolean) => void;

let datasetLoadingHandler: DatasetLoadingHandler = () => {};

export const setDatasetLoadingHandler = (handler: DatasetLoadingHandler | null) => {
  datasetLoadingHandler = typeof handler === 'function' ? handler : () => {};
};

export const setDatasetLoading = (visible: boolean) => {
  datasetLoadingHandler(visible);
};
