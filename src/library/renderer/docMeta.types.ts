/** State and callback contracts shared by documentation metadata controllers and views. */

export type AttributeSpec = {
  name: string;
  description: string;
  values?: string[];
  default?: string;
};

export type DocMetaAttrState = { enabled: boolean; value: string };

export type DocMetaState = {
  hasContent: boolean;
  content: string;
  contentHeight?: number;
  attrs: Record<string, DocMetaAttrState>;
};

export type DocMetaContext = {
  getElementMeta: (name?: string | null) => unknown;
  i18n: { t: (key: string, vars?: Record<string, string>, base?: string) => string };
  getDatasetSelectionKind: () => 'variable' | 'editor' | null;
  getDatasetSelectedVariable: () => string | null;
  docMetaStateByVariable: Record<string, Record<string, DocMetaState>>;
  allowedAttributesFor: (name?: string | null) => AttributeSpec[];
  getDocGlobalAttributeSpecs: () => AttributeSpec[];
  normalizeAttrName: (name: string) => string;
  resolveAttributeDefault: (spec?: AttributeSpec | null) => string;
};

export type SetDocMetaContext = (context: DocMetaContext) => void;

export type RenderDocMeta = (elementName: string) => void;
