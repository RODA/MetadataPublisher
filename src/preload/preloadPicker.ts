import i18n from '../i18n';
import { createLogger } from '../library/logger';
import { initPickerView, setPickerI18nBase } from '../renderer/picker/pickerView';

const I18N_BASE = __dirname;
const log = createLogger('preload:picker');

setPickerI18nBase(I18N_BASE);

try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch (error) {
  log.warn('failed to initialize picker locale', { error });
}

window.addEventListener('DOMContentLoaded', () => {
  initPickerView();
});
