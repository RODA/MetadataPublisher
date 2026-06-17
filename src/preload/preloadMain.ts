// Minimal preload for the Main window: wire cover overlay listeners
import '../transport/electron/installRendererIpcTransport';
import { coms } from '../modules/coms';
import { cover } from '../modules/cover';
import { contextBridge } from 'electron';
import { i18n } from '../i18n';
import { createLogger } from '../library/logger';
import * as path from 'path';
import { renderer } from '../library/renderer/index';

const log = createLogger('preload:main');

coms.on('addCover', (text: unknown) => {
  try {
    cover.addCover(typeof text === 'string' ? text : undefined);
  } catch (error) {
    log.warn('failed to add cover overlay', { error });
  }
});

coms.on('removeCover', () => {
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
  contextBridge.exposeInMainWorld('i18n', {
    t: (key: string) => i18n.t(key, undefined, I18N_BASE),
    getLocale: () => i18n.getLocale(),
    setLocale: (lang: string) => coms.sendTo('main', 'setLanguage', lang),
    translatePage: () => i18n.translateDocument(document, I18N_BASE),
  });
} catch (error) {
  log.warn('failed to expose i18n bridge', { error });
}

// When main announces a language change, refresh the page texts
coms.on('i18nLanguageChanged', (langUnknown: unknown) => {
  try {
    const lang = String(langUnknown);
    i18n.setLocale(lang, I18N_BASE);
    i18n.translateDocument(document, I18N_BASE);
    const statsBtn = document.getElementById('btnBottomStats') as HTMLButtonElement | null;
    const docBtn = document.getElementById('btnBottomDoc') as HTMLButtonElement | null;
    if (statsBtn) statsBtn.title = i18n.t('page.bottom.tabs.stats');
    if (docBtn) docBtn.title = i18n.t('page.bottom.tabs.doc');
    renderer.refreshTreeLabelsForLocale();
    renderer.rerenderStatsAreaContent();
    renderer.rerenderLabelsAreaContent();
  } catch (error) {
    log.warn('failed to apply language change in preload', { lang: langUnknown, error });
  }
});

// Auto-translate once DOM is ready, but defer heavy init until after first paint.
try {
  const scheduleInitialUI = () => {
    const run = () => {
      i18n.translateDocument(document, I18N_BASE);
      renderer.initSplitter();
      renderer.initTree();
      renderer.initDatasetSplitters();
    };

    const ric = (window as any).requestIdleCallback as (
      (
        cb: () => void,
        opts?: { timeout?: number }
      ) => void
    ) | undefined;

    const schedule = () => {
      if (typeof ric === 'function') ric(run, { timeout: 800 });
      else setTimeout(run, 0);
    };
    requestAnimationFrame(schedule);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleInitialUI);
  } else {
    scheduleInitialUI();
  }
} catch (error) {
  log.warn('failed to schedule initial renderer UI', { error });
}
