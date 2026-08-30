/** Applies platform startup safeguards and installs main-process failure diagnostics. */

import type { App, Dialog } from 'electron';
import * as fs from 'fs';
import { createLogger } from '../../library/logger';

export type StartupFailureReporter = (title: string, error: unknown) => void;

const logger = createLogger('host:startup');

export type StartupFailureReporterOptions = {
    /**
     * Suppresses the modal error box. `dialog.showErrorBox` blocks the main process
     * until a human dismisses it, so in an automated or headless run it turns any
     * startup failure into an unkillable hang that hides the failure it was meant to
     * report. Unattended runs get the log line only.
     */
    suppressDialog?: boolean;
};

export const createStartupFailureReporter = (
    dialog: Dialog,
    options: StartupFailureReporterOptions = {}
): StartupFailureReporter => {
    return (title: string, error: unknown): void => {
        const details = error instanceof Error
            ? `${error.message}${error.stack ? `\n\n${error.stack}` : ''}`
            : String(error);
        const message = `${title}\n\n${details}`;

        logger.error('startup failure', { title, error });

        if (options.suppressDialog) return;

        try {
            dialog.showErrorBox('MetadataPublisher startup error', message);
        } catch (dialogError) {
            logger.warn('failed to show startup failure dialog', { title, dialogError });
        }
    };
};

const readLinuxSystemHint = (filePath: string): string => {
    try {
        return fs.readFileSync(filePath, 'utf8').toLowerCase();
    } catch {
        return '';
    }
};

const isLikelyVirtualizedLinux = (): boolean => {
    if (process.platform !== 'linux') return false;

    const hints = [
        readLinuxSystemHint('/sys/devices/virtual/dmi/id/sys_vendor'),
        readLinuxSystemHint('/sys/devices/virtual/dmi/id/product_name'),
        readLinuxSystemHint('/sys/devices/virtual/dmi/id/board_vendor'),
        readLinuxSystemHint('/sys/devices/virtual/dmi/id/bios_vendor'),
        readLinuxSystemHint('/proc/cpuinfo'),
        readLinuxSystemHint('/proc/device-tree/model'),
    ].join('\n');

    return [
        'parallels',
        'vmware',
        'virtualbox',
        'kvm',
        'qemu',
        'xen',
        'hyper-v',
        'microsoft corporation',
        'bochs',
        'bhyve',
        'hypervisor',
        'virtio',
    ].some((marker) => hints.includes(marker));
};

export const configureLinuxRendering = (app: App): void => {
    if (process.platform !== 'linux') return;

    const ozone = String(process.env.MP_OZONE_PLATFORM || '').trim().toLowerCase();
    if (ozone === 'wayland' || ozone === 'x11') {
        app.commandLine.appendSwitch('ozone-platform', ozone);
    } else if (ozone === 'auto') {
        app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
    }
    if (ozone === 'wayland') {
        app.commandLine.appendSwitch('enable-features', 'UseOzonePlatform');
    }

    const forceSoftwareRendering =
        process.env.MP_FORCE_SOFTWARE_RENDERING === '1' ||
        ((isLikelyVirtualizedLinux() || process.arch === 'arm64') && process.env.MP_ENABLE_GPU !== '1');

    if (forceSoftwareRendering) {
        // Linux VMs and some arm64 environments can crash in the Chromium GPU process at startup.
        app.disableHardwareAcceleration();
        app.commandLine.appendSwitch('disable-gpu');
        app.commandLine.appendSwitch('disable-software-rasterizer');
    }
};

export const registerMainProcessDiagnostics = (
    app: App,
    reportStartupFailure: StartupFailureReporter
): void => {
    process.on('uncaughtException', (error) => {
        reportStartupFailure('Uncaught exception in the main process.', error);
    });

    process.on('unhandledRejection', (reason) => {
        reportStartupFailure('Unhandled promise rejection in the main process.', reason);
    });

    app.on('child-process-gone', (_event, details) => {
        if (details.type === 'GPU') {
            reportStartupFailure(
                'The GPU process exited unexpectedly.',
                new Error(`reason=${details.reason}; exitCode=${details.exitCode}`)
            );
        }
    });

    // Suppress noisy DevTools protocol Autofill warnings printed by Chromium/Electron.
    // These are unrelated to app behavior and appear when DevTools are open.
    app.on('web-contents-created', (_event, contents) => {
        contents.on('console-message', (event, _level, message, _line, sourceId) => {
            const fromDevTools = typeof sourceId === 'string' && sourceId.startsWith('devtools://');
            const isAutofillNoise =
                typeof message === 'string' &&
                (message.includes('Autofill.enable') || message.includes('Autofill.setAddresses'));
            if (fromDevTools && isAutofillNoise) {
                event.preventDefault();
            }
        });
    });
};
