/** DOC-EXCELLENCE-01 (Frente A) — lógica pura da tela de exportação exata. MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED. */
import { describe, it, expect } from "vitest";
import { availableModes, exportErrorMessage, formatsFor, pendingSummary, revisionLabel, shortHash } from "../../../client/src/lib/draftSnapshotExportView";

const rev = (over: Partial<Parameters<typeof availableModes>[0] & object> = {}) => ({ revision: 2, contentHash: "a".repeat(64), isCurrent: true, contentAvailable: true, referenceCount: 1, changedAfterComposition: false, ...over });

describe("tela de exportação exata", () => {
  it("modos: consolidado só com referências; revisão sem conteúdo preservado não exporta", () => {
    expect(availableModes(rev())).toEqual(["INDIVIDUAL", "CONSOLIDATED", "ZIP"]);
    expect(availableModes(rev({ referenceCount: 0 }))).toEqual(["INDIVIDUAL", "ZIP"]);
    expect(availableModes(rev({ contentAvailable: false }))).toEqual([]);
    expect(availableModes(undefined)).toEqual([]);
  });
  it("ZIP leva PDF e DOCX; demais modos, o formato escolhido", () => {
    expect(formatsFor("ZIP", "pdf")).toEqual(["pdf", "docx"]);
    expect(formatsFor("CONSOLIDATED", "docx")).toEqual(["docx"]);
  });
  it("rótulos: revisão histórica identificada; hash abreviado", () => {
    expect(revisionLabel({ revision: 1, isCurrent: false })).toBe("Revisão 1 — histórica");
    expect(revisionLabel({ revision: 3, isCurrent: true })).toBe("Revisão 3 (atual)");
    expect(shortHash("0123456789abcdef0123456789abcdef")).toBe("01234567…89abcdef");
  });
  it("motivos estáveis viram mensagens ao servidor público; conflito explica que nada foi exportado", () => {
    expect(exportErrorMessage("SNAPSHOT_PIN_MISMATCH: x")).toMatch(/mudou desde que esta tela foi aberta.*nada foi exportado/);
    expect(exportErrorMessage("PACKAGE_INCOMPLETE: y")).toMatch(/peça referenciada indisponível/);
    expect(exportErrorMessage("DRAFT_HISTORY_NOT_VERIFIABLE: z")).toMatch(/não é verificável/);
    expect(exportErrorMessage("outro erro")).toBe("outro erro");
  });
  it("pendência de anexo explícita; completo ⇒ nenhuma", () => {
    expect(pendingSummary("COMPLETE", [])).toBeNull();
    expect(pendingSummary("INCOMPLETE", ["Termo de Referência (minuta v1): INTEGRITY_FAILURE"])).toMatch(/INCOMPLETO — 1 peça.*Nada foi substituído/);
  });
});
