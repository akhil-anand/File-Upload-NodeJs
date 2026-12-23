import { z } from 'zod'
const positive = (max) => z.coerce.number().int().positive().max(max)
const schema = z.object({
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: positive(65535).default(3000),
  STORAGE_DIR: z.string().trim().min(1).default('storage'),
  MAX_FILE_BYTES: positive(2 ** 32).default(10 * 1024 * 1024),
  MAX_STORAGE_BYTES: positive(Number.MAX_SAFE_INTEGER).default(1024 ** 3),
  MAX_UPLOADS: positive(128).default(8),
  RATE_LIMIT: positive(10000).default(60),
  LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  CORS_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .refine((value) => new URL(value).origin === value)
    .optional(),
  API_TOKEN: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
})
export function readEnvironment(input = process.env) {
  const parsed = schema.safeParse(input)
  if (!parsed.success)
    throw Error(
      'Invalid or missing settings: ' + parsed.error.issues.map((i) => i.path.join('.')).join(', '),
    )
  return parsed.data
}
