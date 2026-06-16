import i18n from '../i18n';
import { initPickerView, setPickerI18nBase } from '../renderer/picker/pickerView';

const I18N_BASE = __dirname;

setPickerI18nBase(I18N_BASE);

try {
  i18n.init(i18n.getLocale(), I18N_BASE);
} catch {}

window.addEventListener('DOMContentLoaded', () => {
  initPickerView();
});
