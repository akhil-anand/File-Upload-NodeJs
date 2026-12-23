import swaggerJsdoc from 'swagger-jsdoc'
import { fileURLToPath } from 'node:url'
export const spec = swaggerJsdoc({
  failOnErrors: true,
  apis: [fileURLToPath(import.meta.url).replaceAll('\\', '/')],
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'File Upload Service',
      version: '1.0.0',
      description:
        'Authorize with the raw API token. All authorized clients share the same storage.',
    },
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: {
        File: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
            size: { type: 'integer' },
            sha256: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
      },
      responses: {
        Metadata: {
          description: 'File metadata',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/File' } } },
        },
      },
    },
  },
})
/**
 * @openapi
 * /health:
 *   get:
 *     security: []
 *     summary: Check SQLite metadata access
 *     responses:
 *       200: {description: Ready}
 * /files:
 *   post:
 *     summary: Stream one nonempty file into storage
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [file]
 *             properties:
 *               file: {type: string, format: binary}
 *     responses:
 *       201: {$ref: '#/components/responses/Metadata'}
 *       400: {description: Invalid multipart upload}
 *       413: {description: File too large}
 *       415: {description: Expected multipart form}
 *       503: {description: Upload slots full}
 *       507: {description: Storage full}
 *   get:
 *     summary: List metadata newest first
 *     parameters:
 *       - {name: limit, in: query, schema: {type: integer, minimum: 1, maximum: 100, default: 20}}
 *       - {name: offset, in: query, schema: {type: integer, minimum: 0, default: 0}}
 *     responses:
 *       200:
 *         description: File list
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items: {$ref: '#/components/schemas/File'}
 * /files/{id}:
 *   parameters:
 *     - {name: id, in: path, required: true, schema: {type: string, format: uuid}}
 *   get:
 *     summary: Read metadata
 *     responses:
 *       200: {$ref: '#/components/responses/Metadata'}
 *       404: {description: Unknown ID}
 *   delete:
 *     summary: Delete the file and its metadata
 *     responses:
 *       204: {description: Deleted}
 *       404: {description: Unknown ID}
 * /files/{id}/download:
 *   get:
 *     summary: Stream the original bytes as an attachment
 *     parameters:
 *       - {name: id, in: path, required: true, schema: {type: string, format: uuid}}
 *     responses:
 *       200:
 *         description: Binary attachment
 *         content:
 *           application/octet-stream:
 *             schema: {type: string, format: binary}
 *       404: {description: Unknown ID}
 */
