/** Guards picker requests so stale asynchronous responses cannot replace newer state. */

import type { PickerElement } from './pickerTypes';

export type PickerRequestTracker = {
    begin: () => number;
    isCurrent: (requestId: number) => boolean;
};

export const createPickerRequestTracker = (): PickerRequestTracker => {
    let currentRequestId = 0;
    return {
        begin: () => {
            currentRequestId += 1;
            return currentRequestId;
        },
        isCurrent: (requestId) => requestId === currentRequestId,
    };
};

export const loadPickerEntriesByNames = async (
    names: string[],
    getElement: (name: string) => Promise<PickerElement | null>,
): Promise<PickerElement[]> => {
    const entries = await Promise.all(names.map(async (name) => {
        try {
            return await getElement(name);
        } catch {
            return null;
        }
    }));
    return entries.filter((entry): entry is PickerElement => entry !== null);
};
