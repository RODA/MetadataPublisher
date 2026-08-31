/**
 * The toolbar update button.
 *
 * While an update downloads, a blue circle shows the arrow travelling downwards. Once it
 * is ready the circle becomes pressable; pressing it quits, installs and reopens.
 *
 * The button keeps one width and names itself through its tooltip rather than widening
 * to spell out "Update". DialogCreator widens on hover, which it can afford because a
 * flexible spacer beside it absorbs the change; here the zoom controls hold the toolbar's
 * auto margin, so a growing button would drag them left and back on every pass of the
 * mouse, and reserving room for the label would leave a gap beside them instead.
 *
 * DialogCreator draws the arrow with its codicon font, which this application does not
 * ship, so the icon is an inline SVG instead.
 */

import { IpcEvent, IpcSend } from '../../transport/ipcRoutes';
import { i18n, setBrowserLocale } from './browserI18n';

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
        /* DialogCreator's topDownActivity, kept to its own timing and travel. */
        @keyframes app-update-download {
            0%   { transform: translateY(-8px); opacity: 0; }
            30%  { transform: translateY(0);    opacity: 1; }
            70%  { transform: translateY(0);    opacity: 1; }
            100% { transform: translateY(8px);  opacity: 0; }
        }

        .app-update-button {
            /* The toolbar is filled in after this runs, so the button cannot rely on
               being appended last; ordering it explicitly keeps it at the end. It carries
               no auto margin of its own: the zoom group already has one, and a second
               would split the free space between them and leave a gap. The zoom group
               therefore stays right-aligned and is pushed inwards once, when an update
               appears, and stays put from then on. */
            order: 9999;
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
            line-height: 1;
            overflow: hidden;
            transition: background-color 120ms ease;
        }

        .app-update-button[data-update-mode="available"]:hover,
        .app-update-button[data-update-mode="downloaded"]:hover {
            background: #0b66e4;
        }

        /* While the download runs the same button stays in place with the arrow
           travelling downwards, so the update is visibly on its way rather than the
           control vanishing and reappearing. */
        .app-update-button[data-update-mode="downloading"] {
            cursor: progress;
            background: #5aa2ee;
        }

        .app-update-button[data-update-mode="downloading"] .update-icon {
            animation: app-update-download 1.5s infinite linear;
        }

        .app-update-button:active {
            background: #0958c7;
            box-shadow: none;
        }

        .app-update-button.hidden {
            display: none;
        }

        /* The tooltip is drawn in the page rather than left to the platform, which
           did not show one here. Fixed positioning keeps it out of the toolbar's flow,
           so showing it moves nothing. */
        .app-update-tip {
            position: fixed;
            z-index: 2147483647;
            display: none;
            padding: 4px 8px;
            border-radius: 4px;
            background: rgba(38, 38, 38, 0.95);
            color: #ffffff;
            font-size: 12px;
            line-height: 1.35;
            white-space: nowrap;
            pointer-events: none;
            box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
        }

        .app-update-tip.visible {
            display: block;
        }

        .app-update-button .update-icon {
            width: 16px;
            height: 16px;
            /* The pointer must land on the button, not on the drawing inside it:
               Chromium resolves a tooltip over SVG content through the SVG's own title
               element and does not inherit the button's, so hovering the icon would
               show nothing. */
            pointer-events: none;
        }
    `;

    document.head.appendChild(style);
};

const createButton = (): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = BUTTON_ID;
    button.className = 'app-update-button hidden';

    button.innerHTML = `
        <svg class="update-icon" viewBox="0 0 16 16" aria-hidden="true"
             fill="none" stroke="currentColor" stroke-width="1.6"
             stroke-linecap="round" stroke-linejoin="round">
            <path d="M8 2v8" />
            <path d="M4.5 7.5 8 11l3.5-3.5" />
            <path d="M2.5 13h11" />
        </svg>
    `;

    return button;
};

const readyLabel = (): string => i18n.t('updater.button');

const availableLabel = (): string => i18n.t('updater.available');

const downloadingLabel = (state: AppUpdateState): string => {
    const base = i18n.t('updater.downloading');
    const percent = Math.round(state.percent || 0);
    return percent > 0 ? `${base} ${percent}%` : base;
};

const labelForState = (state: AppUpdateState): string => {
    if (state.mode === 'downloading') return downloadingLabel(state);
    if (state.mode === 'available') return availableLabel();
    return readyLabel();
};

const TIP_CLASS = 'app-update-tip';
const TIP_GAP = 6;

const createTooltip = (): HTMLElement => {
    const tip = document.createElement('div');
    tip.className = TIP_CLASS;
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
    return tip;
};

/**
 * Places the tooltip under the button, pulled back from the window edge when it would
 * otherwise run past it. The button sits at the far right, so a tooltip centred on it
 * would be cut off more often than not.
 */
const placeTooltip = (tip: HTMLElement, button: HTMLElement): void => {
    const anchor = button.getBoundingClientRect();
    const box = tip.getBoundingClientRect();

    const centred = anchor.left + (anchor.width / 2) - (box.width / 2);
    const rightmost = window.innerWidth - box.width - TIP_GAP;
    const left = Math.max(TIP_GAP, Math.min(centred, rightmost));

    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(anchor.bottom + TIP_GAP)}px`;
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

        const button = createButton();
        const tip = createTooltip();

        let tipText = readyLabel();
        let pointerInside = false;
        let lastState: AppUpdateState | null = null;

        const showTooltip = (): void => {
            if (!tipText || button.classList.contains('hidden')) return;
            tip.textContent = tipText;
            tip.classList.add('visible');
            placeTooltip(tip, button);
        };

        const hideTooltip = (): void => {
            tip.classList.remove('visible');
        };

        const setTipText = (text: string): void => {
            tipText = text;
            button.setAttribute('aria-label', text);
            if (pointerInside) showTooltip();
        };

        button.addEventListener('mouseenter', () => { pointerInside = true; showTooltip(); });
        button.addEventListener('mouseleave', () => { pointerInside = false; hideTooltip(); });
        button.addEventListener('focus', showTooltip);
        button.addEventListener('blur', hideTooltip);

        button.addEventListener('click', () => {
            // The press means "fetch it" while the update is merely offered and
            // "install it" once it is on disk; the main process knows which applies. A
            // download in progress is marked unavailable rather than disabled, because
            // a disabled control reports no tooltip.
            const mode = button.dataset.updateMode;
            if (mode !== 'available' && mode !== 'downloaded') return;
            if (button.getAttribute('aria-disabled') === 'true') return;
            client.sendMain(IpcSend.appUpdateAction);
        });

        // The language can change while the button is on screen, so its text is
        // recomputed from the state it is already showing rather than left as it was.
        client.onMain(IpcEvent.i18nLanguageChanged, (_event, lang) => {
            if (typeof lang === 'string' && lang) setBrowserLocale(lang);
            if (lastState) setTipText(labelForState(lastState));
        });

        client.onMain(IpcEvent.appUpdateState, (_event, payload) => {
            const state = payload as AppUpdateState | undefined;
            if (!state) return;

            lastState = state;
            button.dataset.updateMode = state.mode;

            if (state.mode === 'downloading') {
                setTipText(downloadingLabel(state));
                button.setAttribute('aria-disabled', 'true');
                button.classList.remove('hidden');
                return;
            }

            if (state.mode === 'available') {
                setTipText(availableLabel());
                button.removeAttribute('aria-disabled');
                button.classList.remove('hidden');
                return;
            }

            // Nothing to offer, so the toolbar goes back to how it was.
            if (state.mode !== 'downloaded') {
                button.classList.add('hidden');
                button.removeAttribute('aria-disabled');
                pointerInside = false;
                hideTooltip();
                return;
            }

            setTipText(readyLabel());
            button.removeAttribute('aria-disabled');
            button.classList.remove('hidden');
        });

        toolbar.appendChild(button);
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', attach, { once: true });
        return;
    }

    attach();
};
