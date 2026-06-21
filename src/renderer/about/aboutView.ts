/** Renders the About profile and translates its static document chrome. */

import i18n from '../main/browserI18n';

export type AboutInfo = {
    version?: string;
    authorName?: string;
    authorUrl?: string;
};

export const createAboutView = () => {
    let appVersion: string | null = null;
    let authorName: string | null = null;
    let authorUrl: string | null = null;

    const setAuthor = (name: string, url?: string) => {
        const el = document.getElementById('authorName');
        if (!el) return;

        el.textContent = '';

        const safeName = String(name || '').trim();
        const safeUrl = String(url || '').trim();

        if (safeName && safeUrl) {
            const link = document.createElement('a');
            link.href = safeUrl;
            link.textContent = safeName;
            link.target = '_blank';
            link.rel = 'noreferrer noopener';
            el.appendChild(link);
            return;
        }

        if (safeName) el.textContent = safeName;
    };

    const setVersion = (version: string) => {
        const el = document.getElementById('appVersion');
        if (el) el.textContent = version;
    };

    const applyInfo = (info: AboutInfo | null | undefined) => {
        if (!info || typeof info !== 'object') return;

        const version = typeof info.version === 'string' ? info.version.trim() : '';
        const name = typeof info.authorName === 'string' ? info.authorName.trim() : '';
        const url = typeof info.authorUrl === 'string' ? info.authorUrl.trim() : '';

        if (version) {
            appVersion = version;
            setVersion(appVersion);
        }
        if (name) authorName = name;
        if (url) authorUrl = url;

        if (authorName || authorUrl) {
            setAuthor(authorName || '', authorUrl || undefined);
        }
    };

    const translatePage = () => {
        try {
            i18n.translateDocument(document);
        } catch {}

        if (appVersion) setVersion(appVersion);
        if (authorName || authorUrl) setAuthor(authorName || '', authorUrl || undefined);
    };

    return {
        applyInfo,
        translatePage,
    };
};
