import { beforeEach, describe, expect, it, vi } from 'vitest'

const { requireOrganizationAccess, authenticateAgent, saveHeartbeat, saveTelemetrySample, ingestTelemetryWithRule } = vi.hoisted(() => ({ requireOrganizationAccess: vi.fn(), authenticateAgent: vi.fn(), saveHeartbeat: vi.fn().mockResolvedValue([]), saveTelemetrySample: vi.fn().mockResolvedValue(true), ingestTelemetryWithRule: vi.fn() }))

vi.mock('../src/server/agent-auth.js', () => ({ authenticateAgent }))
vi.mock('../src/server/heartbeat-repository.js', () => ({ saveHeartbeat }))

vi.mock('../src/server/tenant-auth.js', () => ({
  requireOrganizationAccess,
}))

vi.mock('../src/server/operations-repository.js', () => ({
  getIncidentDetails: vi.fn(),
  listAuditLogs: vi.fn(),
  listIncidents: vi.fn().mockResolvedValue([]),
  listTelemetrySamples: vi.fn(),
  saveEventIncident: vi.fn(),
  saveTelemetrySample,
  ingestTelemetryWithRule,
}))

import { handler } from './operations.js'

describe('operations API authorization boundary', () => {
  beforeEach(() => {
    requireOrganizationAccess.mockReset()
    authenticateAgent.mockReset()
    saveHeartbeat.mockReset().mockResolvedValue([])
    saveTelemetrySample.mockReset().mockResolvedValue(true)
    ingestTelemetryWithRule.mockReset()
    delete process.env.RULE_EVALUATION_PERSISTENCE
  })

  it('returns 401 before reading operation data without a session', async () => {
    requireOrganizationAccess.mockResolvedValue({
      response: Response.json({ error: 'Unauthorized' }, { status: 401 }),
    })

    const response = await handler(new Request('http://localhost/api/operations?organizationId=org-a'))

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns 403 for an authenticated user without organization membership', async () => {
    requireOrganizationAccess.mockResolvedValue({
      response: Response.json({ error: 'Forbidden' }, { status: 403 }),
    })

    const response = await handler(new Request('http://localhost/api/operations?organizationId=org-a'))

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'Forbidden' })
  })

  it('rejects a heartbeat without a valid agent credential', async () => {
    authenticateAgent.mockResolvedValue(null)

    const response = await handler(new Request('http://localhost/api/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'heartbeat', organizationId: 'org-a', deviceId: 'device-a', hostname: 'host-a', agentVersion: '1.0.0', metrics: { cpu: 1, memory: 2, disk: 3 } }),
    }))

    expect(response.status).toBe(401)
  })


  it('rejects a heartbeat when payload identity differs from the credential identity', async () => {
    authenticateAgent.mockResolvedValue({ agentId: 'agent-uuid', organizationId: 'org-a', deviceId: 'device-a' })

    const response = await handler(new Request('http://localhost/api/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agent-token': 'monsys_test' },
      body: JSON.stringify({ type: 'heartbeat', organizationId: 'org-a', deviceId: 'device-b', hostname: 'host-a', agentVersion: '1.0.0', metrics: { cpu: 1, memory: 2, disk: 3 } }),
    }))

    expect(response.status).toBe(401)
  })

  it('persists heartbeat using the database agent ID resolved from its credential', async () => {
    authenticateAgent.mockResolvedValue({ agentId: 'agent-uuid', organizationId: 'org-a', deviceId: 'device-a' })

    const response = await handler(new Request('http://localhost/api/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agent-token': 'monsys_test' },
      body: JSON.stringify({ type: 'heartbeat', organizationId: 'org-a', deviceId: 'device-a', hostname: 'host-a', agentVersion: '1.0.0', metrics: { cpu: 1, memory: 2, disk: 3 } }),
    }))

    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.agent.id).toBe('agent-uuid')
    expect(saveHeartbeat).toHaveBeenCalledWith(
      { id: 'agent-uuid', deviceId: 'device-a', version: '1.0.0', connected: true },
      'host-a',
      expect.objectContaining({ organizationId: 'org-a', metrics: { cpu: 1, memory: 2, disk: 3 } }),
    )
  })

  it('uses the atomic PostgreSQL ingestion path when rule persistence is enabled', async () => {
    process.env.RULE_EVALUATION_PERSISTENCE = 'postgres'
    requireOrganizationAccess.mockResolvedValue({ session: { user: { id: 'user-a' } }, role: 'OPERATOR' })
    ingestTelemetryWithRule.mockResolvedValueOnce({
      duplicate: false,
      sample: { id: 'sample-1', organizationId: 'org-a', deviceId: 'device-a', metric: 'cpu_usage', value: 95, recordedAt: new Date('2026-01-01T00:00:00Z') },
      evaluation: { matched: true, reason: 'triggered' },
      event: { id: 'event-1' },
      incident: { id: 'incident-1' },
      timeline: [],
    })

    const response = await handler(new Request('http://localhost/api/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({
        type: 'telemetry', id: 'sample-1', organizationId: 'org-a', deviceId: 'device-a',
        metric: 'cpu_usage', value: 95,
        rule: { id: 'cpu', name: 'CPU alta', metric: 'cpu_usage', operator: '>', threshold: 90, duration: 0, severity: 'WARNING' },
      }),
    }))

    expect(response.status).toBe(201)
    expect(ingestTelemetryWithRule).toHaveBeenCalledOnce()
    expect(saveTelemetrySample).not.toHaveBeenCalled()
  })

  it('rejects a malformed rule before persisting its telemetry sample', async () => {
    requireOrganizationAccess.mockResolvedValue({ session: { user: { id: 'user-a' } }, role: 'OPERATOR' })

    const response = await handler(new Request('http://localhost/api/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'telemetry',
        organizationId: 'org-a',
        deviceId: 'device-a',
        metric: 'cpu_usage',
        value: 95,
        rule: { id: '', name: 'CPU alta', metric: 'cpu_usage', operator: '>', threshold: 90, duration: 60, severity: 'WARNING' },
      }),
    }))

    expect(response.status).toBe(422)
    expect(saveTelemetrySample).not.toHaveBeenCalled()
  })

  it('accepts a member and preserves the organization scope on reads', async () => {
    requireOrganizationAccess.mockResolvedValue({ session: { user: { id: 'user-a' } }, role: 'VIEWER' })

    const response = await handler(new Request('http://localhost/api/operations?organizationId=org-a'))

    expect(response.status).toBe(200)
    expect(requireOrganizationAccess).toHaveBeenCalledWith(expect.any(Request), 'org-a')
  })
})


describe('operation error handling', () => {
  it('does not expose database errors to clients', async () => {
    requireOrganizationAccess.mockResolvedValue({ session: { user: { id: 'user-a' } }, role: 'OPERATOR' })
    saveTelemetrySample.mockRejectedValueOnce(new Error('password=private internal SQL error'))
    const response = await handler(new Request('http://localhost/api/operations', {
      method: 'POST', body: JSON.stringify({ type: 'telemetry', organizationId: 'org-a', deviceId: 'device-a', metric: 'cpu', value: 95 }),
    }))
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'Unable to create operation' })
  })
  it('does not persist heartbeats with missing standard metrics', async () => {
    saveHeartbeat.mockClear()
    authenticateAgent.mockResolvedValue({ agentId: 'agent', organizationId: 'org-a', deviceId: 'device-a' })
    const response = await handler(new Request('http://localhost/api/operations', {
      method: 'POST', body: JSON.stringify({ type: 'heartbeat', organizationId: 'org-a', deviceId: 'device-a', hostname: 'host', agentVersion: '1.0', metrics: {} }),
    }))
    expect(response.status).toBe(422)
    expect(saveHeartbeat).not.toHaveBeenCalled()
  })
})
