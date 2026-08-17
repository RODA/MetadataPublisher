/** Shared compact select control, aligned with the DialogForge desktop UI. */

export type DmSelectOption = string | { value: string; label: string };

export type DmSelectElement = HTMLElement & {
  disabled: boolean;
  setOptions: (values: DmSelectOption[]) => void;
  value: string;
};

const observedAttributes = ['aria-label', 'disabled'] as const;

export const registerDmSelect = (): boolean => {
  if (typeof window === 'undefined' || !window.customElements || typeof HTMLElement === 'undefined') {
    return false;
  }
  if (window.customElements.get('dm-select')) return true;

  class DmSelect extends HTMLElement {
    static get observedAttributes(): string[] {
      return [...observedAttributes];
    }

    private readonly select: HTMLSelectElement;

    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = `
        :host {
          display: inline-block;
          vertical-align: middle;
        }
        select {
          width: 100%;
          height: 26px;
          box-sizing: border-box;
          border: 1px solid var(--dm-border, #6a6a6a);
          border-radius: 4px;
          background-color: #fff;
          color: var(--dm-text, #1a1a1a);
          padding: 1px var(--dm-select-arrow-padding-right, 22px) 1px 6px;
          font: inherit;
          line-height: 1.2;
          appearance: none;
          -webkit-appearance: none;
          background-image: var(--dm-select-arrow-image);
          background-position: var(--dm-select-arrow-position, right 7px center);
          background-size: var(--dm-select-arrow-size, 8px 6px);
          background-repeat: no-repeat;
          cursor: pointer;
        }
        select:focus-visible {
          outline: 2px solid var(--dm-focus, var(--active-color, #70a470));
          outline-offset: 1px;
        }
        select:disabled {
          color: #555;
          background-color: #dedede;
          cursor: default;
        }
      `;
      this.select = document.createElement('select');
      this.select.addEventListener('change', () => {
        this.dispatchEvent(new Event('change', { bubbles: true }));
      });
      root.append(style, this.select);
    }

    connectedCallback(): void {
      this.syncAttribute('aria-label');
      this.syncAttribute('disabled');
    }

    attributeChangedCallback(name: string): void {
      this.syncAttribute(name);
    }

    setOptions(values: DmSelectOption[]): void {
      this.select.replaceChildren(...values.map((value) => {
        const option = document.createElement('option');
        if (typeof value === 'string') {
          option.value = value;
          option.textContent = value;
        } else {
          option.value = value.value;
          option.textContent = value.label;
        }
        return option;
      }));
    }

    get value(): string {
      return this.select.value;
    }

    set value(next: string) {
      this.select.value = String(next ?? '');
    }

    get disabled(): boolean {
      return this.select.disabled;
    }

    set disabled(next: boolean) {
      this.toggleAttribute('disabled', Boolean(next));
    }

    focus(options?: FocusOptions): void {
      this.select.focus(options);
    }

    private syncAttribute(name: string): void {
      if (name === 'aria-label') {
        const label = this.getAttribute('aria-label');
        if (label) this.select.setAttribute('aria-label', label);
        else this.select.removeAttribute('aria-label');
        return;
      }
      if (name === 'disabled') {
        this.select.disabled = this.hasAttribute('disabled');
      }
    }
  }

  window.customElements.define('dm-select', DmSelect);
  return true;
};

export const createDmSelect = (): DmSelectElement => {
  if (!registerDmSelect()) {
    throw new Error('Custom select controls are unavailable in this renderer');
  }
  return document.createElement('dm-select') as DmSelectElement;
};
