/** Holds mutable codebook session state behind explicit getters and reset operations. */

import type { JsonValue } from '../dditree.types';
import type { ElementIndex } from '../codebook.types';
import type { VarXmlIndex } from '../fragments/varXmlIndex';
import type { DdiLanguageProfile } from '../language/ddiLanguageProfile';
import { createLogger } from '../../../library/logger';
const logger = createLogger('metadata:store');

export type CodebookImportSource = 'menu' | 'dragdrop' | 'unknown';

export type VarXmlFragment = {
    xml: string;
    prefix: string;
};

export type DocumentLanguageState = {
    languages: string[];
    selectedLanguage: string | null;
    pendingReviewCount: number;
    selectedPendingReviewCount: number;
};

export type CodebookState = {
    dditree: JsonValue | null;
    ddielements: JsonValue | null;
    ddiglobalAttributes: JsonValue | null;
    ddielementIndex: ElementIndex | null;
    ddiChildOrder: Map<string, string[]>;
    loadedCodebook: JsonValue | null;
    monolang: boolean;
    loadedCodebookSourcePath: string | null;
    loadedCodebookRecoveryPath: string | null;
    loadedCodebookExportHintPath: string | null;
    loadedCodebookSavePath: string | null;
    loadedCodebookImportSource: CodebookImportSource;
    varXmlIndex: VarXmlIndex | null;
    shadowXmlPath: string | null;
    varXmlOverrides: Map<string, VarXmlFragment>;
    varXmlFragments: Map<string, VarXmlFragment>;
    varFragmentStoreDir: string | null;
    varFragmentOrder: string[];
    variableOrderEdited: boolean;
    lastUserActionAt: number;
    codebookDirty: boolean;
    dataDscrTouched: boolean;
    documentLanguages: string[];
    languageProfile: DdiLanguageProfile | null;
    selectedDocumentLanguage: string | null;
    pendingLabelTranslationReviews: Map<string, Set<string>>;
};

export type CodebookStateListener = (state: Readonly<CodebookState>) => void;

const createInitialState = function(): CodebookState {
    return {
        dditree: null,
        ddielements: null,
        ddiglobalAttributes: null,
        ddielementIndex: null,
        ddiChildOrder: new Map(),
        loadedCodebook: null,
        monolang: false,
        loadedCodebookSourcePath: null,
        loadedCodebookRecoveryPath: null,
        loadedCodebookExportHintPath: null,
        loadedCodebookSavePath: null,
        loadedCodebookImportSource: 'unknown',
        varXmlIndex: null,
        shadowXmlPath: null,
        varXmlOverrides: new Map(),
        varXmlFragments: new Map(),
        varFragmentStoreDir: null,
        varFragmentOrder: [],
        variableOrderEdited: false,
        lastUserActionAt: 0,
        codebookDirty: false,
        dataDscrTouched: false,
        documentLanguages: [],
        languageProfile: null,
        selectedDocumentLanguage: null,
        pendingLabelTranslationReviews: new Map()
    };
};

export class CodebookStore {
    private state = createInitialState();
    private listeners = new Set<CodebookStateListener>();
    private batchDepth = 0;
    private commitEffects: Array<() => void> = [];

    getState(): Readonly<CodebookState> {
        return this.state;
    }

    update(patch: Partial<CodebookState>): void {
        this.state = Object.assign({}, this.state, patch);
        if (!this.batchDepth) this.notify();
    }

    batch(operation: () => void): void {
        this.prepareBatch(operation)();
    }

    afterCommit(effect: () => void): void {
        if (this.batchDepth) this.commitEffects.push(effect);
        else effect();
    }

    // Validate every setter before cancelling resources belonging to the old
    // session. Keep staged fields invisible while an asynchronous drain runs.
    prepareBatch(operation: () => void): () => void {
        if (this.batchDepth) throw new Error('Nested codebook preparation is unsupported');
        const previous = this.state;
        const previousEffects = this.commitEffects;
        this.commitEffects = [];
        this.batchDepth++;
        try {
            operation();
            const prepared = this.state;
            const effects = this.commitEffects;
            let committed = false;
            return () => {
                if (committed) return;
                committed = true;
                this.state = prepared;
                for (const effect of effects) {
                    try { effect(); } catch (error) { logger.error('codebook commit effect failed', { error }); }
                }
                if (prepared !== previous) this.notify();
            };
        } finally {
            this.batchDepth--;
            this.state = previous;
            this.commitEffects = previousEffects;
        }
    }

    reset(): void {
        try {
            this.state.varXmlIndex?.stop();
        }
        catch {}

        this.state = createInitialState();
        this.notify();
    }

    subscribe(listener: CodebookStateListener): () => void {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    }

    markUserAction(): void {
        this.update({
            lastUserActionAt: Date.now()
        });
    }

    isUserActive(thresholdMs = 1200): boolean {
        return Date.now() - this.state.lastUserActionAt < thresholdMs;
    }

    private notify(): void {
        this.listeners.forEach((listener) => {
            try { listener(this.state); }
            catch (error) { logger.error('codebook state observer failed', { error }); }
        });
    }
}

export const codebookStore = new CodebookStore();
