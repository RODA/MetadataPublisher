/** Computes and applies documentation-tree toolbar enablement and actions. */

import { getCurrentDocTreeRoot, getDocLocationByPath, getDocSelectedElementName, getDocSelectedPath, hasDocAllowedChildren, isDocTabActive, isRepeatable } from '../docTree';
import { getRendererDatasetSelectedVariable, getRendererDatasetSelectionKind } from '../datasetSelectionState';
import { normalizeName } from '../shared';

export const updateDocAddButtons = () => {
  const addElementBtn = document.getElementById('btnAddElement') as HTMLButtonElement | null;
  const addChildBtn = document.getElementById('btnAddChild') as HTMLButtonElement | null;
  const addSiblingBtn = document.getElementById('btnAddSibling') as HTMLButtonElement | null;
  const deleteBtn = document.getElementById('btnDeleteNode') as HTMLButtonElement | null;
  const moveUpBtn = (document.getElementById('btnDocMoveUp') || document.getElementById('btnMoveUp')) as HTMLButtonElement | null;
  const moveDownBtn = (document.getElementById('btnDocMoveDown') || document.getElementById('btnMoveDown')) as HTMLButtonElement | null;
  if (!addElementBtn || !addChildBtn || !addSiblingBtn) return;
  // Enable Documentation add buttons only when:
  // - the user is in the Variables view
  // - a specific variable is selected (i.e. user clicked a variable row)
  const hasVariableSelection = getRendererDatasetSelectionKind() === 'variable' && !!getRendererDatasetSelectedVariable();
  const inVariables = hasVariableSelection;
  const docActive = isDocTabActive();
  if (!inVariables || !docActive) {
    addElementBtn.disabled = true;
    addChildBtn.disabled = true;
    addSiblingBtn.disabled = true;
    if (deleteBtn) deleteBtn.disabled = true;
    if (moveUpBtn) moveUpBtn.disabled = true;
    if (moveDownBtn) moveDownBtn.disabled = true;
    return;
  }
  // Documentation for variables – allow Element and Child
  addElementBtn.disabled = false;
  const selectedName = getDocSelectedElementName();
  const hasSelection = !!selectedName;
  let base: string | null = null;
  let repeatable = false;
  let hasAllowedChildren = false;
  if (hasSelection) {
    base = normalizeName(selectedName as string);
    hasAllowedChildren = hasDocAllowedChildren(selectedName);
    // Sibling makes sense only for repeatable elements other than the local root "var"
    if (base.toLowerCase() !== 'var') {
      const selectedPath = getDocSelectedPath();
      const rootNode = getCurrentDocTreeRoot();
      const location = getDocLocationByPath(rootNode, selectedPath);
      repeatable = isRepeatable(base, location?.parent.name);
    } else {
      repeatable = false;
    }
  } else {
    hasAllowedChildren = hasDocAllowedChildren('var');
  }
  addChildBtn.disabled = !hasAllowedChildren;
  addSiblingBtn.disabled = !repeatable;
  if (deleteBtn) {
    const isRootVar = !hasSelection || (!!base && base.toLowerCase() === 'var');
    deleteBtn.disabled = isRootVar;
  }
  if (moveUpBtn || moveDownBtn) {
    let canMoveUp = false;
    let canMoveDown = false;
    const selectedPath = getDocSelectedPath();
    if (hasSelection && base && base.toLowerCase() !== 'var' && repeatable && selectedPath && selectedPath.length) {
      const rootNode = getCurrentDocTreeRoot();
      const loc = getDocLocationByPath(rootNode, selectedPath);
      if (loc && loc.parent.children) {
        const siblings = loc.parent.children;
        const normBase = base.toLowerCase();
        const positions: number[] = [];
        for (let i = 0; i < siblings.length; i += 1) {
          const nm = typeof siblings[i].name === 'string' ? siblings[i].name : '';
          if (nm && normalizeName(nm).toLowerCase() === normBase) positions.push(i);
        }
        const posIdx = positions.indexOf(loc.index);
        if (posIdx > 0) canMoveUp = true;
        if (posIdx !== -1 && posIdx < positions.length - 1) canMoveDown = true;
      }
    }
    if (moveUpBtn) moveUpBtn.disabled = !canMoveUp;
    if (moveDownBtn) moveDownBtn.disabled = !canMoveDown;
  }
};
