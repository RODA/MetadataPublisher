/**
 * The toolbar update button, ported from DialogCreator.
 *
 * A round blue button appears at the right of the toolbar once an update has been
 * downloaded, and widens on hover to read "Update". Pressing it installs and restarts.
 * Nothing interrupts the user: while the download is running the button stays hidden,
 * and it never appears at all unless there is something ready to install.
 *
 * DialogCreator draws the arrow with its codicon font, which this application does not
 * ship, so the icon is an inline SVG instead.
 */

import { IpcEvent, IpcSend } from '../../transport/ipcRoutes';

type AppUpdateButtonMode = 'available' | 'downloading' | 'downloaded' | 'hidden';

type AppUpdateState = {
    mode: AppUpdateButtonMode;
    percent: number;
    version: string;
};

type AppClient = {
    sendMain: (route: string, ...args: unknown[]) => void;
    onMain: (route: string, listener: (event: unknown, ...args: unknown[]) => void) => () => void;
};

const STYLE_ID = 'metadata-publisher-update-button-styles';
const BUTTON_ID = 'app-update-button';

const installStyles = (): void => {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
        .app-update-button {
            /* The toolbar is filled in after this runs, so the button cannot rely on
               being appended last. Ordering it explicitly keeps it at the right edge
               whatever else arrives afterwards. */
            order: 9999;
            margin-left: auto;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 32px;
            height: 24px;
            padding: 0;
            background: #328ee9;
            color: #ffffff;
            border: 1px solid #0b5ed7;
            border-radius: 999px;
            box-shadow: 0 1px 0 rgba(255, 255, 255, 0.25) inset;
            cursor: pointer;
            font-size: 13px;
            font-weight: 600;
            line-height: 1;
            overflow: hidden;
            transition: width 120ms ease, background-color 120ms ease;
        }

        .app-update-button .update-text {
            display: none;
            white-space: nowrap;
        }

        .app-update-button:hover {
            width: 86px;
            padding: 0 12px;
            background: #0b66e4;
        }

        .app-update-button:hover .update-icon {
            display: none;
        }

        .app-update-button:hover .update-text {
            display: inline-block;
        }

        .app-update-button:active {
            background: #0958c7;
            box-shadow: none;
        }

        .app-update-button.hidden {
            display: none;
        }

        .app-update-button .update-icon {
            width: 16px;
            height: 16px;
        }
    `;

    document.head.appendChild(style);
};

const createButton = (label: string): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = BUTTON_ID;
    button.className = 'app-update-button hidden';
    button.title = label;
    button.setAttribute('aria-label', label);

    button.innerHTML = `
        <svg class="update-icon" viewBox="0 0 16 16" aria-hidden="true"
             fill="none" stroke="currentColor" stroke-width="1.6"
             stroke-linecap="round" stroke-linejoin="round">
            <path d="M8 2v8" />
            <path d="M4.5 7.5 8 11l3.5-3.5" />
            <path d="M2.5 13h11" />
        </svg>
        <span class="update-text"></span>
    `;

    const text = button.querySelector('.update-text');
    if (text) text.textContent = label;

    return button;
};

const translate = (key: string, fallback: string): string => {
    const bridge = (window as typeof window & {
        i18n?: { t?: (key: string) => string };
    }).i18n;
    const translated = bridge?.t?.(key);
    // The preload translator echoes the key back when it has no phrase for it.
    return translated && translated !== key ? translated : fallback;
};

export const installUpdateButton = (): void => {
    const attach = (): void => {
        const toolbar = document.getElementById('toolbar');
        if (!toolbar || document.getElementById(BUTTON_ID)) return;

        const client = (window as typeof window & {
            metadataPublisherAppClient?: AppClient;
        }).metadataPublisherAppClient;
        if (!client) return;

        installStyles();

        const label = translate('updater.button', 'Update');
        const button = createButton(label);

        button.addEventListener('click', () => {
            if (button.disabled) return;
            button.disabled = true;
            client.sendMain(IpcSend.appUpdateAction);
        });

        client.onMain(IpcEvent.appUpdateState, (_event, payload) => {
            const state = payload as AppUpdateState | undefined;
            if (!state) return;

            button.dataset.updateMode = state.mode;

            // Only a downloaded update is actionable. Anything else leaves the toolbar
            // as it was rather than showing a control that cannot do anything yet.
            if (state.mode !== 'downloaded') {
                button.classList.add('hidden');
                button.disabled = false;
                return;
            }

            const versioned = state.version
                ? `${label} ${state.version}`
                : label;
            button.title = versioned;
            button.setAttribute('aria-label', versioned);
            button.classList.remove('hidden');
            button.disabled = false;
        });

        toolbar.appendChild(button);
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', attach, { once: true });
        return;
    }

    attach();
};
