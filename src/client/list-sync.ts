/**
 * Orders list/snapshot settlement by accepted data, not merely by request start.
 * A newer in-flight request must not starve an older valid response; once a
 * newer response or SSE snapshot has been accepted, older failures are ignored.
 */
export class ListSyncGate {
  private requested = 0
  private accepted = 0

  begin(): number {
    return ++this.requested
  }

  accept(request: number): boolean {
    if (request < this.accepted) return false
    this.accepted = request
    return true
  }

  canReportFailure(request: number): boolean {
    return request >= this.accepted
  }
}

/** Bounded per-session UI state. Restoration is valid only for the same plan. */
export class SessionViewCache<T> {
  private readonly entries = new Map<string, { readonly planKey?: string; readonly value: T }>()

  save(sessionId: string, planKey: string | undefined, value: T): void {
    this.entries.delete(sessionId)
    this.entries.set(sessionId, { planKey, value })
    if (this.entries.size > 100) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
  }

  peek(sessionId: string): { readonly planKey?: string; readonly value: T } | undefined {
    return this.entries.get(sessionId)
  }

  clear(): void {
    this.entries.clear()
  }
}
