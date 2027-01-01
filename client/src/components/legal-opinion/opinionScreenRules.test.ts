import { describe, expect, it } from "vitest";
import { hasUnsavedOpinionChanges, pendingInboxRequests } from "./opinionScreenRules";

describe("Parecer — regras de exibição", () => {
  const saved = { report: "r", foundation: "f", conclusion: "c", conclusionType: null };
  it("só há alteração não salva quando o texto na tela difere do salvo, inclusive campo apagado", () => {
    expect(hasUnsavedOpinionChanges(null, { report: "x" })).toBe(false);
    expect(hasUnsavedOpinionChanges(saved, { ...saved, conclusionType: "" })).toBe(false);
    expect(hasUnsavedOpinionChanges(saved, { ...saved, foundation: "f2" })).toBe(true);
    expect(hasUnsavedOpinionChanges(saved, { ...saved, report: "" })).toBe(true);
  });
  it("sai das pendências o que já foi recebido; recebimento próprio interrompido continua retomável", () => {
    const ids = (ws: Parameters<typeof pendingInboxRequests>[1]) => pendingInboxRequests([{ id: "a" }, { id: "b" }], ws, 7).map((r) => r.id);
    expect(ids([])).toEqual(["a", "b"]);
    expect(ids([{ requestId: "a", assignedLawyer: 8, currentStage: "INBOX" }])).toEqual(["b"]);
    expect(ids([{ requestId: "a", assignedLawyer: 7, currentStage: "DRAFT" }])).toEqual(["b"]);
    expect(ids([{ requestId: "a", assignedLawyer: 7, currentStage: "RECEIVED" }])).toEqual(["a", "b"]);
  });
});
