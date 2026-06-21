/** Stores the dataset variable currently selected as the analysis weight. */

let weightVariableName: string | null = null;

export const getRendererWeightVariableName = (): string | null => weightVariableName;

export const setRendererWeightVariableName = (nextWeightVariableName: string | null): void => {
  weightVariableName = nextWeightVariableName;
};
