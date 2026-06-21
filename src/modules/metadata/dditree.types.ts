/** JSON-safe node and bundle types for the generated DDI schema tree. */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [k: string]: JsonValue };
export type DDIBundle = {
    tree: JsonValue;
    elements: JsonValue;
    global_attributes?: JsonValue
};
