// import { utils } from '../library/utils';
import type { RenderUtils } from '../interfaces/renderutils';
import { inputfilters } from './inputfilters';
import { tooltip } from './tooltip';

export const renderutils: RenderUtils = {
  setInputFilter(textbox, inputFilter) {
    inputfilters.setInputFilter(textbox, inputFilter);
  },

  setIntegers(items, prefix = 'el') {
    inputfilters.setIntegers(items, prefix);
  },

  setSignedIntegers(items, prefix = 'el') {
    inputfilters.setSignedIntegers(items, prefix);
  },

  setDouble(items, prefix = 'el') {
    inputfilters.setDouble(items, prefix);
  },

  setSignedDouble(items, prefix = 'el') {
    inputfilters.setSignedDouble(items, prefix);
  },

  // Tooltip + highlight helpers (delegating to errortooltip.ts)
  addTooltip(anchor, message) {
    tooltip.addTooltip(anchor, message);
  },

  clearTooltip(anchor) {
    tooltip.clearTooltip(anchor);
  },

  addHighlight(target, kind = 'field') {
    tooltip.addHighlight(target, kind);
  },

  clearHighlight(target) {
    tooltip.clearHighlight(target);
  },

  makeCheckbox(isMissing) {
    const customCheckbox = document.createElement('div');
    customCheckbox.className = 'custom-checkbox ds-labels-table__checkbox';
    customCheckbox.setAttribute('role', 'checkbox');
    customCheckbox.tabIndex = 0;
    customCheckbox.setAttribute('aria-checked', isMissing ? 'true' : 'false');
    customCheckbox.dataset.fill = 'true';
    customCheckbox.style.setProperty('--checkbox-color', '#4ca67b');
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
  }
};
