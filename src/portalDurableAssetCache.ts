const waitForServiceWorkerControl = async (): Promise<void> => {
    if (navigator.serviceWorker.controller) return;

    await new Promise<void>((resolve) => {
        const finish = (): void => {
            clearTimeout(timeout);
            navigator.serviceWorker.removeEventListener('controllerchange', finish);
            resolve();
        };
        const timeout = window.setTimeout(finish, 1500);
        navigator.serviceWorker.addEventListener('controllerchange', finish);
        if (navigator.serviceWorker.controller) finish();
    });
};

const requestPersistentStorage = async (): Promise<void> => {
    if (!navigator.storage?.persist || !navigator.storage.persisted) return;
    try {
        if (!await navigator.storage.persisted()) {
            await navigator.storage.persist();
        }
    } catch {}
};

export const startPortalDurableAssetCache = async (): Promise<void> => {
    if (!('serviceWorker' in navigator)) return;

    const registration = (async () => {
        try {
            await navigator.serviceWorker.register(
                new URL('service-worker.js', document.baseURI),
                { scope: './' }
            );
            void requestPersistentStorage();
            await waitForServiceWorkerControl();
        } catch (error) {
            console.warn('MetadataPublisher durable asset cache is unavailable', error);
        }
    })();

    let timeout: number | undefined;
    await Promise.race([
        registration,
        new Promise<void>((resolve) => {
            timeout = window.setTimeout(resolve, 1500);
        }),
    ]);
    if (timeout !== undefined) window.clearTimeout(timeout);
};
