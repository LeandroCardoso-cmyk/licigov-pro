/**
 * C3 DOMAIN-OPERATIONAL-CLOSURE-01 — pré-condições da assinatura do parecer (P0 integridade): completo e em elaboração.
 * Lógica pura; sem banco. A IA nunca assina; nada é fabricado.
 */
import { describe, it, expect, vi } from "vitest";
vi.mock("../../services/documentEngineService", () => ({ generateOfficialDocument: vi.fn() }));
import { assertOpinionSignable, LEGAL_OPINION_INCOMPLETE, LEGAL_OPINION_WORKSPACE_CLOSED } from "../../services/legalOpinionWorkspaceService";

const ws = (currentStage: string) => ({ id: "w", currentStage }) as never;
const draft = (over: Record<string, unknown> = {}) => ({ report: "r", foundation: "f", conclusion: "c", conclusionType: "favoravel", ...over }) as never;

describe("assertOpinionSignable", () => {
  it("parecer completo em DRAFT/REVIEW é assinável", () => {
    expect(() => assertOpinionSignable(ws("DRAFT"), draft())).not.toThrow();
    expect(() => assertOpinionSignable(ws("REVIEW"), draft())).not.toThrow();
  });
  it("relatório, fundamentação, conclusão ou tipo de conclusão ausentes ⇒ BAD_REQUEST com token e lista do que falta", () => {
    for (const [over, what] of [[{ report: "  " }, "relatório"], [{ foundation: "" }, "fundamentação"], [{ conclusion: "" }, "conclusão"], [{ conclusionType: null }, "tipo de conclusão"]] as const) {
      try { assertOpinionSignable(ws("DRAFT"), draft(over)); throw new Error("deveria falhar"); } catch (e) {
        expect((e as { code: string }).code).toBe("BAD_REQUEST"); expect((e as { message: string }).message).toContain(LEGAL_OPINION_INCOMPLETE); expect((e as { message: string }).message).toContain(what);
      }
    }
  });
  it("trabalho arquivado/devolvido/ainda não em elaboração ⇒ CONFLICT; nada é assinado", () => {
    for (const st of ["ARCHIVED", "RETURNED", "SIGNED", "INBOX", "UNDER_ANALYSIS"]) {
      try { assertOpinionSignable(ws(st), draft()); throw new Error("deveria falhar"); } catch (e) {
        expect((e as { code: string }).code).toBe("CONFLICT"); expect((e as { message: string }).message).toContain(LEGAL_OPINION_WORKSPACE_CLOSED);
      }
    }
  });
});
