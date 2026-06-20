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
