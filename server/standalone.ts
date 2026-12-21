import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import auth from '../api/auth.js'
import agents from '../api/agents.js'
import organizations from '../api/organizations.js'
import operations from '../api/operations.js'
import health from '../api/health.js'
import { databasePool } from '../src/server/database.js'

type ApiHandler = { fetch(request: Request): Promise<Response> }

const apiHandlers: Record<string, ApiHandler> = {
  auth,
  agents,
  organizations,
  operations,
  health,
}

const contentTypes: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function apiHandlerFor(pathname: string): ApiHandler | undefined {
  if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) return apiHandlers.auth
  const match = /^\/api\/(agents|organizations|operations|health)$/.exec(pathname)
  return match ? apiHandlers[match[1]] : undefined
}

function requestHeaders(incoming: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [name, rawValue] of Object.entries(incoming.headers)) {
    if (!rawValue || name === 'connection' || name === 'transfer-encoding' || name === 'content-length') continue
    headers.set(name, Array.isArray(rawValue) ? rawValue.join(', ') : rawValue)
  }
  return headers
}

async function toWebRequest(incoming: IncomingMessage): Promise<Request> {
  const method = incoming.method ?? 'GET'
  const url = new URL(incoming.url ?? '/', 'http://localhost')
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers: requestHeaders(incoming),
  }
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = Readable.toWeb(incoming) as ReadableStream<Uint8Array>
    init.duplex = 'half'
  }
  return new Request(url, init)
}

async function writeWebResponse(response: Response, outgoing: ServerResponse, headOnly = false) {
  outgoing.statusCode = response.status
  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie') outgoing.setHeader(key, value)
  })
  const cookies = response.headers.getSetCookie()
  if (cookies.length) outgoing.setHeader('set-cookie', cookies)
  outgoing.end(headOnly ? undefined : Buffer.from(await response.arrayBuffer()))
}

function sendJson(outgoing: ServerResponse, status: number, body: unknown) {
  outgoing.statusCode = status
  outgoing.setHeader('content-type', 'application/json; charset=utf-8')
  outgoing.setHeader('cache-control', 'no-store')
  outgoing.end(JSON.stringify(body))
}

async function serveStatic(
  pathname: string,
  staticDirectory: string,
  outgoing: ServerResponse,
  headOnly: boolean,
) {
  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(pathname)
  } catch {
    sendJson(outgoing, 400, { error: 'Invalid URL path' })
    return
  }

  const candidate = resolve(staticDirectory, `.${decodedPath}`)
  if (candidate !== staticDirectory && !candidate.startsWith(`${staticDirectory}${sep}`)) {
    sendJson(outgoing, 400, { error: 'Invalid URL path' })
    return
  }

  let filePath = candidate
  let content: Buffer | undefined
  try {
    content = await readFile(filePath)
  } catch {
    // Client-side routes fall back to the Vite-generated application shell.
  }

  if (!content) {
    filePath = resolve(staticDirectory, 'index.html')
    try {
      content = await readFile(filePath)
    } catch {
      sendJson(outgoing, 503, { error: 'Frontend build is unavailable' })
      return
    }
  }

  outgoing.statusCode = 200
  outgoing.setHeader('content-type', contentTypes[extname(filePath)] ?? 'application/octet-stream')
  outgoing.setHeader('x-content-type-options', 'nosniff')
  if (filePath.endsWith('index.html')) outgoing.setHeader('cache-control', 'no-store')
  else outgoing.setHeader('cache-control', 'public, max-age=31536000, immutable')
  outgoing.end(headOnly ? undefined : content)
}

export function createStandaloneServer(
  staticDirectory = resolve(process.cwd(), 'dist'),
): Server {
  return createServer(async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url ?? '/', 'http://localhost')
      const pathname = url.pathname
      const headOnly = incoming.method === 'HEAD'

      if (pathname.startsWith('/api/')) {
        const handler = apiHandlerFor(pathname)
        if (!handler) {
          sendJson(outgoing, 404, { error: 'API route not found' })
          return
        }
        const request = await toWebRequest(incoming)
        const response = await handler.fetch(request)
        await writeWebResponse(response, outgoing, headOnly)
        return
      }

      if (incoming.method !== 'GET' && !headOnly) {
        sendJson(outgoing, 405, { error: 'Method not allowed' })
        return
      }
      await serveStatic(pathname, staticDirectory, outgoing, headOnly)
    } catch {
      // Do not leak SQL errors, connection strings, secrets or stack traces.
      if (!outgoing.headersSent) sendJson(outgoing, 500, { error: 'Internal server error' })
      else outgoing.destroy()
    }
  })
}

function start() {
  const port = Number.parseInt(process.env.PORT ?? '3000', 10)
  const host = process.env.HOST ?? '0.0.0.0'
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port')

  const server = createStandaloneServer()
  server.listen(port, host, () => {
    console.log(`MonsYs standalone server listening on ${host}:${port}`)
  })

  let shuttingDown = false
  const shutdown = (signal: string) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`MonsYs standalone server received ${signal}; shutting down`)
    server.close(() => {
      void databasePool.end().finally(() => process.exit(0))
    })
    server.closeIdleConnections()
    setTimeout(() => process.exit(1), 10_000).unref()
  }
  process.once('SIGTERM', () => shutdown('SIGTERM'))
  process.once('SIGINT', () => shutdown('SIGINT'))
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  start()
}
