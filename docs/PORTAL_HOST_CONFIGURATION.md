# Portal host configuration

The web portal is standalone by default and starts WebR in the browser. An institution
can embed the same build without patching MetadataPublisher by serving a
`host-config.json` response beside `index.html`.

The configuration schema identifier is `metadata-publisher-host-config`. A remote host
may provide a same-origin typed metadata service and an initial DDI document:

```json
{
  "schema": "metadata-publisher-host-config",
  "runtime": {
    "kind": "remote",
    "apiBaseUrl": "./api"
  },
  "initialDocument": {
    "sourceUrl": "./api/documents/example/source",
    "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "language": "en",
    "displayName": "Example study"
  },
  "ui": {
    "notice": "This is an unpublished metadata draft."
  }
}
```

Both service and document URLs must use the portal origin. The portal sends cookies to
the typed service, obtains a CSRF token from `GET {apiBaseUrl}/status`, and attaches it
to stateful service calls. It recalculates the initial document SHA-256 before opening
the file.

If `host-config.json` is missing, MetadataPublisher retains its standalone WebR
behavior. Hosting applications own authentication, authorization, source resolution,
draft notices, and publication policy.
