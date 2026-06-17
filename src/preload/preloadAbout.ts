import '../transport/electron/installRendererIpcTransport';
import { invokeTypedMain, onMain } from '../transport/appClient';
import { IpcEvent, IpcInvoke } from '../transport/ipcRoutes';
import i18n from '../i18n';
import { createLogger } from '../library/logger';
import { createAboutView } from '../renderer/about/aboutView';

const I18N_BASE = __dirname;
const aboutView = createAboutView(I18N_BASE);
const log = createLogger('preload:about');

try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch (error) {
  log.warn('failed to initialize about locale', { error });
}

const ensureAboutInfo = async () => {
  try {
    const info = await invokeTypedMain(IpcInvoke.getAboutInfo);
    aboutView.applyInfo(info);
  } catch (error) {
    log.warn('failed to load about info', { error });
  }
};

window.addEventListener('DOMContentLoaded', () => {
  aboutView.translatePage();
  void ensureAboutInfo();
});

onMain(IpcEvent.i18nLanguageChanged, (_event, lang: unknown) => {
  try {
    i18n.setLocale(String(lang), I18N_BASE);
    aboutView.translatePage();
  } catch (error) {
    log.warn('failed to apply about language change', { lang, error });
  }
});
