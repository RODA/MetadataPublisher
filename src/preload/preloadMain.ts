import '../transport/electron/installRendererIpcTransport';
import { cover } from '../modules/cover';
import { contextBridge } from 'electron';
import { i18n } from '../i18n';
import { createLogger } from '../library/logger';
import * as path from 'path';
import {
  invokeMain,
  invokeTypedMain,
  onMain,
  sendMain,
} from '../transport/appClient';
import { IpcSend } from '../transport/ipcRoutes';

const log = createLogger('preload:main');

onMain('addCover', (_event, text: unknown) => {
  try {
    cover.addCover(typeof text === 'string' ? text : undefined);
  } catch (error) {
    log.warn('failed to add cover overlay', { error });
  }
});

onMain('removeCover', () => {
  try {
    cover.removeCover();
  } catch (error) {
    log.warn('failed to remove cover overlay', { error });
  }
});

export {};
const I18N_BASE = path.resolve(__dirname);

// i18n: initialize with whatever main chose (will be synced shortly)
try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch (error) {
  log.warn('failed to initialize preload locale', { error });
}

// Expose minimal API to the page
try {
  contextBridge.exposeInMainWorld('metadataPublisherAppClient', {
    invokeMain,
    invokeTypedMain,
    sendMain,
    onMain: (route: string, listener: (event: unknown, ...args: unknown[]) => void) => {
      return onMain(route, (_event, ...args) => listener(null, ...args));
    },
  });
} catch (error) {
  log.warn('failed to expose app client bridge', { error });
}

try {
  contextBridge.exposeInMainWorld('i18n', {
    t: (key: string, vars?: Record<string, string>) => i18n.t(key, vars, I18N_BASE),
    getLocale: () => i18n.getLocale(),
    setLocale: (lang: string) => sendMain(IpcSend.sendTo, 'main', 'setLanguage', lang),
    translatePage: () => i18n.translateDocument(document, I18N_BASE),
  });
} catch (error) {
  log.warn('failed to expose i18n bridge', { error });
}

onMain('i18nLanguageChanged', (_event, langUnknown: unknown) => {
  try {
    const lang = String(langUnknown);
    i18n.setLocale(lang, I18N_BASE);
    i18n.translateDocument(document, I18N_BASE);
  } catch (error) {
    log.warn('failed to apply language change in preload', { lang: langUnknown, error });
  }
});
