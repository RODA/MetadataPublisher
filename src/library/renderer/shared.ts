/** Shared DOM controls, value readers, and documentation form helpers. */

import * as utils from '../utils';
import {
  NormalizeName,
  CreateOptionCheckbox,
  NormalizeStringList,
  NormalizeNumericRange,
  NormalizeStatColumn,
  NormalizeSummaryValues,
  NormalizeOutputText,
  IsValueWithinRange,
  TypeIncludesCharacter,
  PrettyXmlExample
} from './shared.types';

import { VariableTableDetails, VariableSummaryDetails } from './stats.types';


export const normalizeName: NormalizeName = (name) => {
  const noNs = name.includes(':') ? (name.split(':').pop() || name) : name;
  return noNs.replace(/\.\d+$/u, '');
};

export const createOptionCheckbox: CreateOptionCheckbox = (
  parent,
  labelText,
  checked,
  onChange,
  opts
) => {
  const wrapper = document.createElement('label');
  wrapper.className = 'ds-stats-checkbox';
  const checkbox = utils.makeCheckbox(checked);
  checkbox.classList.add('ds-stats-checkbox__box');
  const text = document.createElement('span');
  text.className = 'ds-stats-checkbox__text';
  text.textContent = labelText;
  wrapper.appendChild(checkbox);
  wrapper.appendChild(text);
  parent.appendChild(wrapper);
  let disabled = !!opts?.disabled;
  const applyDisabled = () => {
    checkbox.classList.toggle('custom-checkbox--disabled', disabled);
    checkbox.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    wrapper.classList.toggle('is-disabled', disabled);
  };
  const isChecked = () => checkbox.getAttribute('aria-checked') === 'true';
  const setChecked = (next: boolean, emit = false) => {
    checkbox.setAttribute('aria-checked', next ? 'true' : 'false');
    if (emit) onChange(next);
  };
  const toggle = () => {
    if (disabled) return;
    const next = !isChecked();
    setChecked(next, true);
  };
  checkbox.addEventListener('click', (event) => { event.preventDefault(); toggle(); });
  checkbox.addEventListener('keydown', (event) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      toggle();
    }
  });
  wrapper.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target && target.closest('.custom-checkbox')) return;
    event.preventDefault();
    toggle();
  });
  applyDisabled();
  return {
    wrapper,
    setChecked: (next: boolean) => setChecked(next, false),
    setDisabled: (flag: boolean) => { disabled = flag; applyDisabled(); },
    isChecked,
  };
};

export const normalizeStringList: NormalizeStringList = (src) => {
  if (!Array.isArray(src)) return [];
  return src.map((value) => {
    if (value === null || value === undefined) return '';
    return String(value);
  });
};

export const normalizeNumericRange: NormalizeNumericRange = (src) => {
  if (!Array.isArray(src) || src.length < 2) return null;
  const first = utils.asNumeric(src[0]);
  const second = utils.asNumeric(src[1]);
  if (Number.isNaN(first) || Number.isNaN(second)) return null;
  return {
    min: Math.min(first, second),
    max: Math.max(first, second),
  };
};

export const normalizeStatColumn: NormalizeStatColumn = (src) => {
  if (!Array.isArray(src)) return [];
  return src.map((value) => {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    if (!text || text.toLowerCase() === 'na' || text.toLowerCase() === 'nan') return null;
    return text;
  });
};

export const normalizeSummaryValues: NormalizeSummaryValues = (src) => {
  if (!Array.isArray(src)) return [];
  return src.map((value) => {
    if (value === null || value === undefined) return null;
    const num = utils.asNumeric(value);
    if (Number.isNaN(num)) return String(value);
    return String(num);
  });
};

export const normalizeOutputText: NormalizeOutputText = (src) => {
  if (typeof src === 'string') return src;
  if (Array.isArray(src)) return src.map((value) => (value === null || value === undefined ? '' : String(value))).join('\n');
  return null;
};

export const normalizeTableDetails = (src: unknown): VariableTableDetails | null => {
  if (!src || typeof src !== 'object') return null;
  const obj = src as Record<string, unknown>;
  return {
    output: normalizeOutputText(obj.output),
    outputNoLabels: normalizeOutputText((obj as any).output_nolabels),
    values: normalizeStringList(obj.values),
    names: normalizeStringList(obj.names),
    fre: normalizeStatColumn(obj.fre),
    rel: normalizeStatColumn(obj.rel),
    per: normalizeStatColumn(obj.per),
    vld: normalizeStatColumn(obj.vld),
    cpd: normalizeStatColumn(obj.cpd),
  };
};

export const normalizeSummaryDetails = (src: unknown): VariableSummaryDetails | null => {
  if (!src || typeof src !== 'object') return null;
  const obj = src as Record<string, unknown>;
  return {
    names: normalizeStringList(obj.names),
    values: normalizeSummaryValues(obj.values),
  };
};

export const isValueWithinRange: IsValueWithinRange = (value, range) => {
  if (!range) return false;
  const numericValue = utils.asNumeric(value);
  if (Number.isNaN(numericValue)) return false;
  return numericValue >= range.min && numericValue <= range.max;
};

export const typeIncludesCharacter: TypeIncludesCharacter = (typeInfo) => {
  if (!typeInfo) return false;
  const matcher = (value: unknown) => typeof value === 'string' && value.toLowerCase() === 'character';
  if (Array.isArray(typeInfo)) return typeInfo.some(matcher);
  return matcher(typeInfo);
};

export const prettyXmlExample: PrettyXmlExample = (raw) => {
  const str = (raw || '').trim();
  if (!str.startsWith('<')) return raw;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(str, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) return raw;
    const indentNode = (node: Node, depth: number, out: string[]): void => {
      const pad = '  '.repeat(depth);
      const children = Array.from(node.childNodes);
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        const attrs = Array.from(el.attributes).map((a) => `${a.name}="${a.value}"`).join(' ');
        const open = attrs ? `<${el.tagName} ${attrs}>` : `<${el.tagName}>`;
        out.push(`${pad}${open}`);
        children.forEach((child) => indentNode(child, depth + 1, out));
        out.push(`${pad}</${el.tagName}>`);
      } else if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.textContent || '').trim();
        if (text) out.push(`${pad}${text}`);
      }
    };
    const lines: string[] = [];
    indentNode(doc.documentElement, 0, lines);
    return lines.join('\n');
  } catch {
    return raw;
  }
};
