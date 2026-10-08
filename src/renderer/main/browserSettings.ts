/** Browser storage adapter for the shared setting-value and failure policy. */

import { createSettingsStore } from '../../modules/settingsStore';

type BrowserSettingsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const createBrowserSettingsStore = (getStorage: () => BrowserSettingsStorage) => createSettingsStore({
    read: (key) => getStorage().getItem(`mp-setting:${key}`),
    write: (key, encoded) => {
        if (encoded === undefined) getStorage().removeItem(`mp-setting:${key}`);
        else getStorage().setItem(`mp-setting:${key}`, encoded);
    },
});

export const settings = createBrowserSettingsStore(() => localStorage);

export const getBackendMode = (): 'web' => {
    return 'web';
};

export default settings;
