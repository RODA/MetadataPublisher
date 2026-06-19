# Codebook Command Stream

This document defines the JSON command protocol used to mutate the DDI Codebook through the R backend (DDIwR).

The protocol is intentionally low-level, mapping directly to DDIwR functions. Each UI action must emit **one command**. Commands are applied transactionally: on error, the R `codeBook` object is restored to its previous state.

## General Rules

- **No auto-creation** of missing ancestors: the UI must explicitly create the required path.
- **A command should only be sent when it carries meaningful content**:
  - Adding a new element must include at least `value`, `attrs` (with values), or `children` (with at least one non-empty leaf).
  - Adding attributes must include at least one attribute with a value.
  - Adding children must include at least one child element that carries content.
- **Deferred creation rule**:
  - New elements/children with empty value/attrs/children remain **local drafts** (no R command).
  - The **first meaningful content** (a value or a filled attribute) triggers a command that creates the full draft chain.
- Paths default to the **first** matching element when an index is omitted (even if multiple exist).
- To target a specific repeatable element, use an index: `var[3]`.
- Paths are **rooted** at the loaded `codeBook` (first segment is `codeBook`).

## Command Envelope

Each command is a JSON object with at least:

```
{
  "id": "uuid-or-seq",
  "op": "addChildren|removeChildren|replaceChild|moveChild|makePath|addAttributes|changeAttributes|removeAttributes|addContent|changeContent|removeContent",
  "xpath": "codeBook/..."
}
```

Additional fields depend on the command type.

## Path Grammar

- Segments separated by `/`
- Index for repeatable elements: `name[index]` (1-based)
- Example: `codeBook/dataDscr/var[12]/catgry[3]/labl`

## Element Payload Shape

When sending a child element (for `addChildren` / `replaceChild`), use:

```
{
  "name": "var",
  "value": "optional string",
  "attrs": {
    "ID": "V12",
    "xml:lang": "en"
  },
  "children": [
    {
      "name": "labl",
      "value": "Age"
    }
  ]
}
```

## Operations

### `makePath`
Creates the full path of elements if missing.

```
{
  "op": "makePath",
  "xpath": "codeBook/stdyDscr/citation/titlStmt"
}
```

### `addChildren`
Adds a child element to the parent at `path`.

```
{
  "op": "addChildren",
  "xpath": "codeBook/dataDscr",
  "with": {
    "name": "var",
    "attrs": { "ID": "V12" },
    "children": [
      {
        "name": "labl",
        "value": "Age"
      }
    ]
  }
}
```

#### Deferred creation examples

**Case A: Child label value arrives first**

1. User adds `var` (empty) → no R command  
2. User adds child `labl` (empty) → no R command  
3. User sets `labl = "Age"` → first meaningful content, send:

```
{
  "op": "addChildren",
  "xpath": "codeBook/dataDscr",
  "with": {
    "name": "var",
    "children": [
      {
        "name": "labl",
        "value": "Age"
      }
    ]
  }
}
```

**Case B: Attribute value arrives first**

1. User adds `var` with empty attribute `ID` → no R command  
2. User sets `ID = "somevalue"` → first meaningful content, send:

```
{
  "op": "addChildren",
  "xpath": "codeBook/dataDscr",
  "with": {
    "name": "var",
    "attrs": { "ID": "somevalue" }
  }
}
```

### `removeChildren`
Removes a child element by name or index.

```
{
  "op": "removeChildren",
  "xpath": "codeBook/dataDscr/var[12]"
}
```

### `replaceChild`
Replaces a child element at `path`. The `path` **must include an index**.

```
{
  "op": "replaceChild",
  "xpath": "codeBook/dataDscr/var[12]",
  "with": {
    "name": "var",
    "attrs": { "ID": "V12" },
    "children": [
      {
        "name": "labl",
        "value": "Age"
      }
    ]
  }
}
```

### `moveChild`
Reorders children of the same name within a parent.

```
{ "op": "moveChild", "xpath": "codeBook/dataDscr/var[3]", "to": 1 }
```

If `xpath` includes an index, it becomes the `from` position. If `from` is provided too, it must match.

### `addAttributes`
Adds new attributes to the element at `path`.

```
{ "op": "addAttributes", "xpath": "codeBook/stdyDscr/citation/titlStmt/titl", "attrs": { "xml:lang": "en" } }
```

### `changeAttributes`
Changes existing attributes on the element at `path`.

```
{ "op": "changeAttributes", "xpath": "codeBook/stdyDscr/citation/titlStmt/titl", "attrs": { "xml:lang": "ro" } }
```

### `removeAttributes`
Removes attributes from the element at `path`. Provide a list of names.

```
{ "op": "removeAttributes", "xpath": "codeBook/stdyDscr/citation/titlStmt/titl", "attrs": [ "xml:lang" ] }
```

### `addContent`
Adds text content if not present.

```
{ "op": "addContent", "xpath": "codeBook/stdyDscr/citation/titlStmt/titl", "value": "Study Title" }
```

### `changeContent`
Changes text content.

```
{ "op": "changeContent", "xpath": "codeBook/stdyDscr/citation/titlStmt/titl", "value": "New Title" }
```

### `removeContent`
Removes text content.

```
{ "op": "removeContent", "xpath": "codeBook/stdyDscr/citation/titlStmt/titl" }
```

## Error Handling

- The R backend applies each command transactionally.
- On failure, `codeBook` is rolled back to its previous state.
- The IPC response returns `{ ok: true }` or `{ ok: false, reason: "..." }`.

## Embedded Dataset Transport

Embedded datasets are not mutation commands. They cross the backend boundary as
compressed binary streams through `Backend.loadEmbeddedDataset()` and
`Backend.getEmbeddedDataset()`. Base64 encoding and decoding belongs only to the
DDI `<notes ID="rawdata">` XML boundary. The typed base64 commands remain for
compatibility with older backends and must not be the preferred transport when
`supportsBinaryPayloads` is available.
