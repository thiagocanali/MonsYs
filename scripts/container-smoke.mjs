import assert from 'node:assert/strict'

const baseUrl = process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:3000'
const timeout = AbortSignal.timeout(8_000)

const frontend = await fetch(baseUrl, { signal: timeout })
assert.equal(frontend.status, 200, 'frontend shell should return HTTP 200')
assert.match(frontend.headers.get('content-type') ?? '', /text\/html/)
assert.match(await frontend.text(), /<html|<!doctype html/i)

const healthResponse = await fetch(new URL('/api/health', baseUrl), { signal: timeout })
assert.equal(healthResponse.status, 200, 'database-backed health endpoint should be ready')
const health = await healthResponse.json()
assert.equal(health.status, 'ok')
assert.equal(health.database, 'ok')

const authResponse = await fetch(new URL('/api/auth/get-session', baseUrl), { signal: timeout })
assert.equal(authResponse.status, 200, 'Better Auth session endpoint should be reachable')

const missingRoute = await fetch(new URL('/api/does-not-exist', baseUrl), { signal: timeout })
assert.equal(missingRoute.status, 404, 'unknown API routes must not fall through to the SPA')
assert.deepEqual(await missingRoute.json(), { error: 'API route not found' })

console.log('Container smoke tests passed: frontend, database health, Better Auth routing and API 404 isolation')
