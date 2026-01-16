export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [k: string]: JsonValue };
export type DDIBundle = {
    tree: JsonValue;
    elements: JsonValue;
    global_attributes?: JsonValue
};
