/** Tracks the shared Enter-to-commit listener and the controls it currently governs. */

let enterCommitListenerInstalled = false;
let suppressCommitUntil = 0;

export const isEnterCommitListenerInstalled = (): boolean => enterCommitListenerInstalled;

export const markEnterCommitListenerInstalled = (): void => {
  enterCommitListenerInstalled = true;
};

export const suppressCommitFor = (durationMs: number): void => {
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  suppressCommitUntil = Date.now() + safeDuration;
};

export const shouldSuppressCommit = (): boolean => Date.now() < suppressCommitUntil;
