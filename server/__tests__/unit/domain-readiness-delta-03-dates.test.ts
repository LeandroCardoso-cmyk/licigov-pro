import { describe, expect, it } from "vitest";
import { contractTermDivergence, contractTermFacts, validateExtinction, validatePublication, validateSignature } from "../../domain/contractLifecycle";
import { validateExternalLegalRecordInput } from "../../domain/externalLegalOpinion";
import { validateDecisionRequest, type DecisionRequest } from "../../domain/institutionalDecision";

const TODAY = "2027-01-01";
const SIGNATORIES = [{ name: "Autoridade Sintética", role: "Cargo" }, { name: "Representante Sintético", role: "Sócio" }];

describe("datas de atos — calendário real (2026-02-30 não vira março)", () => {
  it.each(["2026-02-30", "2025-02-29", "2026-04-31", "2026-13-01"])("%s é recusada em todos os registros do domínio", (d) => {
    expect(validateSignature({ signedOn: d, signedInstrumentReference: "Instrumento", signatories: SIGNATORIES }, TODAY).ok).toBe(false);
    expect(validatePublication({ kind: "pncp", reference: "PNCP sintético", publishedOn: d }, TODAY).ok).toBe(false);
    const ext = validateExtinction({ hypothesis: "conclusao_objeto", effectiveOn: d, reason: "Motivo sintético do teste", authorityName: "Autoridade", authorityRole: "Cargo", references: { completionReference: "Recebimento" } }, TODAY);
    expect(ext.ok === false && ext.issues.some((i) => i.field === "effectiveOn")).toBe(true);
    expect(validateExternalLegalRecordInput({ outcome: "parecer_externo_referenciado", reference: "Parecer nº 1/2026", authorName: "Procuradoria", actDate: d, conclusion: "favoravel", hasFile: false }).ok).toBe(false);
    const r = validateDecisionRequest({
      organizationId: 1, subjectType: "direct_procurement.ratification", subjectId: "x", decisionType: "ratification", outcome: "ratificado", decidedByName: "A", decidedByRole: "B", decidedByUserId: null,
      decidedAt: d, basisReference: "Despacho", reason: "Motivo sintético", evidence: [], recordedByUserId: 1, expectedRevision: 0, idempotencyKey: "12345678", correlationId: "c",
    } as unknown as DecisionRequest);
    expect(r).toMatchObject({ ok: false, fields: ["decidedAt"] });
  });
  it("29/02 de ano bissexto é aceita; ato jurídico futuro só é recusado quando a data de hoje é informada", () => {
    expect(validateSignature({ signedOn: "2024-02-29", signedInstrumentReference: "Instrumento", signatories: SIGNATORIES }, TODAY).ok).toBe(true);
    const input = { outcome: "parecer_externo_referenciado" as const, reference: "Parecer nº 1/2026", authorName: "Procuradoria", actDate: "2027-01-02", conclusion: "favoravel" as const, hasFile: false };
    expect(validateExternalLegalRecordInput(input, TODAY).ok).toBe(false);
    expect(validateExternalLegalRecordInput(input, "2027-01-02").ok).toBe(true);
  });
});

describe("minuta × registro do contrato", () => {
  const ws = { contractNumber: "1/2026", contractor: "Fornecedora", object: "Objeto  sintético", value: 10, term: "12 meses" };
  it("compara só o que a minuta guardou; espaços não são divergência; minuta antiga sem metadado nada afirma", () => {
    const facts = contractTermFacts(ws);
    expect(contractTermDivergence({ contractFacts: facts }, contractTermFacts({ ...ws, object: " Objeto sintético " }))).toEqual([]);
    expect(contractTermDivergence(JSON.stringify({ contractFacts: facts }), contractTermFacts({ ...ws, value: 10.5, contractor: "Outra" })).map((d) => d.field)).toEqual(["contratado", "valor"]);
    for (const meta of [null, {}, "{", { contractFacts: 1 }]) expect(contractTermDivergence(meta, facts)).toEqual([]);
  });
});
