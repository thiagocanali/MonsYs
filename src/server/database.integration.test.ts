import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { Pool } from 'pg'
import { inspectDatabaseReadiness } from './database-readiness.js'
import { RuleEngine, createRuleEvaluationScopeKey } from '../domain/rules.js'

const connectionString = process.env.TEST_DATABASE_URL
// Never infer a test target from production DATABASE_URL.
describe.skipIf(!connectionString)('PostgreSQL authenticated operational flow', () => {
  let pool: Pool
  let PostgresRuleEvaluationStateStore: typeof import('./rule-evaluation-state-store.js')['PostgresRuleEvaluationStateStore']
  let auth: typeof import('./auth.js')['auth']
  let organizations: typeof import('../../api/organizations.js')['handler']
  let agents: typeof import('../../api/agents.js')['handler']
  let operations: typeof import('../../api/operations.js')['handler']
  let close: () => Promise<void>
  const origin = 'http://localhost:3000'
  let cookie = ''
  let organizationId = ''
  let userId = ''
  let token = ''
  const request = (path: string, body?: unknown, credentials = cookie) => new Request(`${origin}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', origin, cookie: credentials },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

  beforeAll(async () => {
    const url = new URL(connectionString!)
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Integration tests require disposable local PostgreSQL')
    process.env.DATABASE_URL = connectionString
    process.env.RULE_EVALUATION_PERSISTENCE = 'postgres'
    process.env.BETTER_AUTH_URL = origin
    process.env.BETTER_AUTH_SECRET = 'disposable-integration-test-secret-32-characters'
    pool = new Pool({ connectionString })
    await pool.query("DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;")
    const existing = await pool.query("SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'")
    if (existing.rows[0].count === 0) {
      const directory = new URL('../../database/migrations/', import.meta.url)
      for (const file of (await readdir(directory)).filter(file => file.endsWith('.sql')).sort()) {
        await pool.query(await readFile(new URL(file, directory), 'utf8'))
      }
    } else if (existing.rows[0].count !== 17) {
      // Any partially initialized database must fail fast instead of masking migration drift.
      throw new Error('Incomplete test database schema: expected an empty database or all 17 tables')
    }
    const requiredTables = await pool.query("SELECT to_regclass('public.agents') AS agents, to_regclass('public.session') AS session, to_regclass('public.rule_evaluation_states') AS rule_states")
    if (!requiredTables.rows[0].agents || !requiredTables.rows[0].session || !requiredTables.rows[0].rule_states) {
      throw new Error('Test database is missing required MonsYs tables')
    }
    ;({ PostgresRuleEvaluationStateStore } = await import('./rule-evaluation-state-store.js'))
    const authModule = await import('./auth.js')
    auth = authModule.auth
    close = () => authModule.authPool.end()
    organizations = (await import('../../api/organizations.js')).handler
    agents = (await import('../../api/agents.js')).handler
    operations = (await import('../../api/operations.js')).handler
  })
  afterAll(async () => { await close?.(); await pool?.end() })

  it('rejects table owner credentials as a runtime readiness proof', async () => {
    // Disposable integration pool intentionally owns the schema to run migrations.
    // Owner table access is never evidence of a restricted application principal.
    expect(await inspectDatabaseReadiness(pool)).toMatchObject({
      ready: false, foundationReady: false, runtimeRoleSafe: false,
      checkedTables: 17, missingTables: [], ruleStateSchemaValid: true,
    })
  })

  it('finds grants and policy coverage for a restricted TCP login without claiming row access', async () => {
    const role = 'db_check_fixture_' + randomBytes(8).toString('hex')
    const password = randomBytes(24).toString('hex')
    const url = new URL(connectionString!)
    url.username = role
    url.password = password
    const runtimePool = new Pool({ connectionString: url.href, connectionTimeoutMillis: 5_000 })
    await pool.query(`CREATE ROLE ${role} LOGIN NOBYPASSRLS PASSWORD '${password}'`)
    try {
      await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON public.rule_evaluation_states TO ${role}`)
      const withoutPolicy = await inspectDatabaseReadiness(runtimePool)
      expect(withoutPolicy.tablesWithoutServerAccess).not.toContain('rule_evaluation_states')
      expect(withoutPolicy.tablesWithoutRuntimePolicyCoverage).toContain('rule_evaluation_states')
      await pool.query(`
        CREATE POLICY ${role} ON public.rule_evaluation_states FOR ALL TO ${role}
        USING (scope_key = 'db-check-fixture') WITH CHECK (scope_key = 'db-check-fixture')
      `)
      const { rows } = await runtimePool.query('SELECT current_user, session_user')
      expect(rows[0]).toEqual({ current_user: role, session_user: role })
      const result = await inspectDatabaseReadiness(runtimePool)
      expect(result.runtimeRoleSafe).toBe(true)
      expect(result.tablesWithoutServerAccess).not.toContain('rule_evaluation_states')
      expect(result.tablesWithoutRuntimePolicyCoverage).not.toContain('rule_evaluation_states')
      expect(result.runtimePolicyAccessVerified).toBe(false)
      expect(result.ready).toBe(false) // The fixture role covers only the state table.
    } finally {
      await runtimePool.end()
      await pool.query(`DROP POLICY IF EXISTS ${role} ON public.rule_evaluation_states`)
      await pool.query(`REVOKE ALL ON public.rule_evaluation_states FROM ${role}`)
      await pool.query(`DROP ROLE ${role}`)
    }
  })

  it('detects unsafe grants, disabled RLS and blocked roles in real PostgreSQL', async () => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('GRANT SELECT ON public.rule_evaluation_states TO PUBLIC')
      await client.query('ALTER TABLE public.session DISABLE ROW LEVEL SECURITY')
      const unsafe = await inspectDatabaseReadiness(client)
      expect(unsafe.ready).toBe(false)
      expect(unsafe.tablesWithBrowserGrants).toContain('rule_evaluation_states')
      expect(unsafe.tablesWithoutRls).toContain('session')
      await client.query('SET LOCAL ROLE anon')
      expect((await inspectDatabaseReadiness(client)).tablesWithoutServerAccess).toContain('incidents')
    } finally {
      await client.query('ROLLBACK')
      client.release()
    }
    expect((await inspectDatabaseReadiness(pool)).ready).toBe(false)
  })

  it('signs up, persists tenant-scoped telemetry, and enforces human and agent access', async () => {
    const unique = crypto.randomUUID()
    const signup = await auth.handler(request('auth/sign-up/email', { name: 'Integration', email: `${unique}@example.test`, password: 'integration-password-123' }))
    expect(signup.status).toBe(200)
    cookie = signup.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    userId = (await signup.json()).user.id
    const create = await organizations(request('organizations', { name: 'Integration', slug: unique }))
    expect(create.status).toBe(201)
    organizationId = (await create.json()).id
    const duplicate = await organizations(request('organizations', { name: 'Duplicate', slug: unique }))
    expect(duplicate.status).toBe(409)
    const invalid = await organizations(request('organizations', { name: 'Invalid', slug: 'INVALID SLUG' }))
    expect(invalid.status).toBe(400)
    const noSession = await organizations(request('organizations', { name: 'Unauthorized', slug: 'no-session' }, ''))
    expect(noSession.status).toBe(401)
    const memberships = await organizations(request('organizations'))
    expect(memberships.status).toBe(200)
    expect((await memberships.json()).some((item: { id: string; role: string }) => item.id === organizationId && item.role === 'ADMIN')).toBe(true)
    const provision = await agents(request('agents', { organizationId, deviceId: 'device' }))
    expect(provision.status).toBe(201)
    token = (await provision.json()).token
    const heartbeat = { type: 'heartbeat', organizationId, deviceId: 'device', hostname: 'host', agentVersion: '1.0', metrics: { cpu: 95, memory: 60, disk: 40 } }
    const authenticated = request('operations', heartbeat, '')
    authenticated.headers.set('x-agent-token', token)
    expect((await operations(authenticated)).status).toBe(200)
    const samples = await pool.query('SELECT metric FROM telemetry_samples WHERE organization_id = $1', [organizationId])
    expect(samples.rowCount).toBe(3)
    expect((await operations(request('operations', heartbeat, ''))).status).toBe(401)
    const otherOrg = await organizations(request('organizations', { name: 'Other', slug: `other-${unique}` }))
    const otherId = (await otherOrg.json()).id
    const forged = request('operations', { ...heartbeat, organizationId: otherId }, '')
    forged.headers.set('x-agent-token', token)
    expect((await operations(forged)).status).toBe(401)
    await expect(pool.query('INSERT INTO agent_credentials(id, agent_id, organization_id, token_hash) SELECT $1,id,$2,$3 FROM agents WHERE organization_id=$4', [crypto.randomUUID(), otherId, 'a'.repeat(64), organizationId])).rejects.toMatchObject({ code: '23503' })

    const rule = { id: 'cpu', name: 'CPU high', metric: 'cpu', operator: '>', threshold: 90, duration: 0, severity: 'WARNING' }
    const result = await operations(request('operations', { organizationId, deviceId: 'device', rule, sample: { metric: 'cpu', value: 95 } }))
    expect(result.status).toBe(201)
    const incidentId = (await result.json()).incident.id
    const detail = await operations(request(`operations?organizationId=${organizationId}&incidentId=${incidentId}`))
    expect(detail.status).toBe(200)
    expect((await detail.json()).timeline).toHaveLength(2)
    expect((await operations(request(`operations?organizationId=${otherId}&incidentId=${incidentId}`))).status).toBe(404)
    await pool.query("UPDATE organization_members SET role='VIEWER' WHERE organization_id=$1 AND user_id=$2", [organizationId, userId])
    expect((await agents(request('agents', { organizationId, deviceId: 'forbidden' }))).status).toBe(403)
    expect((await operations(request('operations', { type: 'telemetry', organizationId, deviceId: 'device', metric: 'cpu', value: 3 }))).status).toBe(403)
    expect((await operations(request(`operations?organizationId=${organizationId}`, undefined, ''))).status).toBe(401)
  })

  it('isolates organization memberships between independently authenticated users', async () => {
    const suffix = crypto.randomUUID()
    const first = await auth.handler(request('auth/sign-up/email', {
      name: 'Tenant A', email: `a-${suffix}@example.test`, password: 'integration-password-123',
    }, ''))
    expect(first.status).toBe(200)
    const firstCookie = first.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const firstOrg = await organizations(request('organizations', { name: 'Tenant A', slug: `a-${suffix}` }, firstCookie))
    expect(firstOrg.status).toBe(201)
    const firstId = (await firstOrg.json()).id

    const second = await auth.handler(request('auth/sign-up/email', {
      name: 'Tenant B', email: `b-${suffix}@example.test`, password: 'integration-password-123',
    }, ''))
    expect(second.status).toBe(200)
    const secondCookie = second.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const anonymousList = await organizations(request('organizations', undefined, ''))
    expect(anonymousList.status).toBe(401)
    const firstList = await organizations(request('organizations', undefined, firstCookie))
    expect(firstList.status).toBe(200)
    expect((await firstList.json()).some((item: { id: string }) => item.id === firstId)).toBe(true)
    const secondList = await organizations(request('organizations', undefined, secondCookie))
    expect(secondList.status).toBe(200)
    expect((await secondList.json()).some((item: { id: string }) => item.id === firstId)).toBe(false)
    expect((await agents(request('agents', { organizationId: firstId, deviceId: 'foreign-device' }, secondCookie))).status).toBe(403)
    expect((await operations(request(`operations?organizationId=${firstId}`, undefined, secondCookie))).status).toBe(403)
  })

  it('commits telemetry, rule state, event, incident and timeline exactly once on retry', async () => {
    // The preceding authorization test intentionally downgraded this member to VIEWER.
    // Restore the fixture's write role explicitly before exercising ingestion.
    await pool.query("UPDATE organization_members SET role='ADMIN' WHERE organization_id=$1 AND user_id=$2", [organizationId, userId])
    const suffix = crypto.randomUUID()
    const sampleId = `atomic-${suffix}`
    const rule = {
      id: `atomic-rule-${suffix}`, name: 'Atomic CPU alert', metric: 'cpu_usage',
      operator: '>' as const, threshold: 90, duration: 0, severity: 'WARNING' as const,
    }
    const body = {
      type: 'telemetry', id: sampleId, organizationId, deviceId: 'atomic-device',
      metric: 'cpu_usage', value: 99, rule,
    }
    const first = await operations(request('operations', body))
    expect(first.status).toBe(201)
    const firstPayload = await first.json()
    expect(firstPayload).toMatchObject({ duplicate: false, evaluation: { matched: true } })
    expect(firstPayload.event).toBeDefined()
    expect(firstPayload.incident).toBeDefined()
    expect(firstPayload.timeline).toHaveLength(2)

    const retry = await operations(request('operations', body))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ duplicate: true })

    const [samples, events, incidents, timeline] = await Promise.all([
      pool.query('SELECT count(*)::int AS count FROM telemetry_samples WHERE organization_id=$1 AND id=$2', [organizationId, sampleId]),
      pool.query('SELECT count(*)::int AS count FROM events WHERE organization_id=$1 AND rule_id=$2', [organizationId, rule.id]),
      pool.query('SELECT count(*)::int AS count FROM incidents WHERE organization_id=$1 AND id=$2', [organizationId, firstPayload.incident.id]),
      pool.query('SELECT count(*)::int AS count FROM timeline_entries WHERE incident_id=$1', [firstPayload.incident.id]),
    ])
    expect(samples.rows[0].count).toBe(1)
    expect(events.rows[0].count).toBe(1)
    expect(incidents.rows[0].count).toBe(1)
    expect(timeline.rows[0].count).toBe(2)
  })

  it('rolls back telemetry and rule state when incident persistence fails', async () => {
    const suffix = crypto.randomUUID()
    const sampleId = `atomic-rollback-${suffix}`
    const ruleId = `atomic-rollback-rule-${suffix}`
    const title = `Atomic rollback ${suffix}`
    await pool.query(`
      CREATE OR REPLACE FUNCTION public.reject_atomic_ingestion_test()
      RETURNS trigger LANGUAGE plpgsql AS $function$
      BEGIN
        IF NEW.title = '${title}' THEN RAISE EXCEPTION 'forced atomic ingestion failure'; END IF;
        RETURN NEW;
      END;
      $function$;
    `)
    await pool.query('CREATE TRIGGER reject_atomic_ingestion_test BEFORE INSERT ON public.events FOR EACH ROW EXECUTE FUNCTION public.reject_atomic_ingestion_test()')
    try {
      const response = await operations(request('operations', {
        type: 'telemetry', id: sampleId, organizationId, deviceId: 'atomic-rollback-device',
        metric: 'cpu_usage', value: 99,
        rule: { id: ruleId, name: title, metric: 'cpu_usage', operator: '>' as const, threshold: 90, duration: 0, severity: 'CRITICAL' as const },
      }))
      expect(response.status).toBe(500)
      const sample = await pool.query('SELECT 1 FROM telemetry_samples WHERE organization_id=$1 AND id=$2', [organizationId, sampleId])
      const state = await pool.query('SELECT 1 FROM rule_evaluation_states WHERE scope_key=$1', [JSON.stringify([organizationId, 'atomic-rollback-device', ruleId])])
      expect(sample.rowCount).toBe(0)
      expect(state.rowCount).toBe(0)
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS reject_atomic_ingestion_test ON public.events')
      await pool.query('DROP FUNCTION IF EXISTS public.reject_atomic_ingestion_test()')
    }
  })

  it('persists and serializes rule evaluation state across engine instances', async () => {
    const storeA = new PostgresRuleEvaluationStateStore(pool)
    const storeB = new PostgresRuleEvaluationStateStore(pool)
    const engineA = new RuleEngine(storeA)
    const engineB = new RuleEngine(storeB)
    const scope = createRuleEvaluationScopeKey(organizationId, 'durable-device', 'cpu-high')
    const rule = { id: 'cpu-high', name: 'CPU alta', metric: 'cpu_usage', operator: '>' as const, threshold: 90, duration: 60, severity: 'WARNING' as const }
    const start = new Date('2026-11-15T00:00:00.000Z')
    await engineA.evaluate(rule, { metric: 'cpu_usage', value: 95, timestamp: start }, start, scope)
    const thresholdTime = new Date(start.getTime() + 60_000)
    const concurrent = await Promise.all([
      engineA.evaluate(rule, { metric: 'cpu_usage', value: 95, timestamp: thresholdTime }, thresholdTime, scope),
      engineB.evaluate(rule, { metric: 'cpu_usage', value: 95, timestamp: thresholdTime }, thresholdTime, scope),
    ])
    expect(concurrent.filter(result => result.matched)).toHaveLength(1)
    const persisted = await pool.query('SELECT state FROM public.rule_evaluation_states WHERE scope_key = $1', [scope])
    expect(persisted.rows[0]?.state).toMatchObject({ triggered: true })
    const restartedEngine = new RuleEngine(new PostgresRuleEvaluationStateStore(pool))
    const afterRestartTime = new Date(start.getTime() + 90_000)
    const afterRestart = await restartedEngine.evaluate(rule, { metric: 'cpu_usage', value: 95, timestamp: afterRestartTime }, afterRestartTime, scope)
    expect(afterRestart.matched).toBe(false)
    expect(afterRestart.reason).toContain('already triggered')
    await storeB.clear(scope)
  })

  it('blocks browser database roles including sensitive auth records', async () => {
    const tables = await pool.query("SELECT relname, relrowsecurity FROM pg_class JOIN pg_namespace n ON n.oid=relnamespace WHERE n.nspname='public' AND relkind='r'")
    expect(tables.rows).toHaveLength(17)
    expect(tables.rows.every(table => table.relrowsecurity)).toBe(true)
    const publicGrants = await pool.query(`
      SELECT table_name, grantee, privilege_type
      FROM information_schema.role_table_grants
      WHERE table_schema = 'public'
        AND grantee IN ('PUBLIC', 'anon', 'authenticated')
    `)
    expect(publicGrants.rows).toEqual([])
    for (const role of ['anon', 'authenticated']) {
      const client = await pool.connect()
      try {
        await client.query(`SET ROLE ${role}`)
        await expect(client.query('SELECT * FROM public.session')).rejects.toMatchObject({ code: '42501' })
        await expect(client.query('SELECT * FROM public.incidents')).rejects.toMatchObject({ code: '42501' })
      } finally { await client.query('RESET ROLE'); client.release() }
    }
  })
})
