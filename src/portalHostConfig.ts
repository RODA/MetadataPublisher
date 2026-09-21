/** Validates the optional configuration supplied by an embedding web host. */

export const PORTAL_HOST_CONFIG_SCHEMA = 'metadata-publisher-host-config' as const;

export type PortalWebRRuntimeConfig = {
    kind: 'webr';
    webrUrl?: string;
    scriptsBaseUrl?: string;
    packageLibraryBaseUrl?: string;
};

export type PortalRemoteRuntimeConfig = {
    kind: 'remote';
    apiBaseUrl: string;
};

export type PortalInitialDocumentConfig = {
    sourceUrl: string;
    sha256: string;
    language?: string;
    displayName?: string;
};

export type PortalPersistenceConfig = {
    saveUrl: string;
    csrfToken: string;
};

export type PortalHostConfig = {
    schema: typeof PORTAL_HOST_CONFIG_SCHEMA;
    runtime: PortalWebRRuntimeConfig | PortalRemoteRuntimeConfig;
    initialDocument?: PortalInitialDocumentConfig;
    persistence?: PortalPersistenceConfig;
    ui?: {
        notice?: string;
    };
};

export const defaultPortalHostConfig = (): PortalHostConfig => ({
    schema: PORTAL_HOST_CONFIG_SCHEMA,
    runtime: { kind: 'webr' },
});

const recordValue = (value: unknown, field: string): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${field} must be an object.`);
    }
    return value as Record<string, unknown>;
};

const optionalString = (value: unknown, field: string): string | undefined => {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${field} must be a non-empty string.`);
    }
    return value.trim();
};

const sameOriginUrl = (value: unknown, baseUrl: URL, field: string): string => {
    const input = optionalString(value, field);
    if (!input) throw new Error(`${field} is required.`);
    const resolved = new URL(input, baseUrl);
    if (resolved.origin !== baseUrl.origin) {
        throw new Error(`${field} must use the portal origin.`);
    }
    return resolved.toString();
};

export const parsePortalHostConfig = (value: unknown, baseHref: string): PortalHostConfig => {
    const root = recordValue(value, 'Portal host configuration');
    if (root.schema !== PORTAL_HOST_CONFIG_SCHEMA) {
        throw new Error(`Unsupported portal host configuration: ${String(root.schema ?? '')}.`);
    }
    const baseUrl = new URL(baseHref);
    const runtimeValue = recordValue(root.runtime, 'runtime');
    let runtime: PortalHostConfig['runtime'];
    if (runtimeValue.kind === 'webr') {
        runtime = {
            kind: 'webr',
            ...(optionalString(runtimeValue.webrUrl, 'runtime.webrUrl')
                ? { webrUrl: optionalString(runtimeValue.webrUrl, 'runtime.webrUrl') }
                : {}),
            ...(optionalString(runtimeValue.scriptsBaseUrl, 'runtime.scriptsBaseUrl')
                ? { scriptsBaseUrl: optionalString(runtimeValue.scriptsBaseUrl, 'runtime.scriptsBaseUrl') }
                : {}),
            ...(optionalString(runtimeValue.packageLibraryBaseUrl, 'runtime.packageLibraryBaseUrl')
                ? { packageLibraryBaseUrl: optionalString(runtimeValue.packageLibraryBaseUrl, 'runtime.packageLibraryBaseUrl') }
                : {}),
        };
    } else if (runtimeValue.kind === 'remote') {
        runtime = {
            kind: 'remote',
            apiBaseUrl: sameOriginUrl(runtimeValue.apiBaseUrl, baseUrl, 'runtime.apiBaseUrl'),
        };
    } else {
        throw new Error(`Unsupported portal runtime: ${String(runtimeValue.kind ?? '')}.`);
    }

    let initialDocument: PortalInitialDocumentConfig | undefined;
    if (root.initialDocument !== undefined) {
        const documentValue = recordValue(root.initialDocument, 'initialDocument');
        const sha256 = optionalString(documentValue.sha256, 'initialDocument.sha256')?.toLowerCase();
        if (!sha256 || !/^[a-f0-9]{64}$/u.test(sha256)) {
            throw new Error('initialDocument.sha256 must be a SHA-256 hexadecimal digest.');
        }
        initialDocument = {
            sourceUrl: sameOriginUrl(documentValue.sourceUrl, baseUrl, 'initialDocument.sourceUrl'),
            sha256,
            ...(optionalString(documentValue.language, 'initialDocument.language')
                ? { language: optionalString(documentValue.language, 'initialDocument.language') }
                : {}),
            ...(optionalString(documentValue.displayName, 'initialDocument.displayName')
                ? { displayName: optionalString(documentValue.displayName, 'initialDocument.displayName') }
                : {}),
        };
    }

    let ui: PortalHostConfig['ui'];
    if (root.ui !== undefined) {
        const uiValue = recordValue(root.ui, 'ui');
        const notice = optionalString(uiValue.notice, 'ui.notice');
        if (notice) ui = { notice };
    }

    let persistence: PortalPersistenceConfig | undefined;
    if (root.persistence !== undefined) {
        const persistenceValue = recordValue(root.persistence, 'persistence');
        const csrfToken = optionalString(persistenceValue.csrfToken, 'persistence.csrfToken');
        if (!csrfToken) throw new Error('persistence.csrfToken is required.');
        persistence = {
            saveUrl: sameOriginUrl(persistenceValue.saveUrl, baseUrl, 'persistence.saveUrl'),
            csrfToken,
        };
    }

    return {
        schema: PORTAL_HOST_CONFIG_SCHEMA,
        runtime,
        ...(initialDocument ? { initialDocument } : {}),
        ...(persistence ? { persistence } : {}),
        ...(ui ? { ui } : {}),
    };
};

export const loadPortalHostConfig = async (options: {
    locationHref?: string;
    locationSearch?: string;
    fetchImpl?: typeof fetch;
} = {}): Promise<PortalHostConfig> => {
    const locationHref = options.locationHref ?? window.location.href;
    const locationSearch = options.locationSearch ?? window.location.search;
    const configUrl = new URL('host-config.json', locationHref);
    configUrl.search = locationSearch;
    const response = await (options.fetchImpl ?? fetch)(configUrl, {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
    });
    if (response.status === 404) return defaultPortalHostConfig();
    if (!response.ok) {
        throw new Error(`Could not load portal host configuration (${response.status}).`);
    }
    return parsePortalHostConfig(await response.json(), locationHref);
};
