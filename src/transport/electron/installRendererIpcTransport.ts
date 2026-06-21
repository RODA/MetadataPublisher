/** Installs Electron IPC as the application client transport during renderer startup. */

import { installAppClientTransport } from '../appClient';
import {
    invokeMain,
    invokeTypedMain,
    onMain,
    sendMain,
} from './rendererIpc';

installAppClientTransport({
    invokeMain,
    invokeTypedMain,
    onMain: onMain as any,
    sendMain,
});
