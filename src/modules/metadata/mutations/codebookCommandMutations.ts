/** Applies generic documentation commands to codebook trees or isolated variable XML. */

import {
    type AnyNode,
    ensureAttributes,
    ensurePath,
    parseXmlToTree,
    resolvePath,
    serializeNode,
    toNode,
} from './codebookXmlTree';
import { normalizeVarChildOrder } from './codebookVarXmlHelpers';

const applyCommandToTree = (root: AnyNode, cmdObj: Record<string, unknown>): { ok: boolean; error?: string } => {
    const op = String(cmdObj.op ?? '');
    const xpath = cmdObj.xpath;

    if (op === 'makePath') {
        return ensurePath(root, xpath);
    }

    if (op === 'addChildren') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such parent element in xpath.' };
        const raw = cmdObj.with;
        const nodesRaw = Array.isArray(raw) ? raw : [raw];
        const nodes = nodesRaw.map((value) => toNode(value)).filter(Boolean) as AnyNode[];
        if (!nodes.length) return { ok: false, error: 'Missing child element to add.' };
        if (!Array.isArray(loc.node.children)) loc.node.children = [];
        nodes.forEach((node) => loc.node!.children!.push(node));
        return { ok: true };
    }

    if (op === 'removeChildren') {
        const loc = resolvePath(root, xpath);
        if (!loc.node || !loc.parent || loc.absIndex < 0) return { ok: false, error: 'No such child element in xpath.' };
        loc.parent.children!.splice(loc.absIndex, 1);
        return { ok: true };
    }

    if (op === 'moveChild') {
        const loc = resolvePath(root, xpath);
        if (!loc.node || !loc.parent || loc.absIndex < 0) return { ok: false, error: 'No such child element in xpath.' };
        const to = Number(cmdObj.to);
        if (!Number.isFinite(to) || to <= 0) return { ok: false, error: 'Target position is invalid for moveChild.' };
        const siblings = Array.isArray(loc.parent.children) ? loc.parent.children : [];
        const sameName = (name: string) => siblings
            .map((node, index) => ({ node, index }))
            .filter((entry) => String(entry.node?.name) === name)
            .map((entry) => entry.index);
        const before = sameName(String(loc.node.name));
        const currentPos = before.indexOf(loc.absIndex) + 1;
        if (currentPos <= 0) return { ok: false, error: 'Index out of range for moveChild.' };
        const targetPos = Math.max(1, Math.min(before.length, Math.trunc(to)));
        if (currentPos === targetPos) return { ok: true };
        const [moved] = siblings.splice(loc.absIndex, 1);
        const after = siblings
            .map((node, index) => ({ node, index }))
            .filter((entry) => String(entry.node?.name) === String(moved?.name))
            .map((entry) => entry.index);
        if (!after.length) {
            siblings.push(moved);
            return { ok: true };
        }
        if (targetPos > after.length) {
            const insertAt = after[after.length - 1] + 1;
            siblings.splice(insertAt, 0, moved);
            return { ok: true };
        }
        const insertAt = after[targetPos - 1];
        siblings.splice(insertAt, 0, moved);
        return { ok: true };
    }

    if (op === 'addContent' || op === 'changeContent') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such child element in xpath.' };
        loc.node.value = String(cmdObj.value ?? '');
        return { ok: true };
    }

    if (op === 'removeContent') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such child element in xpath.' };
        delete loc.node.value;
        return { ok: true };
    }

    if (op === 'addAttributes' || op === 'changeAttributes') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such child element in xpath.' };
        const attrs = (cmdObj.attrs && typeof cmdObj.attrs === 'object') ? (cmdObj.attrs as Record<string, unknown>) : null;
        if (!attrs) return { ok: false, error: 'Missing attrs payload.' };
        const target = ensureAttributes(loc.node);
        Object.entries(attrs).forEach(([key, value]) => {
            target[String(key)] = String(value ?? '');
        });
        return { ok: true };
    }

    if (op === 'removeAttributes') {
        const loc = resolvePath(root, xpath);
        if (!loc.node) return { ok: false, error: 'No such child element in xpath.' };
        const attrs = Array.isArray(cmdObj.attrs) ? cmdObj.attrs.map((value) => String(value)) : [];
        const target = ensureAttributes(loc.node);
        attrs.forEach((key) => {
            delete target[key];
        });
        return { ok: true };
    }

    return { ok: false, error: `Unsupported operation: ${op}` };
};

const parseCmd = (cmd: string | Record<string, unknown>): { ok: boolean; cmd?: Record<string, unknown>; error?: string } => {
    if (typeof cmd === 'object' && cmd) return { ok: true, cmd };
    if (typeof cmd !== 'string' || !cmd.trim()) return { ok: false, error: 'invalid-command' };
    try {
        const parsed = JSON.parse(cmd);
        if (!parsed || typeof parsed !== 'object') return { ok: false, error: 'invalid-command' };
        return { ok: true, cmd: parsed as Record<string, unknown> };
    } catch {
        return { ok: false, error: 'invalid-command-json' };
    }
};

export const applyCodebookCommandJs = (
    root: unknown,
    cmd: string | Record<string, unknown>
): { ok: boolean; error?: string } => {
    const node = (root && typeof root === 'object' && typeof (root as any).name === 'string')
        ? (root as AnyNode)
        : null;
    if (!node) return { ok: false, error: 'No codebook loaded.' };
    const parsed = parseCmd(cmd);
    if (!parsed.ok || !parsed.cmd) return { ok: false, error: parsed.error || 'invalid-command' };
    return applyCommandToTree(node, parsed.cmd);
};

export const applyCommandToVarXmlJs = (
    xml: string,
    cmd: string | Record<string, unknown>
): { ok: boolean; xml?: string; error?: string } => {
    const root = parseXmlToTree(String(xml || ''));
    if (!root) return { ok: false, error: 'Failed to parse var XML.' };
    const parsed = parseCmd(cmd);
    if (!parsed.ok || !parsed.cmd) return { ok: false, error: parsed.error || 'invalid-command' };
    const applied = applyCommandToTree(root, parsed.cmd);
    if (!applied.ok) return applied;
    normalizeVarChildOrder(root);
    return { ok: true, xml: serializeNode(root, 0) };
};
