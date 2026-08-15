/** Parses and normalizes renderer-facing variable metadata from isolated DDI XML. */

import type { VariableCategories } from './labels.types';
import { getRendererDocumentLanguage } from './documentLanguageState';

const parseXml = (xml: string): Document | null => {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const err = doc.getElementsByTagName('parsererror');
    if (err && err.length) return null;
    return doc;
  } catch {
    return null;
  }
};

const firstByXPath = (doc: Document, ctx: Node, xpath: string): Element | null => {
  try {
    const res = doc.evaluate(xpath, ctx, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
    const n = res.singleNodeValue;
    return (n && (n as any).nodeType === Node.ELEMENT_NODE) ? (n as Element) : null;
  } catch {
    return null;
  }
};

const allByXPath = (doc: Document, ctx: Node, xpath: string): Element[] => {
  const out: Element[] = [];
  try {
    const res = doc.evaluate(xpath, ctx, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    for (let i = 0; i < res.snapshotLength; i += 1) {
      const n = res.snapshotItem(i);
      if (n && (n as any).nodeType === Node.ELEMENT_NODE) out.push(n as Element);
    }
  } catch {
    // ignore
  }
  return out;
};

const textOfFirstChild = (doc: Document, el: Element, childLocalName: string): string => {
  const language = getRendererDocumentLanguage();
  const normalizedLanguage = String(language || '').toLowerCase();
  const xpath = language && childLocalName === 'labl'
    ? `./*[local-name()="${childLocalName}" and translate(@*[name()="xml:lang"], "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")='${normalizedLanguage}']`
    : `./*[local-name()="${childLocalName}"]`;
  const child = firstByXPath(doc, el, xpath);
  return String(child?.textContent ?? '').trim();
};

export const extractVariableCategoriesFromVarXml = (varXml: string): VariableCategories | null => {
  const doc = parseXml(String(varXml || ''));
  if (!doc) return null;
  const root = doc.documentElement;
  if (!root) return null;

  const catNodes = allByXPath(doc, root, `./*[local-name()="catgry"]`);
  const values: string[] = [];
  const labels: string[] = [];
  const naValues: string[] = [];

  catNodes.forEach((cg) => {
    const cvEl = firstByXPath(doc, cg, `./*[local-name()="catValu"]`);
    const v = String(cvEl?.textContent ?? '').trim();
    const l = textOfFirstChild(doc, cg, 'labl');
    const miss = String(cg.getAttribute('missing') ?? '').trim().toUpperCase();
    if (miss === 'Y' && v) naValues.push(v);
    // Keep 1:1 row alignment. For in-progress edits in Documentation, a category may
    // exist with an empty catValu (still show a row so users can fill it in).
    if (cvEl) {
      values.push(v); // may be empty
      labels.push(l);
    } else if (v) {
      values.push(v);
      labels.push(l);
    }
  });

  // Missing range: invalrng/range @min/@max
  let naRange: { min: string; max: string } | null = null;
  const rng = firstByXPath(doc, root, `./*[local-name()="invalrng"]/*[local-name()="range"]`);
  if (rng) {
    const mn = String(rng.getAttribute('min') ?? '').trim();
    const mx = String(rng.getAttribute('max') ?? '').trim();
    if (mn && mx) naRange = { min: mn, max: mx };
  }

  // Type inference for labels-area behavior.
  const types: string[] = [];
  const vf = firstByXPath(doc, root, `./*[local-name()="varFormat"]`);
  const vfType = String(vf?.getAttribute('type') ?? '').trim().toLowerCase();
  if (vfType === 'character') types.push('character');
  if (vfType === 'numeric') types.push('numeric');
  if (catNodes.length) types.push('categorical');

  // Even if there are no categories, still expose missing-range/type so the UI can render range controls.
  return {
    values,
    labels,
    na_values: Array.from(new Set(naValues)),
    na_range: naRange,
    type: types.length ? Array.from(new Set(types)) : undefined,
  };
};
