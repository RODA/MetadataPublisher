/** Builds and serves the About-window profile from packaged application metadata. */

import type { App, IpcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { IpcInvoke } from '../../transport/ipcRoutes';
import { createLogger } from '../../library/logger';

const logger = createLogger('host:ipc:about-info');

type AboutProfile = {
    authorName?: unknown;
    authorUrl?: unknown;
    authorLabel?: unknown;
    body?: unknown;
    highlights?: unknown;
    copyrightHolder?: unknown;
    copyrightStartYear?: unknown;
};

type RegisterAboutInfoIpcOptions = {
    app: App;
    ipcMain: IpcMain;
    mainDirname: string;
};

const readPackageJson = (app: App, mainDirname: string): any => {
    const candidates = [
        path.join(app.getAppPath(), 'package.json'),
        path.resolve(mainDirname, '../package.json'),
        path.resolve(process.cwd(), 'package.json'),
    ];
    for (const file of candidates) {
        try {
            const raw = fs.readFileSync(file, 'utf8');
            return JSON.parse(raw || '{}');
        } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                logger.debug('failed to read About package metadata candidate', { file, error });
            }
        }
    }
    return {};
};

const readAboutProfile = (): AboutProfile => {
    const candidates = [
        path.resolve(process.cwd(), 'profile', 'about.json'),
        (typeof process !== 'undefined' && (process as any).resourcesPath)
            ? path.resolve((process as any).resourcesPath, 'profile', 'about.json')
            : '',
    ].filter(Boolean) as string[];

    for (const file of candidates) {
        try {
            if (!fs.existsSync(file)) continue;
            const raw = fs.readFileSync(file, 'utf8');
            const parsed = JSON.parse(raw || '{}');
            if (parsed && typeof parsed === 'object') return parsed as AboutProfile;
        } catch (error) {
            logger.warn('failed to read About profile', { file, error });
        }
    }
    return {};
};

const parseAuthor = (author: unknown): { name?: string; email?: string; url?: string } => {
    if (!author) return {};
    if (typeof author === 'object') {
        const a = author as any;
        const name = typeof a.name === 'string' ? a.name.trim() : '';
        const email = typeof a.email === 'string' ? a.email.trim() : '';
        const url = typeof a.url === 'string' ? a.url.trim() : '';
        return {
            name: name || undefined,
            email: email || undefined,
            url: url || undefined,
        };
    }

    const text = String(author || '').trim();
    if (!text) return {};
    const emailMatch = text.match(/<([^>]+)>/);
    const urlMatch = text.match(/\(([^)]+)\)/);
    const name = text
        .replace(/<[^>]+>/g, '')
        .replace(/\([^)]+\)/g, '')
        .trim();
    const email = (emailMatch && emailMatch[1]) ? emailMatch[1].trim() : '';
    const url = (urlMatch && urlMatch[1]) ? urlMatch[1].trim() : '';
    return {
        name: name || undefined,
        email: email || undefined,
        url: url || undefined,
    };
};

export const registerAboutInfoIpc = (options: RegisterAboutInfoIpcOptions): void => {
    options.ipcMain.handle(IpcInvoke.getAboutInfo, () => {
        const pkg = readPackageJson(options.app, options.mainDirname);
        const profile = readAboutProfile();
        const author = parseAuthor(pkg?.author);

        const profileAuthorName = String(profile.authorName || '').trim();
        const profileAuthorUrl = String(profile.authorUrl || '').trim();
        const authorName = profileAuthorName || author.name || 'Adrian Dusa';
        const authorUrl = profileAuthorUrl || author.url || '';
        return {
            version: options.app.getVersion(),
            authorName,
            authorUrl,
        };
    });
};
