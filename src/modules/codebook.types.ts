export type ElementAttribute = {
    name: string;
    description: string;
};

export type ElementIndexEntry = {
    name: string;
    title: string;
    description: string;
    examples: string[];
    attributes: ElementAttribute[];
    deprecated: boolean;
    recommended: boolean;
    optional: boolean;
    children: string[];
    parents: string[];
    path: string[];
    allPaths: string[][];
};

export type SearchOptions = {
    maxResults?: number;
    includeDeprecated?: boolean;
    regex?: boolean;
    title?: boolean;
    description?: boolean;
    attributes?: boolean;
    examples?: boolean;
};

export type SearchResult = ElementIndexEntry & { score: number };

export type ElementIndex = {
    byName: Map<string, ElementIndexEntry>;
    search: (query: string, opts?: SearchOptions) => SearchResult[];
};
