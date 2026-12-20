/**
 * COMMERCIAL-GOVERNANCE-FAST-01 / D2 — regras PURAS da recuperação excepcional de acesso (sem banco; roda no `pnpm test`).
 * A prova transacional (trava, CAS, concorrência) está no smoke MySQL `commercial-governance-fast-01-d2-mysql-smoke`.
 */
import { describe, it, expect } from "vitest";
import {
  ACCESS_RECOVERY_CODES, ACCESS_RECOVERY_OUTCOME, ACCESS_RECOVERY_CONFIRMATION_TTL_MS, EV, accessRecoverySubjectId, assessRecoveryFacts,
  recoveryStateOf, validateRecoveryInput, type RecoveryFacts,
} from "../../domain/tenantAccessRecovery";
import { DECISION_OUTCOMES, DECISION_SUBJECT_TYPES, validateDecisionRequest } from "../../domain/institutionalDecision";

const facts = (o: Partial<RecoveryFacts> = {}): RecoveryFacts => ({
  org: { exists: true, ativo: true }, memberCount: 2, activeAdminCount: 0, targetIsActiveMember: false, targetIsPlatformStaff: false,
  targetUserId: null, involvedOwnerIds: [1, 2], ...o,
});
const NOW = new Date("2026-12-20T12:00:00Z");

describe("D2 — elegibilidade (pura, fail-closed)", () => {
  it("elegível: órgão ativo com vínculos, sem administrador ativo e alvo comum", () => {
    expect(assessRecoveryFacts(facts())).toBeNull();
  });
  it.each([
    [{ org: { exists: false, ativo: false } }, ACCESS_RECOVERY_CODES.orgNotFound],
    [{ org: { exists: true, ativo: false } }, ACCESS_RECOVERY_CODES.orgInactive],
    [{ memberCount: 0 }, ACCESS_RECOVERY_CODES.orgWithoutMembers],
    [{ activeAdminCount: 1 }, ACCESS_RECOVERY_CODES.activeAdminExists],
    [{ targetIsActiveMember: true }, ACCESS_RECOVERY_CODES.targetIneligible],
    [{ targetIsPlatformStaff: true }, ACCESS_RECOVERY_CODES.targetIneligible],
    [{ targetUserId: 2 }, ACCESS_RECOVERY_CODES.targetIneligible],
  ] as Array<[Partial<RecoveryFacts>, string]>)("recusa %j", (over, code) => {
    expect(assessRecoveryFacts(facts(over))).toBe(code);
  });
});

describe("D2 — estado da cadeia e validade", () => {
  const until = (ms: number) => `${EV.validUntil}${new Date(NOW.getTime() + ms).toISOString()}`;
  it("estados por desfecho corrente; confirmação vence", () => {
    expect(recoveryStateOf(null, NOW)).toBe("none");
    expect(recoveryStateOf({ outcome: ACCESS_RECOVERY_OUTCOME.requested, evidence: [] }, NOW)).toBe("requested");
    expect(recoveryStateOf({ outcome: ACCESS_RECOVERY_OUTCOME.confirmed, evidence: [until(ACCESS_RECOVERY_CONFIRMATION_TTL_MS)] }, NOW)).toBe("confirmed");
    expect(recoveryStateOf({ outcome: ACCESS_RECOVERY_OUTCOME.confirmed, evidence: [until(-1)] }, NOW)).toBe("expired");
    expect(recoveryStateOf({ outcome: ACCESS_RECOVERY_OUTCOME.confirmed, evidence: [] }, NOW)).toBe("expired"); // sem validade registrada ⇒ não vale
    expect(recoveryStateOf({ outcome: ACCESS_RECOVERY_OUTCOME.executed, evidence: [] }, NOW)).toBe("executed");
    expect(recoveryStateOf({ outcome: ACCESS_RECOVERY_OUTCOME.revoked, evidence: [] }, NOW)).toBe("revoked");
    expect(recoveryStateOf({ outcome: "qualquer", evidence: [] }, NOW)).toBe("none");
  });
});

describe("D2 — entrada e contrato do ledger", () => {
  it("valida e-mail, referência (≥8) e justificativa (≥20); normaliza o e-mail", () => {
    const ok = { email: "  Fulano@Orgao.GOV.br ", reference: "Ofício 1/2026", justification: "Órgão sem administrador ativo (pedido formal)." };
    expect(validateRecoveryInput(ok)).toEqual({ ok: true, emailNormalized: "fulano@orgao.gov.br" });
    expect(validateRecoveryInput({ ...ok, email: "sem-arroba" }).ok).toBe(false);
    expect(validateRecoveryInput({ ...ok, reference: "curta" }).ok).toBe(false);
    expect(validateRecoveryInput({ ...ok, justification: "curta demais" }).ok).toBe(false);
  });
  it("assunto = hash determinístico do e-mail (sem e-mail em claro) e o ledger conhece o tipo/assunto novos", () => {
    const id = accessRecoverySubjectId("a@b.co");
    expect(id).toMatch(/^[0-9a-f]{40}$/);
    expect(id).toBe(accessRecoverySubjectId("a@b.co"));
    expect(id).not.toBe(accessRecoverySubjectId("c@d.co"));
    expect(DECISION_SUBJECT_TYPES).toContain("platform.access_recovery");
    expect(DECISION_OUTCOMES.platform_access_recovery).toEqual(["solicitada", "confirmada", "executada", "revogada"]);
  });
  it("desfecho fora do catálogo é recusado pelo ledger (e `owner` nunca é papel da recuperação)", () => {
    const base = {
      organizationId: 1, subjectType: "platform.access_recovery" as const, subjectId: "x", decisionType: "platform_access_recovery" as const,
      decidedByName: "N", decidedByRole: "R", decidedByUserId: 5, decidedAt: "2026-12-20", basisReference: "Ofício 1/2026",
      reason: "justificativa suficiente", evidence: [], recordedByUserId: 5, expectedRevision: 0, idempotencyKey: "chave-12345", correlationId: "c",
    };
    expect(validateDecisionRequest({ ...base, outcome: "solicitada" }).ok).toBe(true);
    expect(validateDecisionRequest({ ...base, outcome: "aprovada" }).ok).toBe(false);
  });
});
