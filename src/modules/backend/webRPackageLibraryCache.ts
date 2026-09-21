import { ungzip } from 'pako';

export type PreparedWebRPackageLibrary = {
    metadata: unknown;
    blob: Blob;
    cacheKey: string;
    source: 'indexeddb' | 'deployment';
};

type WebRVfsSource = {
    sha256?: Record<string, unknown>;
};

const databaseName = 'metadata-publisher-webr-vfs';
const storeName = 'package-libraries';

const openDatabase = async (): Promise<IDBDatabase | null> => {
    if (typeof indexedDB === 'undefined') return null;

    return new Promise((resolve) => {
        const request = indexedDB.open(databaseName, 1);
        request.onupgradeneeded = () => {
            const database = request.result;
            if (!database.objectStoreNames.contains(storeName)) {
                database.createObjectStore(storeName, { keyPath: 'key' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
    });
};

const readCachedBlob = async (cacheKey: string): Promise<Blob | null> => {
    const database = await openDatabase();
    if (!database) return null;

    return new Promise((resolve) => {
        const transaction = database.transaction(storeName, 'readonly');
        const request = transaction.objectStore(storeName).get(cacheKey);

        request.onsuccess = () => {
            resolve(request.result?.blob instanceof Blob ? request.result.blob : null);
        };
        request.onerror = () => resolve(null);
        transaction.oncomplete = () => database.close();
        transaction.onerror = () => {
            database.close();
            resolve(null);
        };
        transaction.onabort = () => {
            database.close();
            resolve(null);
        };
    });
};

const writeCachedBlob = async (cacheKey: string, blob: Blob): Promise<void> => {
    const database = await openDatabase();
    if (!database) return;

    await new Promise<void>((resolve) => {
        const transaction = database.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);
        store.clear();
        store.put({
            key: cacheKey,
            blob,
            updatedAt: Date.now(),
        });
        transaction.oncomplete = () => {
            database.close();
            resolve();
        };
        transaction.onerror = () => {
            database.close();
            resolve();
        };
        transaction.onabort = () => {
            database.close();
            resolve();
        };
    });
};

const fetchJson = async (url: string): Promise<unknown> => {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Failed to fetch ${url}: ${response.statusText}`);
    }
    return response.json();
};

const readCacheKey = (source: unknown): string => {
    const hashes = (source as WebRVfsSource | null)?.sha256;
    const dataHash = String(hashes?.['library.data.gz'] || '');
    const metadataHash = String(hashes?.['library.js.metadata'] || '');

    if (!/^[a-f0-9]{64}$/u.test(dataHash) || !/^[a-f0-9]{64}$/u.test(metadataHash)) {
        throw new Error('WebR package-library source does not contain valid asset hashes.');
    }
    return `${dataHash}:${metadataHash}`;
};

const requestPersistentStorage = async (): Promise<void> => {
    if (
        typeof navigator === 'undefined'
        || !navigator.storage?.persist
        || !navigator.storage.persisted
    ) {
        return;
    }

    try {
        if (!await navigator.storage.persisted()) {
            await navigator.storage.persist();
        }
    } catch {}
};

export const prepareWebRPackageLibrary = async (
    baseUrl: string
): Promise<PreparedWebRPackageLibrary> => {
    const normalizedBaseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const [metadata, source] = await Promise.all([
        fetchJson(`${normalizedBaseUrl}library.js.metadata`),
        fetchJson(`${normalizedBaseUrl}vfs-source.json`),
    ]);
    const cacheKey = readCacheKey(source);
    const cached = await readCachedBlob(cacheKey);

    if (cached) {
        return { metadata, blob: cached, cacheKey, source: 'indexeddb' };
    }

    const response = await fetch(`${normalizedBaseUrl}library.data.gz`);
    if (!response.ok) {
        throw new Error(`Failed to fetch WebR package library: ${response.statusText}`);
    }
    const inflated = ungzip(new Uint8Array(await response.arrayBuffer()));
    const blob = new Blob([inflated as BlobPart], { type: 'application/octet-stream' });

    await Promise.all([
        writeCachedBlob(cacheKey, blob),
        requestPersistentStorage(),
    ]);

    return { metadata, blob, cacheKey, source: 'deployment' };
};
