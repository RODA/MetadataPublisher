/** Creates disposable ownership scopes for listeners, views, and asynchronous work. */

export type LifecycleOwner = {
  signal: AbortSignal;
  onDispose: (cleanup: () => void) => void;
};

export const createLifecycleOwnerRegistry = () => {
  const owners = new Map<string, () => void>();

  const dispose = (key: string): void => {
    owners.get(key)?.();
  };

  const begin = (key: string): LifecycleOwner => {
    dispose(key);
    const controller = new AbortController();
    const cleanups: Array<() => void> = [];
    let active = true;
    const disposeOwner = () => {
      if (!active) return;
      active = false;
      controller.abort();
      for (const cleanup of cleanups.splice(0)) {
        try { cleanup(); } catch {}
      }
      if (owners.get(key) === disposeOwner) owners.delete(key);
    };
    owners.set(key, disposeOwner);
    return {
      signal: controller.signal,
      onDispose: (cleanup) => {
        if (!active) {
          try { cleanup(); } catch {}
          return;
        }
        cleanups.push(cleanup);
      },
    };
  };

  const disposeMatching = (predicate: (key: string) => boolean): void => {
    for (const key of Array.from(owners.keys())) {
      if (predicate(key)) dispose(key);
    }
  };

  const disposeAll = (): void => disposeMatching(() => true);

  return { begin, dispose, disposeAll, disposeMatching, keys: () => Array.from(owners.keys()) };
};
