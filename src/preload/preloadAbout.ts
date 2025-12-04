import { ipcRenderer } from 'electron';
import i18n from '../i18n';

const I18N_BASE = __dirname;

try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch { /* noop */ }

const translatePage = () => {
  try {
    i18n.translateDocument(document, I18N_BASE);
  } catch { /* noop */ }
};

window.addEventListener('DOMContentLoaded', () => {
  translatePage();
});

ipcRenderer.on('i18nLanguageChanged', (_event, lang: unknown) => {
  try {
    i18n.setLocale(String(lang), I18N_BASE);
    translatePage();
  } catch { /* noop */ }
});

