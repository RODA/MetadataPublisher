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
