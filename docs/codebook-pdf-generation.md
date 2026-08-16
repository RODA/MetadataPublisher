# Codebook PDF generation with Typst

## Current foundation

MetadataPublisher now owns a small native-host adapter that compiles Typst
source and in-memory supporting files into tagged PDF 1.7 bytes. The adapter
uses the prebuilt Node-API compiler, so users do not need a system Typst
installation. It also avoids temporary data files by mapping the codebook model
into Typst's virtual workspace.

The desktop application now projects the selected document language into a
versioned model, renders it with a fixed bundled template, and exposes the
complete workflow through `File > Export PDF Codebook...`.

## Proposed generation procedure

1. Flush the active renderer edit and complete pending variable-fragment work,
   using the same consistency gate as XML Save.
2. Project the loaded DDI state into a versioned, host-neutral
   `CodebookPdfModel`. The model should contain display-ready values rather than
   XML nodes or Typst markup.
3. Serialize that model to `codebook.json`. Keep template code and user data
   separate so quotes, backslashes, and non-Latin text never need hand-built
   Typst escaping.
4. Compile a product-owned `codebook.typ` template with `codebook.json` mapped
   into the virtual Typst workspace. Load bundled fonts explicitly for stable
   output across macOS, Windows, and Linux.
5. Validate the resulting PDF signature and write it through the existing
   host-neutral file-storage abstraction. Native writes should use the existing
   atomic destination-replacement pattern.
6. Add `File > Export PDF Codebook...`, progress reporting, cancellation before
   compilation starts, and concise compiler diagnostics.
7. Verify the real packaged application on every release platform. Unit tests
   should cover model projection and template fixtures; an Electron smoke should
   cover the native compiler binding; the packaged smoke should cover ASAR
   unpacking and one end-to-end PDF export.

The first model version should be deliberately small:

- document title, producers, version, publication date, and abstract;
- study title, identifiers, geography, time period, universe, and methodology;
- data-file name, case count, variable count, and record dimensions;
- variables in source order with name, label, type, measurement level, format,
  missing-value rules, categories, and notes;
- optional summary statistics and frequencies, controlled by export options.

## Initial product decisions

- The first release excludes frequencies and statistics by default so large
  categorical codebooks do not grow by hundreds of pages.
- PDF text and generated headings use the selected DDI document language.
- Version 1 uses a restrained MetadataPublisher cover, selected-language
  section headings, repeated table context, generation date, and page numbers.
- The initial output is tagged PDF 1.7. PDF/A-2u remains deferred until its
  metadata, font, and validation requirements are covered by tests.
- Version 1 uses a fixed bundled template. Template overrides remain a separate
  future feature.

## Backlog

- **Done:** pin the Typst compiler dependency; add a narrow compiler adapter;
  preserve useful diagnostics; support virtual data files and explicit fonts;
  verify real PDF generation in Node, Electron, and the directory-packaged
  macOS arm64 application.
- **Done:** define and test the selected-language `CodebookPdfModel` projection.
- **Done:** create the bundled codebook template and representative fixtures.
- **Done:** add the export service, atomic destination write, menu command,
  progress cover, diagnostics, and localization.
- **Done:** make the Electron smoke cover the complete codebook model, bundled
  template, compiler binding, and destination-write path.
- **Deferred:** browser-portal PDF generation. It should implement the same
  compiler interface with Typst WASM after the native document contract is
  stable, rather than pulling a native Node binding into the browser bundle.
- **Deferred:** custom user templates and PDF preview.
