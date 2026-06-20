import { ComponentChildren, Fragment, render } from 'preact';
import { LifecycleOwner } from './lifecycleOwners';

export type DocMetaViewContainers = {
  top: HTMLElement;
  description: HTMLElement;
  details: HTMLElement;
};

export type DocMetaViewSlots = {
  top: ComponentChildren;
  description: ComponentChildren;
  details: ComponentChildren;
};

export type DocMetaRender = (
  view: ComponentChildren,
  container: HTMLElement,
) => void;

export type DocMetaDescriptionProps = {
  text: string;
};

export const DocMetaDescription = ({ text }: DocMetaDescriptionProps) => (
  <div class="meta-leaf-description" data-doc-meta-view="preact">{text}</div>
);

export type DocMetaContentEditorProps = {
  label: string;
  value: string;
  height?: number;
  disabled: boolean;
  disabledTitle: string;
  onInput: (value: string) => void;
  onCommit: (value: string, height: number) => void;
  onResize: (height: number) => void;
};

export const DocMetaContentEditor = ({
  label,
  value,
  height,
  disabled,
  disabledTitle,
  onInput,
  onCommit,
  onResize,
}: DocMetaContentEditorProps) => (
  <div class="form-grid meta-leaf-value-grid" data-doc-meta-content-view="preact">
    <div class="form-label" data-i18n="page.metadata.content">{label}</div>
    <textarea
      rows={1}
      class="form-control"
      style={{ marginBottom: '10px', ...(height && height > 0 ? { height: `${height}px` } : {}) }}
      defaultValue={value}
      disabled={disabled}
      title={disabled ? disabledTitle : undefined}
      onInput={(event) => onInput(event.currentTarget.value)}
      onChange={(event) => onCommit(event.currentTarget.value, event.currentTarget.offsetHeight)}
      onBlur={(event) => onCommit(event.currentTarget.value, event.currentTarget.offsetHeight)}
      onMouseUp={(event) => onResize(event.currentTarget.offsetHeight)}
    />
  </div>
);

export type DocMetaContentToggleProps = {
  checked: boolean;
  label: string;
  onToggle: () => void;
};

export const DocMetaContentToggle = ({
  checked,
  label,
  onToggle,
}: DocMetaContentToggleProps) => (
  <Fragment>
    <div
      class="custom-checkbox ds-labels-table__checkbox"
      role="checkbox"
      tabIndex={0}
      aria-checked={checked ? 'true' : 'false'}
      data-fill="true"
      data-doc-meta-content-toggle="preact"
      style="--active-color: #7bb798"
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <svg
        viewBox="0 0 100 100"
        width="100%"
        height="100%"
        style="overflow: visible; position: absolute; top: -2px; left: -1px"
      >
        <path
          d="M17 45 L45 80 L92 -15"
          stroke="black"
          fill="none"
          class="tick-mark"
        />
      </svg>
    </div>
    <span
      class="picker__checkbox-label"
      onClick={(event) => {
        event.preventDefault();
        onToggle();
      }}
    >
      {label}
    </span>
  </Fragment>
);

export const mountDocMetaRegion = (
  owner: LifecycleOwner,
  container: HTMLElement,
  view: ComponentChildren,
  renderView: DocMetaRender = render,
): void => {
  renderView(view, container);
  owner.onDispose(() => renderView(null, container));
};

export const mountDocMetaView = (
  owner: LifecycleOwner,
  containers: DocMetaViewContainers,
  slots: DocMetaViewSlots,
  renderView: DocMetaRender = render,
): void => {
  const roots = [containers.top, containers.description, containers.details];
  renderView(<Fragment>{slots.top}</Fragment>, containers.top);
  renderView(<Fragment>{slots.description}</Fragment>, containers.description);
  renderView(<Fragment>{slots.details}</Fragment>, containers.details);

  owner.onDispose(() => {
    for (const root of roots) renderView(null, root);
  });
};
