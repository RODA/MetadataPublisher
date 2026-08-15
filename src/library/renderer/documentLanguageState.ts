/** Renderer-local mirror of the host-owned document content language. */

let selectedDocumentLanguage: string | null = null;

export const setRendererDocumentLanguage = (language: string | null): void => {
  selectedDocumentLanguage = typeof language === 'string' && language.trim()
    ? language.trim()
    : null;
};

export const getRendererDocumentLanguage = (): string | null => selectedDocumentLanguage;
