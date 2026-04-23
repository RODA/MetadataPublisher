import { ipcRenderer } from 'electron';
import i18n from '../i18n';

const I18N_BASE = __dirname;
let appVersion: string | null = null;
let authorName: string | null = null;
let authorUrl: string | null = null;

try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch {}

const setAuthor = (name: string, url?: string) => {
  const el = document.getElementById('authorName');
  if (!el) return;
  el.textContent = '';

  const safeName = String(name || '').trim();
  const safeUrl = String(url || '').trim();

  if (safeName && safeUrl) {
    const link = document.createElement('a');
    link.href = safeUrl;
    link.textContent = safeName;
    link.target = '_blank';
    link.rel = 'noreferrer noopener';
    el.appendChild(link);
    return;
  }

  if (safeName) el.textContent = safeName;
};

const setVersion = (version: string) => {
  const el = document.getElementById('appVersion');
  if (el) el.textContent = version;
};

const ensureAboutInfo = async () => {
  if (appVersion && (authorName || authorUrl)) return;
  try {
    const info = await ipcRenderer.invoke('get-about-info');
    if (info && typeof info === 'object') {
      const v = (info as any).version;
      const n = (info as any).authorName;
      const u = (info as any).authorUrl;

      if (typeof v === 'string' && v.trim()) {
        appVersion = v.trim();
        setVersion(appVersion);
      }
      if (typeof n === 'string' && n.trim()) authorName = n.trim();
      if (typeof u === 'string' && u.trim()) authorUrl = u.trim();

      if (authorName || authorUrl) {
        setAuthor(authorName || '', authorUrl || undefined);
      }
    }
  } catch {}
};

const translatePage = () => {
  try {
    i18n.translateDocument(document, I18N_BASE);
  } catch {}
  if (appVersion) setVersion(appVersion);
  if (authorName || authorUrl) setAuthor(authorName || '', authorUrl || undefined);
};

window.addEventListener('DOMContentLoaded', () => {
  translatePage();
  void ensureAboutInfo();
});

ipcRenderer.on('i18nLanguageChanged', (_event, lang: unknown) => {
  try {
    i18n.setLocale(String(lang), I18N_BASE);
    translatePage();
  } catch {}
});
