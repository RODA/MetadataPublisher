import { ComponentChildren, render } from 'preact';
import { LifecycleOwner } from './lifecycleOwners';

export type LabelsRender = (
  view: ComponentChildren,
  container: HTMLElement,
) => void;

export type LabelsMessageProps = {
  text: string;
};

export const LabelsMessage = ({ text }: LabelsMessageProps) => (
  <p class="labels-area__message" data-labels-view="preact">{text}</p>
);

export const mountLabelsView = (
  owner: LifecycleOwner,
  container: HTMLElement,
  view: ComponentChildren,
  renderView: typeof render = render,
): void => {
  renderView(view, container);
  owner.onDispose(() => renderView(null, container));
};
