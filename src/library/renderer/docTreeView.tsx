/** Preact renderer for the navigable documentation element tree. */

import { h, render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { LifecycleOwner } from './lifecycleOwners';
import type { DocTreeNode } from './docTree.types';

export type DocTreeViewProps = {
  rootNode: DocTreeNode;
  selectedPath: number[] | null;
  formatLabel: (node: DocTreeNode) => string;
  isRepeatable: (name: string, parentName: string | null) => boolean;
  onSelect: (name: string, path: number[]) => void;
};

type DocTreeNodeViewProps = Omit<DocTreeViewProps, 'rootNode'> & {
  rootNode: DocTreeNode;
  node: DocTreeNode;
  parentName: string | null;
  path: number[];
  focusedPath: number[];
  collapsed: Set<string>;
  onToggleCollapsed: (pathKey: string) => void;
  onMoveFocus: (path: number[]) => void;
};

const pathKeyOf = (path: number[]): string => path.join('.');

const pathsEqual = (a: number[] | null, b: number[]): boolean => (
  !!a && a.length === b.length && a.every((value, index) => value === b[index])
);

export const shouldSelectDocTreeOnClick = (detail: number): boolean => detail === 0;

export type DocTreeEntry = { node: DocTreeNode; path: number[] };

export const getVisibleDocTreeEntries = (
  rootNode: DocTreeNode,
  collapsed: ReadonlySet<string>,
): DocTreeEntry[] => {
  const entries: DocTreeEntry[] = [];
  const visit = (node: DocTreeNode, path: number[]) => {
    entries.push({ node, path });
    if (collapsed.has(pathKeyOf(path))) return;
    node.children?.forEach((child, index) => visit(child, path.concat(index)));
  };
  visit(rootNode, []);
  return entries;
};

export type DocTreeKeyboardIntent =
  | { type: 'focus'; path: number[] }
  | { type: 'toggle'; pathKey: string }
  | { type: 'select' }
  | null;

export const getDocTreeKeyboardIntent = (
  key: string,
  node: DocTreeNode,
  path: number[],
  rootNode: DocTreeNode,
  collapsed: ReadonlySet<string>,
): DocTreeKeyboardIntent => {
  const entries = getVisibleDocTreeEntries(rootNode, collapsed);
  const currentKey = pathKeyOf(path);
  const index = entries.findIndex((entry) => pathKeyOf(entry.path) === currentKey);
  const hasChildren = !!node.children?.length;
  const isCollapsed = collapsed.has(currentKey);
  if (key === 'ArrowDown') {
    const next = entries[index + 1];
    return next ? { type: 'focus', path: next.path } : null;
  }
  if (key === 'ArrowUp') {
    const previous = entries[index - 1];
    return previous ? { type: 'focus', path: previous.path } : null;
  }
  if (key === 'ArrowRight' && hasChildren) {
    return isCollapsed
      ? { type: 'toggle', pathKey: currentKey }
      : { type: 'focus', path: path.concat(0) };
  }
  if (key === 'ArrowLeft') {
    if (hasChildren && !isCollapsed) return { type: 'toggle', pathKey: currentKey };
    return path.length ? { type: 'focus', path: path.slice(0, -1) } : null;
  }
  if (key === 'Home') return { type: 'focus', path: entries[0].path };
  if (key === 'End') return { type: 'focus', path: entries[entries.length - 1].path };
  if (key === 'Enter' || key === ' ') return { type: 'select' };
  return null;
};

const collectExpandablePaths = (node: DocTreeNode, path: number[] = [], out: string[] = []): string[] => {
  if (Array.isArray(node.children) && node.children.length) {
    out.push(pathKeyOf(path));
    node.children.forEach((child, index) => collectExpandablePaths(child, path.concat(index), out));
  }
  return out;
};

const DocTreeNodeView = ({
  node,
  parentName,
  path,
  rootNode,
  focusedPath,
  selectedPath,
  formatLabel,
  isRepeatable,
  onSelect,
  collapsed,
  onToggleCollapsed,
  onMoveFocus,
}: DocTreeNodeViewProps) => {
  const hasChildren = Array.isArray(node.children) && node.children.length > 0;
  const pathKey = pathKeyOf(path);
  const isCollapsed = collapsed.has(pathKey);
  const className = pathsEqual(selectedPath, path) ? 'tree__item is-selected' : 'tree__item';
  const labelProps = isRepeatable(node.name, parentName)
    ? { 'data-repeatable': 'true' }
    : {};
  const handleSelect = () => onSelect(node.name, path);

  return (
    <li
      class={className}
      data-doc-path={pathKey}
      role="treeitem"
      aria-selected={pathsEqual(selectedPath, path) ? 'true' : 'false'}
      aria-expanded={hasChildren ? (isCollapsed ? 'false' : 'true') : undefined}
      tabIndex={pathsEqual(focusedPath, path) ? 0 : -1}
      onFocus={(event) => {
        if (event.target === event.currentTarget) onMoveFocus(path);
      }}
      onKeyDown={(event) => {
        const intent = getDocTreeKeyboardIntent(event.key, node, path, rootNode, collapsed);
        if (!intent) return;
        event.preventDefault();
        event.stopPropagation();
        if (intent.type === 'focus') onMoveFocus(intent.path);
        if (intent.type === 'toggle') onToggleCollapsed(intent.pathKey);
        if (intent.type === 'select') handleSelect();
      }}
    >
      <div
        class="tree__row"
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          handleSelect();
        }}
        onClick={(event) => {
          // Primary pointer selection already ran on mousedown, before a focused
          // editor can blur and replace this tree. Keep click for synthetic activation.
          if (shouldSelectDocTreeOnClick(event.detail)) handleSelect();
        }}
      >
        <span
          class={`tree__disclosure${hasChildren ? '' : ' is-leaf'}`}
          onClick={(event) => {
            event.stopPropagation();
            if (hasChildren) onToggleCollapsed(pathKey);
          }}
        />
        <span class="tree__label" {...labelProps}>
          <span class="tree__label-text">{formatLabel(node)}</span>
        </span>
      </div>
      {hasChildren ? (
        <ul class="tree__group" role="group" style={{ display: isCollapsed ? 'none' : undefined }}>
          {node.children!.map((child, index) => (
            <DocTreeNodeView
              key={`${pathKey}/${index}/${child.name}`}
              node={child}
              parentName={node.name}
              path={path.concat(index)}
              rootNode={rootNode}
              focusedPath={focusedPath}
              selectedPath={selectedPath}
              formatLabel={formatLabel}
              isRepeatable={isRepeatable}
              onSelect={onSelect}
              collapsed={collapsed}
              onToggleCollapsed={onToggleCollapsed}
              onMoveFocus={onMoveFocus}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
};

export const DocTreeView = (props: DocTreeViewProps) => {
  const [currentSelectedPath, setCurrentSelectedPath] = useState<number[] | null>(() => (
    props.selectedPath ? [...props.selectedPath] : null
  ));
  const [focusedPath, setFocusedPath] = useState<number[]>(() => (
    props.selectedPath ? [...props.selectedPath] : []
  ));
  const rootRef = useRef<HTMLUListElement | null>(null);
  const restoreFocusRef = useRef(false);
  const expandablePaths = useMemo(() => collectExpandablePaths(props.rootNode), [props.rootNode]);
  const expandablePathSet = useMemo(() => new Set(expandablePaths), [expandablePaths]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const visibleCollapsed = useMemo(() => (
    new Set(Array.from(collapsed).filter((key) => expandablePathSet.has(key)))
  ), [collapsed, expandablePathSet]);

  useEffect(() => {
    setCurrentSelectedPath(props.selectedPath ? [...props.selectedPath] : null);
  }, [props.selectedPath]);

  useEffect(() => {
    if (!restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    const key = pathKeyOf(focusedPath);
    const item = Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[data-doc-path]') ?? [])
      .find((candidate) => candidate.dataset.docPath === key);
    item?.focus();
  }, [focusedPath]);

  const toggleCollapsed = (pathKey: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(pathKey)) next.delete(pathKey);
      else next.add(pathKey);
      return next;
    });
  };

  return (
    <ul class="tree" role="tree" data-doc-tree-view="preact" ref={rootRef}>
      <DocTreeNodeView
        {...props}
        node={props.rootNode}
        parentName={null}
        path={[]}
        rootNode={props.rootNode}
        focusedPath={focusedPath}
        selectedPath={currentSelectedPath}
        collapsed={visibleCollapsed}
        onToggleCollapsed={toggleCollapsed}
        onMoveFocus={(path) => {
          restoreFocusRef.current = true;
          setFocusedPath([...path]);
        }}
        onSelect={(name, path) => {
          setCurrentSelectedPath([...path]);
          setFocusedPath([...path]);
          props.onSelect(name, path);
        }}
      />
    </ul>
  );
};

export const mountDocTreeView = (
  owner: LifecycleOwner,
  container: HTMLElement,
  view: Parameters<typeof render>[0],
  renderView: typeof render = render,
) => {
  renderView(view, container);
  owner.onDispose(() => renderView(null, container));
};
