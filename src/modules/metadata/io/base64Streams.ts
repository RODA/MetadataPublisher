/** Streaming Base64 encoder used when embedding binary datasets in XML exports. */

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const decodeValue = (char: string): number => {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error('Invalid base64 payload');
    return value;
};

const decodeQuartets = (text: string): Uint8Array => {
    if (!text) return new Uint8Array();
    const output: number[] = [];
    for (let offset = 0; offset < text.length; offset += 4) {
        const block = text.slice(offset, offset + 4);
        if (block.length !== 4) throw new Error('Invalid base64 payload length');
        if ((block[2] === '=' && block[3] !== '=') ||
            (block[3] === '=' && offset + 4 !== text.length)) throw new Error('Invalid base64 padding');
        const a = decodeValue(block[0]);
        const b = decodeValue(block[1]);
        const c = block[2] === '=' ? 0 : decodeValue(block[2]);
        const d = block[3] === '=' ? 0 : decodeValue(block[3]);
        output.push((a << 2) | (b >> 4));
        if (block[2] !== '=') output.push(((b & 15) << 4) | (c >> 2));
        if (block[3] !== '=') output.push(((c & 3) << 6) | d);
    }
    return Uint8Array.from(output);
};

export const createBase64DecodeStream = (): TransformStream<string, Uint8Array> => {
    let carry = '';
    let padded = false;
    return new TransformStream<string, Uint8Array>({
        transform(chunk, controller) {
            const clean = carry + chunk.replace(/\s+/g, '');
            if (padded && clean) throw new Error('Data after base64 padding');
            const length = clean.length - clean.length % 4;
            const block = clean.slice(0, length);
            carry = clean.slice(length);
            if (block) {
                const bytes = decodeQuartets(block);
                padded = block.endsWith('=');
                if (padded && carry) throw new Error('Data after base64 padding');
                controller.enqueue(bytes);
            }
        },
        flush() {
            if (carry) throw new Error('Invalid base64 payload length');
        },
    });
};

const encodeTriples = (bytes: Uint8Array): string => {
    let output = '';
    for (let offset = 0; offset < bytes.length; offset += 3) {
        const remaining = bytes.length - offset;
        const a = bytes[offset];
        const b = remaining > 1 ? bytes[offset + 1] : 0;
        const c = remaining > 2 ? bytes[offset + 2] : 0;
        output += alphabet[a >> 2];
        output += alphabet[((a & 3) << 4) | (b >> 4)];
        output += remaining > 1 ? alphabet[((b & 15) << 2) | (c >> 6)] : '=';
        output += remaining > 2 ? alphabet[c & 63] : '=';
    }
    return output;
};

export const createBase64EncodeStream = (): TransformStream<Uint8Array, string> => {
    let carry = new Uint8Array();
    return new TransformStream<Uint8Array, string>({
        transform(chunk, controller) {
            const bytes = new Uint8Array(carry.length + chunk.length);
            bytes.set(carry);
            bytes.set(chunk, carry.length);
            const safeLength = Math.floor(bytes.length / 3) * 3;
            if (safeLength > 0) controller.enqueue(encodeTriples(bytes.subarray(0, safeLength)));
            carry = bytes.slice(safeLength);
        },
        flush(controller) {
            if (carry.length) controller.enqueue(encodeTriples(carry));
        },
    });
};
