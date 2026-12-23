# File Upload Service internals

The [server](src/server.js) validates settings and starts Express. The [app](src/app.js) opens SQLite and registers middleware, public diagnostics and the protected file router.

## Streaming uploads

```mermaid
flowchart TD
  A[POST /files] --> B{Rate and token checks}
  B -->|Reject| C[429 or 401]
  B -->|Accept| D{Upload slot available?}
  D -->|No| E[503 Busy]
  D -->|Yes| F[Generate UUID and parse multipart stream]
  F --> G[Check field and filename]
  G --> H[Count bytes and update SHA-256]
  H --> I[(Write UUID blob with backpressure)]
  I --> J{Stream complete and valid?}
  J -->|No| K[Remove partial file]
  J -->|Yes| L{SQLite quota check and insert}
  L -->|Quota exceeded or insert failed| K
  L -->|Saved| M[201 Metadata and Location]
  K --> N[Return safe error if client is connected]
```

The [upload utility](src/common/utils/upload.js) limits the multipart envelope and the file separately. It waits for both the parser and disk pipeline. The [service](src/modules/files/file.service.js) releases the concurrency slot on success and failure. The [repository](src/modules/files/file.repository.js) inserts metadata only after the stream has finished. Clients cannot retrieve in-progress files through the API.

## Reading and deleting files

```mermaid
sequenceDiagram
  participant C as Authorized client
  participant A as File API
  participant M as SQLite
  participant D as Private storage
  C->>A: GET /files/{id}/download
  A->>M: Find metadata by validated UUID
  alt Unknown ID
    M-->>A: No row
    A-->>C: 404
  else Known ID
    M-->>A: Name, size and checksum
    A->>D: Open UUID blob
    D-->>A: Read stream
    A-->>C: Binary attachment
  end
  C->>A: DELETE /files/{id}
  A->>M: Verify ID exists
  A->>D: Unlink blob
  A->>M: Delete metadata row
  A-->>C: 204
```

The original name is metadata only. A UUID maps to a file in a private directory, never a client-supplied path. SQLite and the filesystem have separate durability boundaries. After an unclean stop, reconcile unreferenced blobs and missing files before resuming writes.
