/** State and operation contracts for the documentation tree controller. */

import type { DocMetaContext } from './docMeta.types';

export type DocTreeNode = {
  name: string;
  children?: DocTreeNode[];
  // MetadataPublisher internal flags (UI-only). Keep out of standard DDI content.
  mp?: {
    materialized?: boolean;
    content?: boolean;
    attrs?: Record<string, boolean>;
    // True when the XML element has a direct text node child (even if whitespace-only).
    // Used to decide addContent vs changeContent safely.
    hasTextNode?: boolean;
    // Snapshot of current XML content/attributes for display + initial editor state.
    text?: string;
    attrValues?: Record<string, string>;
  };
};

export type DocTreeLocation = { parent: DocTreeNode; node: DocTreeNode; index: number };

export type DocTreeContext = {
  updateDocAddButtons: () => void;
  formatElementLabel: (name: string) => string;
};

export type SetDocMetaContext = (context: DocMetaContext) => void;

export type GetDocMetaContext = () => DocMetaContext | null;

export type SetDocTreeContext = (context: DocTreeContext) => void;

export type GetDocTreeContext = () => DocTreeContext | null;

export type GetDocTreeElementFormatter = () => (name: string) => string;

export type GetDocSelectedElementName = () => string | null;

export type SetDocSelectedElementName = (name: string | null) => void;

export type GetDocSelectedPath = () => number[] | null;

export type SetDocSelectedPath = (path: number[] | null) => void;

export type SetDocRepeatableElements = (elements: Record<string, unknown> | undefined) => void;

export type IsRepeatable = (base: string, parentName?: string | null) => boolean;

export type HasDocAllowedChildren = (name: string | null) => boolean;

export type GetCurrentDocTreeRoot = () => DocTreeNode;

export type GetDocLocationByPath = (root: DocTreeNode, path: number[] | null) => DocTreeLocation | null;

export type DeleteFromDocTreeByPath = (root: DocTreeNode, path: number[] | null) => void;

export type InsertIntoDocTree = (root: DocTreeNode, parentName: string, childName: string) => void;

export type AddSiblingInDocTree = (root: DocTreeNode, path: number[] | null, targetName: string) => void;

export type IsDocTabActive = () => boolean;

export type RenderDocTree = (root: HTMLElement | null) => void;
