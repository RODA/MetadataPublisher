/** Commits active controls and waits for their application mutations before export. */

import { waitForPendingRendererMutations } from './ownedAsync';

export const flushActiveDocumentEdit = async (doc: Document = document): Promise<void> => {
  const active = doc.activeElement;
  if (active) {
    active.dispatchEvent(new Event('change', { bubbles: true }));
    if (active instanceof HTMLElement) active.blur();
  }
  await waitForPendingRendererMutations();
};
