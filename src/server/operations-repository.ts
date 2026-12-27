import type { PoolClient } from 'pg'
import { databasePool as pool } from './database.js'
import { createEvent, evaluateRuleTransition, type Event, type Rule, type RuleEvaluation } from '../domain/rules.js'
import { OperationsWorkflow, type Action, type ActionResult, type Agent, type Incident, type Runbook, type TimelineEntry } from '../domain/operations.js'
import { PostgresRuleEvaluationStateStore } from './rule-evaluation-state-store.js'


function eventRow(event: Event) {
  return [event.id, event.organizationId, event.deviceId, event.ruleId, event.severity, event.status, event.title, event.message, event.createdAt, event.updatedAt, event.resolvedAt ?? null]
}

function incidentRow(incident: Incident) {
  return [incident.id, incident.organizationId, JSON.stringify(incident.eventIds), incident.deviceId, incident.severity, incident.status, incident.title, incident.createdAt, incident.updatedAt]
}

export interface TelemetrySampleRecord {
  id: string
  organizationId: string
  deviceId: string
  metric: string
  value: number
  recordedAt: Date
}

export async function saveTelemetrySample(sample: TelemetrySampleRecord) {
  const result = await pool.query(
    'INSERT INTO telemetry_samples (id, organization_id, device_id, metric, value, recorded_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (organization_id, id) DO NOTHING',
    [sample.id, sample.organizationId, sample.deviceId, sample.metric, sample.value, sample.recordedAt],
  )
  return result.rowCount === 1
}

export interface AtomicTelemetryIngestionResult {
  duplicate: boolean
  sample: TelemetrySampleRecord
  evaluation?: RuleEvaluation
  event?: Event
  incident?: Incident
  timeline?: TimelineEntry[]
}

/**
 * Persists telemetry, the rule-state transition and any resulting
 * event/incident/timeline in one transaction. Retrying the same sample ID
 * cannot advance the rule twice or create a second incident.
 */
export async function ingestTelemetryWithRule(
  sample: TelemetrySampleRecord,
  rule: Rule,
  scopeKey: string,
): Promise<AtomicTelemetryIngestionResult> {
  const store = new PostgresRuleEvaluationStateStore(pool)
  return store.transactWithEffect<AtomicTelemetryIngestionResult>(scopeKey, async (current, client) => {
    const inserted = await client.query(
      'INSERT INTO telemetry_samples (id, organization_id, device_id, metric, value, recorded_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (organization_id, id) DO NOTHING RETURNING id',
      [sample.id, sample.organizationId, sample.deviceId, sample.metric, sample.value, sample.recordedAt],
    )
    if (inserted.rowCount !== 1) {
      return { state: current, result: { duplicate: true, sample } }
    }

    const mutation = evaluateRuleTransition(
      rule,
      { metric: sample.metric, value: sample.value, timestamp: sample.recordedAt },
      current,
      sample.recordedAt,
    )

    let event: Event | undefined
    let incident: Incident | undefined
    let timeline: TimelineEntry[] | undefined
    if (mutation.result.matched) {
      event = createEvent(rule, sample.organizationId, sample.deviceId, {
        metric: sample.metric,
        value: sample.value,
        timestamp: sample.recordedAt,
      })
      const workflow = new OperationsWorkflow()
      incident = workflow.createIncident(event)
      timeline = workflow.timeline
      await insertEvent(client, event)
      await insertIncident(client, incident)
      for (const entry of timeline) await insertTimeline(client, entry)
    }

    return {
      state: mutation.state,
      result: {
        duplicate: false,
        sample,
        evaluation: mutation.result,
        ...(event ? { event } : {}),
        ...(incident ? { incident } : {}),
        ...(timeline ? { timeline } : {}),
      },
    }
  })
}

export async function listTelemetrySamples(organizationId: string, deviceId: string, metric?: string) {
  const result = await pool.query(
    'SELECT id, organization_id, device_id, metric, value, recorded_at, created_at FROM telemetry_samples WHERE organization_id = $1 AND device_id = $2 AND ($3::text IS NULL OR metric = $3) ORDER BY recorded_at DESC LIMIT 500',
    [organizationId, deviceId, metric ?? null],
  )
  return result.rows
}

export async function saveEventIncident(event: Event, incident: Incident, timeline: TimelineEntry[]) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await insertEvent(client, event)
    await insertIncident(client, incident)
    for (const entry of timeline) await insertTimeline(client, entry)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function saveIncident(incident: Incident) {
  await pool.query(
    'UPDATE incidents SET event_ids = $2::jsonb, severity = $3, status = $4, title = $5, updated_at = $6 WHERE id = $1 AND organization_id = $7',
    [incident.id, JSON.stringify(incident.eventIds), incident.severity, incident.status, incident.title, incident.updatedAt, incident.organizationId],
  )
}

export async function listIncidents(organizationId: string, limit = 100, offset = 0) {
  const result = await pool.query(
    'SELECT id, organization_id, event_ids, device_id, severity, status, title, created_at, updated_at FROM incidents WHERE organization_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3',
    [organizationId, limit, offset],
  )
  return result.rows
}

export async function getIncidentDetails(organizationId: string, incidentId: string) {
  const incidentResult = await pool.query(
    'SELECT id, organization_id, event_ids, device_id, severity, status, title, created_at, updated_at FROM incidents WHERE organization_id = $1 AND id = $2',
    [organizationId, incidentId],
  )
  const incident = incidentResult.rows[0]
  if (!incident) return null

  // Scope child records through the authorized incident to enforce tenant boundaries.
  const [actions, timeline, runbooks, results] = await Promise.all([
    pool.query(
      'SELECT a.id, a.incident_id, a.runbook_step_id, a.type, a.requested_by, a.requires_approval, a.approved, a.approved_by, a.status FROM actions a JOIN incidents i ON i.id = a.incident_id WHERE a.incident_id = $1 AND i.organization_id = $2 ORDER BY a.id',
      [incidentId, organizationId],
    ),
    pool.query(
      'SELECT t.id, t.incident_id, t.type, t.message, t.actor_id, t.created_at FROM timeline_entries t JOIN incidents i ON i.id = t.incident_id WHERE t.incident_id = $1 AND i.organization_id = $2 ORDER BY t.created_at ASC',
      [incidentId, organizationId],
    ),
    pool.query(
      'SELECT DISTINCT r.id, r.organization_id, r.name, r.steps FROM runbooks r JOIN actions a ON EXISTS (SELECT 1 FROM jsonb_array_elements(r.steps) AS step WHERE step->>\'id\' = a.runbook_step_id) JOIN incidents i ON i.id = a.incident_id WHERE a.incident_id = $1 AND i.organization_id = $2 AND r.organization_id = $2',
      [incidentId, organizationId],
    ),
    pool.query(
      'SELECT ar.id, ar.action_id, ar.agent_id, ar.success, ar.output, ar.finished_at FROM action_results ar JOIN actions a ON a.id = ar.action_id JOIN incidents i ON i.id = a.incident_id WHERE a.incident_id = $1 AND i.organization_id = $2 ORDER BY ar.finished_at ASC',
      [incidentId, organizationId],
    ),
  ])

  return { incident, actions: actions.rows, runbooks: runbooks.rows, results: results.rows, timeline: timeline.rows }
}

async function insertEvent(client: PoolClient, event: Event) {
  await client.query(
    'INSERT INTO events (id, organization_id, device_id, rule_id, severity, status, title, message, created_at, updated_at, resolved_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, updated_at = EXCLUDED.updated_at, resolved_at = EXCLUDED.resolved_at',
    eventRow(event),
  )
}

async function insertIncident(client: PoolClient, incident: Incident) {
  await client.query(
    'INSERT INTO incidents (id, organization_id, event_ids, device_id, severity, status, title, created_at, updated_at) VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, updated_at = EXCLUDED.updated_at',
    incidentRow(incident),
  )
}

type Queryable = Pick<PoolClient, 'query'>

async function insertTimeline(client: Queryable, entry: TimelineEntry) {
  await client.query(
    'INSERT INTO timeline_entries (id, incident_id, type, message, actor_id, created_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING',
    [entry.id, entry.incidentId, entry.type, entry.message, entry.actorId ?? null, entry.createdAt],
  )
}

export async function saveRunbook(runbook: Runbook) {
  await pool.query(
    'INSERT INTO runbooks (id, organization_id, name, steps) VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, steps = EXCLUDED.steps',
    [runbook.id, runbook.organizationId, runbook.name, JSON.stringify(runbook.steps)],
  )
}

export async function saveAction(action: Action) {
  await pool.query(
    'INSERT INTO actions (id, incident_id, runbook_step_id, type, requested_by, requires_approval, approved, approved_by, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO UPDATE SET runbook_step_id = EXCLUDED.runbook_step_id, requested_by = EXCLUDED.requested_by, requires_approval = EXCLUDED.requires_approval, approved = EXCLUDED.approved, approved_by = EXCLUDED.approved_by, status = EXCLUDED.status',
    [action.id, action.incidentId, action.runbookStepId ?? null, action.type, action.requestedBy, action.requiresApproval, action.approved, action.approvedBy ?? null, action.status],
  )
}

export async function saveAgent(agent: Agent, organizationId: string, hostname = 'unknown', lastSeenAt = new Date()) {
  await pool.query(
    'INSERT INTO agents (id, organization_id, device_id, version, connected, hostname, last_seen_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, connected = EXCLUDED.connected, hostname = EXCLUDED.hostname, last_seen_at = EXCLUDED.last_seen_at',
    [agent.id, organizationId, agent.deviceId, agent.version, agent.connected, hostname, lastSeenAt],
  )
}

export async function saveActionResult(result: ActionResult) {
  await pool.query(
    'INSERT INTO action_results (id, action_id, agent_id, success, output, finished_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING',
    [result.id, result.actionId, result.agentId, result.success, result.output, result.finishedAt],
  )
}

export interface AuditLogRecord {
  id: string
  organizationId: string
  actorId: string
  action: string
  resourceType: string
  resourceId: string
  metadata?: Record<string, unknown>
}

export async function saveAuditLog(entry: AuditLogRecord) {
  await pool.query(
    'INSERT INTO audit_logs (id, organization_id, actor_id, action, resource_type, resource_id, metadata) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT (id) DO NOTHING',
    [entry.id, entry.organizationId, entry.actorId, entry.action, entry.resourceType, entry.resourceId, JSON.stringify(entry.metadata ?? {})],
  )
}

export async function listAuditLogs(organizationId: string, resourceId?: string, limit = 100, offset = 0) {
  const result = await pool.query(
    'SELECT id, organization_id, actor_id, action, resource_type, resource_id, metadata, created_at FROM audit_logs WHERE organization_id = $1 AND ($2::text IS NULL OR resource_id = $2) ORDER BY created_at DESC LIMIT $3 OFFSET $4',
    [organizationId, resourceId ?? null, limit, offset],
  )
  return result.rows
}

export async function appendTimeline(entry: TimelineEntry) {
  await insertTimeline(pool, entry)
}

export async function closePool() {
  await pool.end()
}
