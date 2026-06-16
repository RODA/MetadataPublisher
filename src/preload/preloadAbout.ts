import { invokeTypedMain, onMain } from '../transport/electron/rendererIpc';
import { IpcEvent, IpcInvoke } from '../transport/ipcRoutes';
import i18n from '../i18n';
import { createAboutView } from '../renderer/about/aboutView';

const I18N_BASE = __dirname;
const aboutView = createAboutView(I18N_BASE);

try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch {}

const ensureAboutInfo = async () => {
  try {
    const info = await invokeTypedMain(IpcInvoke.getAboutInfo);
    aboutView.applyInfo(info);
  } catch {}
};

window.addEventListener('DOMContentLoaded', () => {
  aboutView.translatePage();
  void ensureAboutInfo();
});

onMain(IpcEvent.i18nLanguageChanged, (_event, lang: unknown) => {
  try {
    i18n.setLocale(String(lang), I18N_BASE);
    aboutView.translatePage();
  } catch {}
});
