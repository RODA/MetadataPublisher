/** Preact view for the top-level codebook structure and dataset entry point. */

import { Fragment, render } from 'preact';
import type { ComponentChildren } from 'preact';
import type { LifecycleOwner } from '../lifecycleOwners';
import type { TreeNode } from './tree.types';

export type MainCodebookTreeViewProps = {
  root: TreeNode;
  expandedIds: ReadonlySet<string>;
  focusedId: string | null;
  selectedId: string | null;
  onToggle: (id: string) => void;
  onFocusChange: (id: string) => void;
  onSelect: (node: TreeNode, toggleIfParent: boolean) => void;
};

export type DatasetNavigationViewProps = {
  visible: boolean;
  childrenExpanded: boolean;
  variablesExpanded: boolean;
  selectionKind: 'editor' | 'variable' | null;
  text: { dataset: string; dataEditor: string; variables: string };
  onOpenDataset: () => void;
  onToggleChildren: () => void;
  onSelectEditor: () => void;
  onSelectVariables: () => void;
};

export type MainTreeViewProps = {
  codebook: MainCodebookTreeViewProps;
  dataset: DatasetNavigationViewProps;
};

export type TreeKeyboardIntent =
  | { type: 'focus'; id: string }
  | { type: 'toggle'; id: string }
  | { type: 'select'; node: TreeNode; toggleIfParent: boolean }
  | null;

export const getVisibleTreeNodes = (
  root: TreeNode,
  expandedIds: ReadonlySet<string>,
): TreeNode[] => {
  const visible: TreeNode[] = [];
  const visit = (node: TreeNode) => {
    visible.push(node);
    if (node.children && expandedIds.has(node.id)) node.children.forEach(visit);
  };
  visit(root);
  return visible;
};

export const getTreeParentId = (id: string): string | null => {
  const separator = id.lastIndexOf('.');
  return separator > 0 ? id.slice(0, separator) : null;
};

export const getTreeKeyboardIntent = (
  key: string,
  node: TreeNode,
  root: TreeNode,
  expandedIds: ReadonlySet<string>,
): TreeKeyboardIntent => {
  const visible = getVisibleTreeNodes(root, expandedIds);
  const index = visible.findIndex((candidate) => candidate.id === node.id);
  const hasChildren = !!node.children?.length;

  if (key === 'ArrowDown') {
    const next = visible[index + 1];
    return next ? { type: 'focus', id: next.id } : null;
  }
  if (key === 'ArrowUp') {
    const previous = visible[index - 1];
    return previous ? { type: 'focus', id: previous.id } : null;
  }
  if (key === 'ArrowRight' && hasChildren) {
    return expandedIds.has(node.id)
      ? { type: 'focus', id: node.children![0].id }
      : { type: 'toggle', id: node.id };
  }
  if (key === 'ArrowLeft') {
    if (hasChildren && expandedIds.has(node.id)) return { type: 'toggle', id: node.id };
    const parentId = getTreeParentId(node.id);
    return parentId ? { type: 'focus', id: parentId } : null;
  }
  if (key === 'Home') {
    return visible[0] ? { type: 'focus', id: visible[0].id } : null;
  }
  if (key === 'End') {
    const last = visible[visible.length - 1];
    return last ? { type: 'focus', id: last.id } : null;
  }
  if (key === 'Enter' || key === ' ') {
    return { type: 'select', node, toggleIfParent: hasChildren };
  }
  return null;
};

export const shouldToggleDatasetChildren = (key: string, expanded: boolean): boolean => (
  key === 'Enter'
  || key === ' '
  || (key === 'ArrowRight' && !expanded)
  || (key === 'ArrowLeft' && expanded)
);

type MainTreeNodeViewProps = MainCodebookTreeViewProps & { node: TreeNode };

const MainTreeNodeView = (props: MainTreeNodeViewProps): ComponentChildren => {
  const { node, root, expandedIds, focusedId, selectedId } = props;
  const hasChildren = !!node.children?.length;
  const expanded = hasChildren && expandedIds.has(node.id);

  return (
    <li
      class={`tree__item${selectedId === node.id ? ' is-selected' : ''}`}
      role="treeitem"
      id={`tree-${node.id}`}
      aria-expanded={hasChildren ? (expanded ? 'true' : 'false') : undefined}
      aria-selected={selectedId === node.id ? 'true' : 'false'}
      tabIndex={focusedId === node.id ? 0 : -1}
      onKeyDown={(event) => {
        const intent = getTreeKeyboardIntent(event.key, node, root, expandedIds);
        if (!intent) return;
        event.preventDefault();
        event.stopPropagation();
        if (intent.type === 'focus') props.onFocusChange(intent.id);
        if (intent.type === 'toggle') props.onToggle(intent.id);
        if (intent.type === 'select') props.onSelect(intent.node, intent.toggleIfParent);
      }}
    >
      <div class="tree__row">
        <span
          class={`tree__disclosure${hasChildren ? '' : ' is-leaf'}`}
          onClick={(event) => {
            event.stopPropagation();
            if (hasChildren) props.onToggle(node.id);
          }}
        />
        <span
          class="tree__label"
          data-repeatable={node.repeatable ? 'true' : undefined}
          onClick={(event) => {
            event.stopPropagation();
            props.onSelect(node, false);
          }}
        >
          <span class="tree__label-text">{node.label}</span>
        </span>
      </div>
      {expanded ? (
        <ul class="tree__group" role="group">
          {node.children!.map((child) => (
            <MainTreeNodeView key={child.id} {...props} node={child} />
          ))}
        </ul>
      ) : null}
    </li>
  );
};

export const MainCodebookTreeView = (props: MainCodebookTreeViewProps) => (
  <ul class="tree" role="tree" data-main-tree-view="preact">
    <MainTreeNodeView {...props} node={props.root} />
  </ul>
);

export const DatasetNavigationView = (props: DatasetNavigationViewProps) => (
  <Fragment>
    {props.visible ? (
      <Fragment>
        <div
          class={`tree-indicator is-clickable${props.childrenExpanded ? ' is-open' : ''}`}
          data-dataset-navigation-view="preact"
          role="button"
          aria-label="Dataset indicator"
          aria-expanded={props.childrenExpanded ? 'true' : 'false'}
          tabIndex={0}
          onClick={(event) => {
            event.preventDefault();
            props.onOpenDataset();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              props.onOpenDataset();
            } else if (shouldToggleDatasetChildren(event.key, props.childrenExpanded)) {
              event.preventDefault();
              props.onToggleChildren();
            }
          }}
        >
          <img
            class="tree-indicator__icon"
            src="../assets/database.svg"
            alt=""
            aria-hidden="true"
          />
          <span
            class="tree__disclosure"
            aria-hidden="true"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              props.onToggleChildren();
            }}
          />
          <span
            class="tree-indicator__label tree__label"
            data-i18n="page.main.dataset"
          >
            {props.text.dataset}
          </span>
        </div>
        <ul
          class="tree__group tree-ds-children"
          role="tree"
          style={{ display: props.childrenExpanded ? 'block' : 'none' }}
        >
          <li
            class={`tree__item${props.selectionKind === 'editor' ? ' is-selected' : ''}`}
            role="treeitem"
            aria-selected={props.selectionKind === 'editor' ? 'true' : 'false'}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              props.onSelectEditor();
            }}
          >
            <div
              class="tree__row"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                props.onSelectEditor();
              }}
            >
              <span class="tree__disclosure is-leaf" />
              <span class="tree__label" data-i18n="page.main.dataEditor">
                <span class="tree__label-text">{props.text.dataEditor}</span>
              </span>
            </div>
          </li>
          <li
            class={`tree__item${props.selectionKind === 'variable' ? ' is-selected' : ''}`}
            role="treeitem"
            aria-expanded={props.variablesExpanded ? 'true' : 'false'}
            aria-selected={props.selectionKind === 'variable' ? 'true' : 'false'}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              props.onSelectVariables();
            }}
          >
            <div
              class="tree__row"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                props.onSelectVariables();
              }}
            >
              <span class="tree__disclosure is-leaf" style={{ visibility: 'hidden' }} />
              <span class="tree__label" data-i18n="page.main.variables">
                <span class="tree__label-text">{props.text.variables}</span>
              </span>
            </div>
            <ul
              class="tree__group tree-ds-vars"
              role="group"
              style={{ display: props.variablesExpanded ? 'block' : 'none' }}
            />
          </li>
        </ul>
      </Fragment>
    ) : null}
    <div class="tree-bottom-spacer" />
  </Fragment>
);

export const MainTreeView = ({ codebook, dataset }: MainTreeViewProps) => (
  <Fragment>
    <MainCodebookTreeView {...codebook} />
    <DatasetNavigationView {...dataset} />
  </Fragment>
);

export const mountMainTreeView = (
  owner: LifecycleOwner,
  container: HTMLElement,
  view: Parameters<typeof render>[0],
  renderView: typeof render = render,
) => {
  renderView(view, container);
  owner.onDispose(() => renderView(null, container));
  return (nextView: Parameters<typeof render>[0]) => {
    if (!owner.signal.aborted) renderView(nextView, container);
  };
};
