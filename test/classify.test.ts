// Перенос test/unit/tasks-agent-state-bucket.test.ts из Better Paseo (MIT, © 2026 ABorakati) + правила Orca.
import { describe, it } from 'node:test'
import { expect } from './expect.ts'
import { classifyAgent, classifyOrcaChat, deriveAgentStateBucket } from '../src/shared/classify.ts'
// The cases of upstream `packages/protocol/src/agent-state-bucket.test.ts`.
describe("deriveAgentStateBucket (copied from @getpaseo/protocol)", () => {
  it("prioritizes pending permissions as needs_input", () => {
    expect(
      deriveAgentStateBucket({ status: "idle", pendingPermissionCount: 1, requiresAttention: false, attentionReason: null }),
    ).toBe("needs_input");
  });

  it("keeps legacy permission attention in needs_input", () => {
    expect(
      deriveAgentStateBucket({ status: "idle", pendingPermissionCount: 0, requiresAttention: true, attentionReason: "permission" }),
    ).toBe("needs_input");
  });

  it("prioritizes error attention before running status", () => {
    expect(
      deriveAgentStateBucket({ status: "running", pendingPermissionCount: 0, requiresAttention: true, attentionReason: "error" }),
    ).toBe("failed");
  });

  it("treats unread finished agents as attention", () => {
    expect(
      deriveAgentStateBucket({ status: "idle", pendingPermissionCount: 0, requiresAttention: true, attentionReason: "finished" }),
    ).toBe("attention");
  });

  it("does not count initializing agents as running for workspace buckets", () => {
    expect(
      deriveAgentStateBucket({ status: "initializing", pendingPermissionCount: 0, requiresAttention: false, attentionReason: null }),
    ).toBe("done");
  });
});

describe("classifyAgent", () => {
  it("maps each bucket to its lane and icon", () => {
    expect(classifyAgent({ status: "running", pendingPermissionCount: 2 })).toEqual({ lane: "needs_input", status: "needs_input" });
    expect(classifyAgent({ status: "error" })).toEqual({ lane: "review", status: "failed" });
    expect(classifyAgent({ status: "running" })).toEqual({ lane: "running", status: "running" });
    expect(classifyAgent({ status: "idle", requiresAttention: true, attentionReason: "finished" })).toEqual({
      lane: "review",
      status: "unread",
    });
    expect(classifyAgent({ status: "idle" })).toEqual({ lane: "done", status: "done" });
    expect(classifyAgent({ status: "closed" })).toEqual({ lane: "done", status: "done" });
  });

  it("puts initializing agents in the running lane, as the spec's rule 3 says", () => {
    expect(classifyAgent({ status: "initializing" })).toEqual({ lane: "running", status: "running" });
    expect(classifyAgent({ status: "initializing", lastUserMessageAt: null, hasActiveTurn: false })).toEqual({ lane: "running", status: "running" });
    expect(classifyAgent({ status: "initializing", lastUserMessageAt: "2026-11-07T13:16:01.827Z", hasActiveTurn: true })).toEqual({ lane: "running", status: "running" });
  });

  it("keeps history initialization settled while preserving attention, errors and permissions", () => {
    const restoring = { status: "initializing" as const, lastUserMessageAt: "2026-11-07T13:16:01.827Z", hasActiveTurn: false };
    expect(classifyAgent(restoring)).toEqual({ lane: "done", status: "done" });
    expect(classifyAgent({ ...restoring, requiresAttention: true, attentionReason: "finished" })).toEqual({ lane: "review", status: "unread" });
    expect(classifyAgent({ ...restoring, lastError: "Rate limit exceeded." })).toEqual({ lane: "review", status: "failed" });
    expect(classifyAgent({ ...restoring, attentionReason: "error" })).toEqual({ lane: "review", status: "failed" });
    expect(classifyAgent({ ...restoring, pendingPermissionCount: 1, lastError: "Rate limit exceeded." })).toEqual({ lane: "needs_input", status: "needs_input" });
  });

  it("keeps a previously settled task without a prompt in done until it has an active turn", () => {
    const loading = { status: "initializing" as const, previouslySettled: true, lastUserMessageAt: null };
    expect(classifyAgent(loading).lane).toBe("done");
    expect(classifyAgent({ ...loading, hasActiveTurn: true }).lane).toBe("running");
  });

  it("fails a settled agent that kept its last error", () => {
    expect(classifyAgent({ status: "idle", lastError: "Rate limit exceeded." })).toEqual({ lane: "review", status: "failed" });
    expect(classifyAgent({ status: "closed", lastError: "Individual quota reached." })).toEqual({ lane: "review", status: "failed" });
    expect(classifyAgent({ status: "idle", requiresAttention: true, attentionReason: "finished", lastError: "x" }).status).toBe("failed");
    expect(classifyAgent({ status: "running", lastError: "x" }).lane).toBe("running");
    expect(classifyAgent({ status: "idle", pendingPermissionCount: 1, lastError: "x" }).lane).toBe("needs_input");
    expect(classifyAgent({ status: "idle", lastError: null })).toEqual({ lane: "done", status: "done" });
  });

  it("still lets a permission or an error outrank initializing", () => {
    expect(classifyAgent({ status: "initializing", pendingPermissionCount: 1 }).lane).toBe("needs_input");
    expect(classifyAgent({ status: "initializing", attentionReason: "error" }).status).toBe("failed");
  });
});

describe('Orca: состояние чата → колонка', () => {
  const base = { live: true, state: 'done' as const, pendingApprovals: 0, unread: false, turnFailed: false, closed: false }
  it('blocked, waiting и запрос разрешения — ждут ответа', () => {
    expect(classifyOrcaChat({ ...base, state: 'blocked' })).toEqual({ lane: 'needs_input', status: 'needs_input' })
    expect(classifyOrcaChat({ ...base, state: 'waiting' })).toEqual({ lane: 'needs_input', status: 'needs_input' })
    expect(classifyOrcaChat({ ...base, state: 'working', pendingApprovals: 2 })).toEqual({ lane: 'needs_input', status: 'needs_input' })
  })
  it('working — в работе; непрочитанный — проверить; ошибка — проверить с ошибкой; иначе готово', () => {
    expect(classifyOrcaChat({ ...base, state: 'working' })).toEqual({ lane: 'running', status: 'running' })
    expect(classifyOrcaChat({ ...base, unread: true })).toEqual({ lane: 'review', status: 'unread' })
    expect(classifyOrcaChat({ ...base, turnFailed: true })).toEqual({ lane: 'review', status: 'failed' })
    expect(classifyOrcaChat({ ...base })).toEqual({ lane: 'done', status: 'done' })
    expect(classifyOrcaChat({ ...base, live: false, state: null, closed: true })).toEqual({ lane: 'done', status: 'done' })
  })
})
