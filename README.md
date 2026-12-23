# File Upload Service

Upload a file, check its SHA-256 digest and download the original bytes. Express 5 and Node.js 24 stream files between HTTP and a private directory. SQLite stores metadata. All clients with the bearer token share one library and can delete any file.

## Run locally

Use Node.js 24 or later and npm. Run these Bash commands from the repository root. The example generates a temporary token that lasts for this shell. Use a secret manager for a persistent deployment.

```bash
npm ci
export API_TOKEN=$(openssl rand -hex 32)
npm start
```

For development use `npm run dev` or `npm run dev | npx pino-pretty`. Stop the server with Ctrl+C. To use the same token across terminals, store it in an ignored local `.env` file and load it into your client shell. Do not put tokens in URLs or commit them.

Open [Swagger UI](http://127.0.0.1:3000/docs/) and enter the raw token in **Authorize**. The [OpenAPI document](http://127.0.0.1:3000/openapi.json) and [health endpoint](http://127.0.0.1:3000/health) are public.

## Verify a round trip

With the server running and the same API_TOKEN in your client shell, upload the project's package.json, retrieve its metadata and compare the download with the original. The final request deletes the test copy.

```bash
base=http://127.0.0.1:3000/files
auth="Authorization: Bearer $API_TOKEN"
saved=$(curl -fsS -H "$auth" -F 'file=@package.json' "$base")
echo "$saved"
id=$(printf '%s' "$saved" | node -p 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).id')
curl -fsS -H "$auth" "$base/$id"
curl -fsS -H "$auth" "$base/$id/download" | cmp package.json -
curl -fsS -X DELETE -H "$auth" "$base/$id"
```

| Endpoint                | Response                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------- |
| POST /files             | 201 with metadata and a Location header. Send one nonempty multipart file in the field named file. |
| GET /files              | 200 with newest files first. limit defaults to 20, maximum 100. offset defaults to 0.              |
| GET /files/:id          | 200 with id, name, size in bytes, SHA-256 hex digest and UTC creation time.                        |
| GET /files/:id/download | 200 with an application/octet-stream attachment and the original filename.                         |
| DELETE /files/:id       | 204 after deleting the bytes and metadata.                                                         |
| GET /health             | 200 if the metadata table is readable.                                                             |

The service accepts arbitrary binary data. It rejects paths, control characters and names longer than 200 characters. Two files can have the same display name. Only a generated UUID determines the storage path. Files are never served from a static directory.

Errors are JSON objects such as `{"error":"File not found"}`. Invalid multipart data, IDs and pagination return 400. Missing or incorrect tokens return 401. Unknown IDs return 404. Oversized requests return 413 and unsupported media types return 415. IP limits return 429, busy upload slots 503, and full storage 507. Unexpected failures return 500 without revealing server paths.

## Backend flow

Edit [BACKEND_FLOW.md](BACKEND_FLOW.md) and run `npm run docs:generate` to update the diagrams. CI checks that the generated section is current.

<!-- BACKEND_FLOW:START -->

### Streaming uploads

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

### Reading and deleting files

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

<!-- BACKEND_FLOW:END -->

## Configuration

Node loads an optional `.env` file. See [.env.example](.env.example).

| Variable          | Default    | Purpose                                                                                              |
| ----------------- | ---------- | ---------------------------------------------------------------------------------------------------- |
| API_TOKEN         | required   | 32–256 random letters, digits, hyphens or underscores. All file routes require this token.           |
| HOST              | 127.0.0.1  | Local bind address. Docker listens on all interfaces inside the container.                           |
| PORT              | 3000       | Local port or Compose host port                                                                      |
| STORAGE_DIR       | storage    | Dedicated private folder for UUID blobs and metadata.sqlite. Docker uses /data.                      |
| MAX_FILE_BYTES    | 10485760   | 10 MiB per file. Multipart overhead is limited by a total request ceiling of this value plus 64 KiB. |
| MAX_STORAGE_BYTES | 1073741824 | 1 GiB total completed file bytes                                                                     |
| MAX_UPLOADS       | 8          | Concurrent uploads per process                                                                       |
| RATE_LIMIT        | 60         | File requests per minute per IP                                                                      |
| CORS_ORIGIN       | unset      | One exact HTTP(S) origin without trailing slash. Cross-origin browser access disabled by default.    |
| LOG_LEVEL         | info       | silent, error, warn, info or debug                                                                   |

## Docker and deployment

Stop the local server before using the same port. In Bash, run

```bash
export API_TOKEN=$(openssl rand -hex 32)
docker compose up --build --wait
curl -fsS http://127.0.0.1:3000/health
docker compose down
```

Compose binds to loopback and persists files in a named volume. The image runs as the node user. Use one instance with a persistent disk. Restrict access to the storage directory and back up metadata and blobs together while writes are stopped. Allow disk headroom for concurrent uploads, interrupted writes and SQLite. A hard crash can leave unreferenced files. The logical quota covers completed file bytes only.

Use TLS and a secret manager before exposing this service. Configure trusted proxies and request limits at your gateway. The request timeout is 120 seconds. SIGINT and SIGTERM stop new requests and allow up to 30 seconds for active connections to finish. Treat uploads as untrusted. There is no malware scanner, per-user isolation or encryption at rest. Add those controls where required before accepting files from untrusted parties.

## Quality checks and deployment workflow

```bash
npm run lint
npm run format:check
npm test
npm run coverage
npm run audit:deps
```

Use `npm run lint:fix` and `npm run format` for automatic corrections, and `npm run test:watch` to rerun tests. Tests use temporary directories and random credentials. Node enforces 90% line, branch and function coverage for loaded application files under src. The standalone entry point runs separately during Docker verification.

Husky installs through npm prepare. Commits run lint-staged and pushes run coverage. CI disables hooks, installs from the lockfile and checks diagrams, lint, formatting, tests, coverage and high or critical advisories. It uploads coverage.info as LCOV and checks the container on pushes and pull requests targeting main. Only successful main pushes publish to GHCR with commit and latest tags. Dependabot checks npm and GitHub Actions weekly.

## Installing libraries in a new project

Use npm ci for this repository. These Bash commands show how to install the same packages with the provided scripts and configuration. The scoped glob override addresses advisories in the Swagger dependency tree and should be reviewed when upgrading swagger-jsdoc.

```bash
npm pkg set overrides.swagger-jsdoc.glob=^15.0.10
npm install express@5 busboy@1 cors helmet express-rate-limit zod swagger-ui-express swagger-jsdoc pino pino-http
npm install -D eslint@10 @eslint/js@10 globals prettier eslint-config-prettier husky@9 lint-staged supertest pino-pretty
npm run prepare
```

| Package                           | Purpose                                                                |
| --------------------------------- | ---------------------------------------------------------------------- |
| express                           | HTTP routing and middleware                                            |
| busboy                            | Streaming multipart parser with file and part limits                   |
| cors, helmet, express-rate-limit  | Browser origin policy, response headers and per-IP rate limits         |
| zod                               | Configuration, filename, UUID and pagination validation                |
| swagger-jsdoc, swagger-ui-express | Generate OpenAPI from annotations and serve interactive documentation  |
| pino, pino-http, pino-pretty      | Structured application logs, HTTP logs and readable development output |
| eslint, @eslint/js, globals       | JavaScript checks, recommended rules and Node global definitions       |
| prettier, eslint-config-prettier  | Formatting and disabling conflicting lint rules                        |
| husky, lint-staged                | Git hooks and checks for staged files                                  |
| supertest                         | HTTP integration tests                                                 |

Node supplies stream pipelines, hashing, UUIDs, constant-time token comparison, SQLite, test assertions, coverage, file watching and environment loading.
