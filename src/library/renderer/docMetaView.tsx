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
