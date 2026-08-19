/** Holds mutable codebook session state behind explicit getters and reset operations. */

import type { JsonValue } from '../dditree.types';
import type { ElementIndex } from '../codebook.types';
import type { VarXmlIndex } from '../fragments/varXmlIndex';
import type { DdiLanguageProfile } from '../language/ddiLanguageProfile';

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
    loadedCodebookExportHintPath: string | null;
    loadedCodebookSavePath: string | null;
    loadedCodebookImportSource: CodebookImportSource;
    varXmlIndex: VarXmlIndex | null;
    shadowXmlPath: string | null;
    varXmlOverrides: Map<string, VarXmlFragment>;
    varXmlFragments: Map<string, VarXmlFragment>;
    varFragmentStoreDir: string | null;
    varFragmentOrder: string[];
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
        loadedCodebookExportHintPath: null,
        loadedCodebookSavePath: null,
        loadedCodebookImportSource: 'unknown',
        varXmlIndex: null,
        shadowXmlPath: null,
        varXmlOverrides: new Map(),
        varXmlFragments: new Map(),
        varFragmentStoreDir: null,
        varFragmentOrder: [],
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

    getState(): Readonly<CodebookState> {
        return this.state;
    }

    update(patch: Partial<CodebookState>): void {
        this.state = Object.assign({}, this.state, patch);
        this.notify();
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
            listener(this.state);
        });
    }
}

export const codebookStore = new CodebookStore();
