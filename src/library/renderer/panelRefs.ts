/** Shares resolved panel DOM references without repeated document queries. */

type RendererPanelRefs = {
  docArea: HTMLElement | null;
  metaArea: HTMLElement | null;
  metaContent: HTMLElement | null;
};

const refs: RendererPanelRefs = {
  docArea: null,
  metaArea: null,
  metaContent: null,
};

export const setRendererPanelRefs = (nextRefs: Partial<RendererPanelRefs>) => {
  if ('docArea' in nextRefs) refs.docArea = nextRefs.docArea ?? null;
  if ('metaArea' in nextRefs) refs.metaArea = nextRefs.metaArea ?? null;
  if ('metaContent' in nextRefs) refs.metaContent = nextRefs.metaContent ?? null;
};

export const getDocArea = () => refs.docArea;

export const getMetaArea = () => refs.metaArea;

export const getMetaContent = () => refs.metaContent;

export const hasMetadataPanel = () => {
  return !!refs.metaArea?.classList.contains('has-metadata');
};

export const setMetadataPanelVisible = (visible: boolean) => {
  refs.metaArea?.classList.toggle('has-metadata', visible);
};

export const clearMetaContent = () => {
  if (refs.metaContent) refs.metaContent.innerHTML = '';
};
