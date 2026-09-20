/** Browser-only implementation of the utility surface used by the renderer bundle. */

import type * as Types from '../../library/utils.types';
import { writeFileSync } from '../../modules/storage/fsMock';

const TRUE_SET = new Set(['true', 't', '1']);
const FALSE_SET = new Set(['false', 'f', '0']);
const DECIMAL_REGEX = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const INT_REGEX = /^[+-]?\d+$/;

export const missing: Types.Missing = (x) => x === undefined;
export const exists: Types.Exists = (x) => !missing(x);
export const isNull = <T>(x: T | null | undefined): x is null => x === null;
export const notNull = <T>(x: T | null | undefined): x is NonNullable<T> => !isNull(x);
export const isNil = <T>(x: T | null | undefined): x is null | undefined => missing(x) || isNull(x);
export const notNil = <T>(x: T | null | undefined): x is NonNullable<T> => exists(x) && notNull(x);
export const isRecord = (x: any): x is Record<string, any> => notNil(x) && typeof x === 'object' && !Array.isArray(x);
export const isKeyOf = <T extends object>(obj: T, key: PropertyKey): key is keyof T => !!obj && key in obj;
export const isOwnKeyOf = <T extends object>(obj: T, key: PropertyKey): key is keyof T => {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
};
export const getKeyValue = <T extends object, K extends keyof T>(obj: T, key: K): T[K] => obj[key];
export const getKeys: Types.GetKeys = (obj) => isNil(obj) ? [] as never[] : Object.keys(obj) as Array<Extract<keyof typeof obj, string>>;

export const expectType = (function() {
    function expectType<T extends object, K extends string>(obj: T, key: K, kind: 'string'): asserts obj is T & Record<K, string>;
    function expectType<T extends object, K extends string>(obj: T, key: K, kind: 'number'): asserts obj is T & Record<K, number>;
    function expectType<T extends object, K extends string>(obj: T, key: K, kind: 'boolean'): asserts obj is T & Record<K, boolean>;
    function expectType(obj: any, key: string, kind: 'string' | 'number' | 'boolean') {
        if (!obj || !(key in obj)) throw new Error(`Missing property "${key}"`);
        const v = obj[key];
        if (typeof v !== kind || (kind === 'number' && !Number.isFinite(v))) {
            throw new Error(`Expected "${key}" to be ${kind}, got ${typeof v}`);
        }
    }
    return expectType;
})();

export const isNumeric: Types.IsNumeric = (x) => {
    if (typeof x === 'number') return Number.isFinite(x);
    if (Object.prototype.toString.call(x) === '[object Number]') {
        try { return Number.isFinite((x as unknown as number).valueOf() as unknown as number); } catch { return false; }
    }
    return false;
};

export const asNumeric: Types.AsNumeric = (x) => {
    if (isNil(x)) return NaN;
    if (typeof x === 'number') return Number.isFinite(x) ? x : NaN;
    if (Object.prototype.toString.call(x) === '[object Number]') {
        try {
            const n = (x as unknown as number).valueOf() as unknown as number;
            return Number.isFinite(n) ? n : NaN;
        } catch {
            return NaN;
        }
    }
    if (typeof x === 'string') {
        const s = x.trim();
        if (!s || !DECIMAL_REGEX.test(s)) return NaN;
        const n = Number(s);
        return Number.isFinite(n) ? n : NaN;
    }
    return NaN;
};

export const possibleNumeric: Types.PossibleNumeric = (x) => isFinite(asNumeric(x));
export const possibleInteger: Types.PossibleInteger = (x) => Number.isInteger(asNumeric(x));
export const asInteger: Types.AsInteger = (x) => {
    if (isNil(x)) return NaN;
    if (typeof x === 'number') return Number.isFinite(x) ? Math.trunc(x) : NaN;
    if (Object.prototype.toString.call(x) === '[object Number]') {
        try {
            const n = (x as unknown as number).valueOf() as unknown as number;
            return Number.isFinite(n) ? Math.trunc(n) : NaN;
        } catch {
            return NaN;
        }
    }
    if (typeof x === 'string') {
        const s = x.trim();
        if (!s) return NaN;
        if (INT_REGEX.test(s)) return Number(s);
        const n = asNumeric(s);
        return Number.isFinite(n) ? Math.trunc(n) : NaN;
    }
    return NaN;
};

export const ensureNumber: Types.EnsureNumber = (x, fallback) => possibleNumeric(x) ? asNumeric(x) : fallback;
export const isTrue: Types.IsTrue = (x) => {
    if (isNil(x)) return false;
    if (typeof x === 'boolean') return x === true;
    if (typeof x === 'number') return x === 1;
    if (typeof x === 'string') {
        const s = x.trim().toLowerCase();
        if (TRUE_SET.has(s)) return true;
        if (FALSE_SET.has(s)) return false;
    }
    return false;
};
export const isFalse: Types.IsFalse = (x) => {
    if (isNil(x)) return false;
    if (typeof x === 'boolean') return x === false;
    if (typeof x === 'number') return x === 0;
    if (typeof x === 'string') {
        const s = x.trim().toLowerCase();
        if (FALSE_SET.has(s)) return true;
        if (TRUE_SET.has(s)) return false;
    }
    return false;
};
export const capitalize: Types.Capitalize = (str) => str.charAt(0).toUpperCase() + str.slice(1);
export const isElementOf: Types.IsElementOf = (x, set) => !isNil(x) && !isNil(set) && set.length > 0 && set.includes(x);
export const isNotElementOf: Types.IsNotElementOf = (x, set) => !isElementOf(x, set);
export const isValidColor: Types.IsValidColor = (value) => {
    const x = new Option().style;
    x.color = value;
    return x.color !== '';
};
export const isIdentifier: Types.IsIdentifier = (text) => {
    if (typeof text !== 'string' || text.length === 0) return false;
    if (!/^[A-Za-z_$][\w$]*$/.test(text)) return false;
    return !new Set([
        'break','case','catch','class','const','continue','debugger','default','delete','do','else','enum','export','extends',
        'false','finally','for','function','if','import','in','instanceof','new','null','return','super','switch','this','throw','true','try','typeof','var','void','while','with','yield','let','static','implements','interface','package','private','protected','public','await','arguments','eval','of','from','as'
    ]).has(text.toLowerCase());
};
export const textWidth: Types.TextWidth = (text, fontSize, fontFamily?) => {
    const t = String(text ?? '');
    if (!t) return 0;
    const size = Number(fontSize) || 12;
    const family = fontFamily || getComputedStyle(document.body || document.documentElement).fontFamily || 'sans-serif';
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return Math.ceil(t.length * size * 0.6);
    ctx.font = `${size}px ${family}`;
    return Math.ceil(ctx.measureText(t).width);
};
export const parseJSON: Types.ParseJSON = (text) => {
    try { return JSON.parse(text); } catch { return null; }
};
export const makeCheckbox: Types.Checkbox = (isMissing) => {
    const customCheckbox = document.createElement('div');
    customCheckbox.className = 'custom-checkbox ds-labels-table__checkbox';
    customCheckbox.setAttribute('role', 'checkbox');
    customCheckbox.tabIndex = 0;
    customCheckbox.setAttribute('aria-checked', isMissing ? 'true' : 'false');
    customCheckbox.dataset.fill = 'true';
    customCheckbox.style.setProperty('--active-color', '#7bb798');
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.overflow = 'visible';
    svg.style.position = 'absolute';
    svg.style.top = '-2px';
    svg.style.left = '-1px';
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M17 45 L45 80 L92 -15');
    path.setAttribute('stroke', 'black');
    path.setAttribute('fill', 'none');
    path.setAttribute('class', 'tick-mark');
    svg.appendChild(path);
    customCheckbox.appendChild(svg);
    return customCheckbox;
};

export const sanitizeFilename: Types.SanitizeFilename = (name) => name.replace(/[<>:"/\\|?*\u0000]/g, '_');
export const getExtension: Types.GetExtension = (filePath) => String(filePath || '').split('.').pop()?.toLowerCase() ?? '';
export const isSupportedFile: Types.IsSupportedFile = (filePath, extensions) => isElementOf(getExtension(filePath), extensions);
export const ensureDropDir: Types.EnsureDropDir = async () => {};
let droppedFileSequence = 0;
export const writeDroppedFile: Types.WriteDroppedFile = async (_dir, filename, data) => {
    droppedFileSequence += 1;
    const safeName = sanitizeFilename(String(filename ?? '')).trim() || 'dropped-file';
    const filePath = `/virtual/dropped-${Date.now()}-${droppedFileSequence}-${safeName}`;
    writeFileSync(filePath, new Uint8Array(data));
    return filePath;
};
export const writeDiagnosticFile: Types.WriteDiagnosticFile = async () => {
    throw new Error('Diagnostic file writes are host-owned in browser renderer mode');
};
export const readWindowBounds: Types.WindowBounds = () => null;
export const saveWindowBounds = () => {};
