import { describe, expect, it, vi } from 'vitest'
import { ContractCopilotClient } from '../src/client/api.ts'
import { ListSyncGate, SessionViewCache } from '../src/client/list-sync.ts'
import { documentVersionIsVerifiable } from '../src/client/decision-model.ts'
import { isSavedFollowupDraft } from '../src/client/ReviewFindingContext.tsx'

describe('list and snapshot settlement', () => {
  it('accepts a valid earlier response even when a newer request is already in flight', () => {
    const gate = new ListSyncGate()
    const earlier = gate.begin()
    const later = gate.begin()
    expect(gate.canReportFailure(earlier)).toBe(true)
    expect(gate.accept(earlier)).toBe(true)
    expect(gate.accept(later)).toBe(true)
  })

  it('ignores an older failure and success after a newer snapshot has been accepted', () => {
    const gate = new ListSyncGate()
    const oldPoll = gate.begin()
    const snapshot = gate.begin()
    expect(gate.accept(snapshot)).toBe(true)
    expect(gate.canReportFailure(oldPoll)).toBe(false)
    expect(gate.accept(oldPoll)).toBe(false)
  })
})

describe('new Host write guard', () => {
  it('holds RPC and file-import writes before transport while read-only queries still work', async () => {
    const call = vi.fn(async (_channel: string, _method: string, _payload: unknown) => ({ ok: true, value: { sessions: [] } }))
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    try {
      const client = new ContractCopilotClient({ rpc: { call } } as never)
      client.setWriteGuard(() => true)
      await expect(client.remove('same-id', 'v1')).rejects.toMatchObject({ code: 'host-change-pending' })
      await expect(client.startFile(new File(['synthetic'], 'synthetic.docx'))).rejects.toMatchObject({ code: 'host-change-pending' })
      expect(call).not.toHaveBeenCalled()
      expect(fetcher).not.toHaveBeenCalled()
      await expect(client.state()).resolves.toEqual({ sessions: [] })
      expect(call).toHaveBeenCalledTimes(1)
      client.setWriteGuard(() => false)
      client.setExpectedHostId('host-a')
      await client.remove('same-id', 'v1')
      expect(call).toHaveBeenCalledTimes(2)
      expect(call.mock.calls[1]?.[2]).toMatchObject({ sessionId: 'same-id', expectedHostId: 'host-a' })
      await client.detail('same-id')
      expect(call.mock.calls[2]?.[2]).toMatchObject({ sessionId: 'same-id', expectedHostId: 'host-a' })
      expect(new URL(client.downloadUrl('same-id', 'source')).searchParams.get('expectedHostId')).toBe('host-a')
      await client.state()
      expect(call.mock.calls[3]?.[2]).toEqual({})
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('per-session view restoration', () => {
  it('binds saved UI state to a plan and clears it when the Host changes', () => {
    const cache = new SessionViewCache<{ findingId: string }>()
    cache.save('session-a', 'plan-1', { findingId: 'R001' })
    expect(cache.peek('session-a')).toEqual({ planKey: 'plan-1', value: { findingId: 'R001' } })
    cache.save('session-a', 'plan-2', { findingId: 'R002' })
    expect(cache.peek('session-a')).toEqual({ planKey: 'plan-2', value: { findingId: 'R002' } })
    cache.clear()
    expect(cache.peek('session-a')).toBeUndefined()
  })
})

describe('document version for view restoration', () => {
  it('rejects an old source path without a digest and accepts verified source or delivery versions', () => {
    expect(documentVersionIsVerifiable(undefined, 'source')).toBe(false)
    expect(documentVersionIsVerifiable({ contractPath: '/tmp/same.docx' } as never, 'source')).toBe(false)
    expect(documentVersionIsVerifiable({ preflight: { sourceHash: 'sha-source' } } as never, 'source')).toBe(true)
    expect(documentVersionIsVerifiable({ outputs: { hashes: { reviewed: 'sha-reviewed' } } } as never, 'reviewed')).toBe(true)
  })
})

it('can retire a remounted follow-up draft only when the next saved version confirms the same content', () => {
  const draft = { revision: 0, question: ' 谁负责验收？ ', source: ' 业务纪要 ', answer: '甲方书面确认。', confirmed: true }
  const saved = { revision: 1, sourcePlanHash: 'synthetic-plan', generation: 1, findingId: 'R002', question: '谁负责验收？',
    answer: { source: '业务纪要', text: '甲方书面确认。', confirmedAt: '2026-12-12T00:00:00.000Z' } }
  expect(isSavedFollowupDraft(draft, saved)).toBe(true)
  expect(isSavedFollowupDraft(draft, undefined)).toBe(false)
  expect(isSavedFollowupDraft({ ...draft, answer: '尚待确认' }, saved)).toBe(false)
  expect(isSavedFollowupDraft(draft, { ...saved, revision: 2 })).toBe(false)
  expect(isSavedFollowupDraft({ ...draft, confirmed: false }, saved)).toBe(false)
})
