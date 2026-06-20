import { h, render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { LifecycleOwner } from './lifecycleOwners';
import type { DocTreeNode } from './docTree.types';

export type DocTreeViewProps = {
  rootNode: DocTreeNode;
  selectedPath: number[] | null;
  formatLabel: (node: DocTreeNode) => string;
  isRepeatable: (name: string) => boolean;
  onSelect: (name: string, path: number[]) => void;
};

type DocTreeNodeViewProps = Omit<DocTreeViewProps, 'rootNode'> & {
  node: DocTreeNode;
  path: number[];
  collapsed: Set<string>;
  onToggleCollapsed: (pathKey: string) => void;
};

const pathKeyOf = (path: number[]): string => path.join('.');

const pathsEqual = (a: number[] | null, b: number[]): boolean => (
  !!a && a.length === b.length && a.every((value, index) => value === b[index])
);

export const shouldSelectDocTreeOnClick = (detail: number): boolean => detail === 0;

const collectExpandablePaths = (node: DocTreeNode, path: number[] = [], out: string[] = []): string[] => {
  if (Array.isArray(node.children) && node.children.length) {
    out.push(pathKeyOf(path));
    node.children.forEach((child, index) => collectExpandablePaths(child, path.concat(index), out));
  }
  return out;
};

const DocTreeNodeView = ({
  node,
  path,
  selectedPath,
  formatLabel,
  isRepeatable,
  onSelect,
  collapsed,
  onToggleCollapsed,
}: DocTreeNodeViewProps) => {
  const hasChildren = Array.isArray(node.children) && node.children.length > 0;
  const pathKey = pathKeyOf(path);
  const isCollapsed = collapsed.has(pathKey);
  const className = pathsEqual(selectedPath, path) ? 'tree__item is-selected' : 'tree__item';
  const labelProps = isRepeatable(node.name)
    ? { 'data-repeatable': 'true' }
    : {};
  const handleSelect = () => onSelect(node.name, path);

  return (
    <li
      class={className}
      data-doc-path={pathKey}
      aria-expanded={hasChildren ? (isCollapsed ? 'false' : 'true') : undefined}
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
        <ul class="tree__group" style={{ display: isCollapsed ? 'none' : undefined }}>
          {node.children!.map((child, index) => (
            <DocTreeNodeView
              key={`${pathKey}/${index}/${child.name}`}
              node={child}
              path={path.concat(index)}
              selectedPath={selectedPath}
              formatLabel={formatLabel}
              isRepeatable={isRepeatable}
              onSelect={onSelect}
              collapsed={collapsed}
              onToggleCollapsed={onToggleCollapsed}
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
  const expandablePaths = useMemo(() => collectExpandablePaths(props.rootNode), [props.rootNode]);
  const expandablePathSet = useMemo(() => new Set(expandablePaths), [expandablePaths]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const visibleCollapsed = useMemo(() => (
    new Set(Array.from(collapsed).filter((key) => expandablePathSet.has(key)))
  ), [collapsed, expandablePathSet]);

  useEffect(() => {
    setCurrentSelectedPath(props.selectedPath ? [...props.selectedPath] : null);
  }, [props.selectedPath]);

  const toggleCollapsed = (pathKey: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(pathKey)) next.delete(pathKey);
      else next.add(pathKey);
      return next;
    });
  };

  return (
    <ul class="tree" data-doc-tree-view="preact">
      <DocTreeNodeView
        {...props}
        node={props.rootNode}
        path={[]}
        selectedPath={currentSelectedPath}
        collapsed={visibleCollapsed}
        onToggleCollapsed={toggleCollapsed}
        onSelect={(name, path) => {
          setCurrentSelectedPath([...path]);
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
