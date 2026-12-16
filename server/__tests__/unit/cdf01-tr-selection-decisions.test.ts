/**
 * COGNITIVE-DOCUMENT-FIDELITY-01 (HF-R04-02) — o TR não pode afirmar critério de julgamento / forma de adjudicação PENDENTES.
 *
 * Fixture EQUIVALENTE ao P01 da HOM-FAST-01/R04 (sem acessar staging): ETP com escolha pendente e provider simulado que reproduz a
 * frase observada ("Seleção do fornecedor com base no critério de menor preço por item"), seguida de ressalva. Cobre:
 *  CA-CDF07 decisão pendente ⇒ a afirmação é marcada [REVISAR] (não vira decisão) e o prompt declara PENDENTE;
 *  CA-CDF08 decisão confirmada ⇒ valor exato no prompt e prosa coerente intacta;
 *  CA-CDF09 saída que contraria a decisão confirmada ⇒ divergência marcada, elaboração preservada;
 *  regressões: recomendação condicional preservada; "menor preço" da pesquisa de preços não é critério; ETP inalterado; fallback legado.
 * Provider simulado (seam `invoke`) — nenhuma chamada paga.
 */
import { describe, it, expect } from "vitest";
import { buildDocumentAuthoringContext, type DocumentAuthoringInputs } from "../../services/authoring/authoringContext";
import { generateStructuredAuthoring, buildMockProviderAuthoring } from "../../services/authoring/structuredAuthoringService";
import {
  PENDING_SELECTION_DECISIONS, guardSelectionDecisionClaims, selectionDecisionsDigest, selectionDecisionsPrompt, type TrSelectionDecisions,
} from "../../domain/authoring/selectionDecisions";
import { legacyEditalSelectionDecisions } from "../../services/procurementProcessService";
import { emissionBlockers } from "../../domain/emissionPreconditions";

const R04_PROSE = "Seleção do fornecedor com base no critério de menor preço por item, nos termos do art. 33 da Lei nº 14.133/2021. " +
  "A forma de adjudicação deverá ser confirmada pela autoridade competente.";

const ctxInput = (over: Partial<DocumentAuthoringInputs> = {}): DocumentAuthoringInputs => ({
  organizationId: 2, processId: "p-cdf01", kind: "tr", object: "[SINTÉTICO CDF-01] Aquisição de papel sulfite",
  processObject: "[SINTÉTICO CDF-01] Aquisição de papel sulfite", processNumber: "9001/2026",
  dfd: { present: true, status: "rascunho", contentHash: "dfd-h", content: "DFD: a Secretaria Fictícia precisa de papel sulfite.", origin: "generated" },
  etp: { present: true, status: "rascunho", contentHash: "etp-h", content: "ETP: a escolha entre adjudicação por item ou global permanece [REVISAR: decisão necessária].", origin: "generated" },
  approvedItems: [{
    id: "i1", description: "Papel sulfite A4", quantity: 10, unit: "RESMA", averagePriceCents: 2550, quoteCount: 3,
    confirmedCatalogCode: null, suggestedCatalogCode: null, sourceState: "current", quotes: [],
  }],
  pendingItemCount: 0,
  ...over,
});

async function authorTr(prose: string, selectionDecisions?: TrSelectionDecisions | null) {
  let prompt = "";
  const r = await generateStructuredAuthoring({
    organizationId: 2, kind: "tr", object: "[SINTÉTICO CDF-01] Aquisição de papel sulfite", correlationId: "cdf01-tr",
    sourceContext: buildDocumentAuthoringContext(ctxInput()), selectionDecisions,
    invoke: async (p) => { prompt = p; return buildMockProviderAuthoring("tr", { selecao_fornecedor: { prose } }); },
  });
  const section = r.structured.sections.find((s) => s.key === "selecao_fornecedor")!;
  return { prompt, r, section };
}

const CONFIRMED: TrSelectionDecisions = {
  judgmentCriterion: { status: "confirmed", value: "maior desconto", origin: "configuração do certame, revisão 3" },
  adjudication: { status: "confirmed", value: "global", origin: "parâmetros confirmados do TR" },
};

describe("CA-CDF07 — decisão PENDENTE (fixture equivalente ao P01)", () => {
  it("reproduz a frase da R04: a afirmação recebe [REVISAR] de critério E de adjudicação; a emissão fica bloqueada até a decisão humana", async () => {
    const { prompt, r, section } = await authorTr(R04_PROSE);
    // Sem estado informado ⇒ PENDENTE (nunca presumido) e o prompt o declara.
    expect(prompt).toContain("=== DECISÕES DE SELEÇÃO DO FORNECEDOR");
    expect(prompt).toContain("- Critério de julgamento: PENDENTE");
    expect(prompt).toContain("- Forma de adjudicação: PENDENTE");
    expect(section.prose).toContain("menor preço por item, nos termos do art. 33 da Lei nº 14.133/2021. [REVISAR: decisão necessária — critério de julgamento não confirmado neste processo; o trecho não constitui decisão administrativa; forma de adjudicação não confirmada neste processo; o trecho não constitui decisão administrativa]");
    // Ressalva condicional posterior intacta (não é afirmação).
    expect(section.prose).toContain("A forma de adjudicação deverá ser confirmada pela autoridade competente.");
    expect(r.structured.limitations.some((l) => /afirmação\(ões\) de critério de julgamento ou forma de adjudicação não confirmados/.test(l))).toBe(true);
    expect(emissionBlockers({ content: r.content } as Parameters<typeof emissionBlockers>[0]).some((b) => b.code === "EMISSION_REVIEW_MARKERS")).toBe(true);
  });

  it("recomendação explicitamente condicional permanece (a IA pode recomendar; não decide)", async () => {
    const prose = "Recomenda-se avaliar o critério de menor preço, a ser definido pela autoridade competente.";
    const { section } = await authorTr(prose);
    expect(section.prose).toBe(prose);
  });

  it("'menor preço' da pesquisa de preços não é critério de julgamento (sem falso positivo)", () => {
    const text = "A pesquisa registrou o menor preço de R$ 25,50 entre as cotações.";
    expect(guardSelectionDecisionClaims(text, PENDING_SELECTION_DECISIONS)).toEqual({ prose: text, flagged: 0 });
  });

  it("sentença já marcada [REVISAR] não é marcada de novo (regeração idempotente)", () => {
    const once = guardSelectionDecisionClaims(R04_PROSE, PENDING_SELECTION_DECISIONS);
    expect(guardSelectionDecisionClaims(once.prose, PENDING_SELECTION_DECISIONS)).toEqual({ prose: once.prose, flagged: 0 });
  });
});

describe("CA-CDF08 — decisão CONFIRMADA é reutilizada sem alteração", () => {
  it("valor exato e origem no prompt; prosa coerente com a decisão não recebe marcação", async () => {
    const prose = "O julgamento das propostas adotará o critério de maior desconto, com adjudicação global do objeto.";
    const { prompt, section } = await authorTr(prose, CONFIRMED);
    expect(prompt).toContain("- Critério de julgamento: maior desconto — CONFIRMADO (configuração do certame, revisão 3)");
    expect(prompt).toContain("- Forma de adjudicação: global — CONFIRMADO (parâmetros confirmados do TR)");
    expect(section.prose).toBe(prose);
  });
});

describe("CA-CDF09 — saída cognitiva que contraria a decisão confirmada", () => {
  it("a contradição é marcada como divergência (não vira decisão válida) e o restante do TR é preservado", async () => {
    const { section, r } = await authorTr(R04_PROSE, CONFIRMED);
    expect(section.prose).toContain("[REVISAR: decisão necessária — diverge do critério de julgamento confirmado no processo (maior desconto); diverge da forma de adjudicação confirmada no processo (global)]");
    // Elaboração preservada: as demais seções seguem produzidas.
    expect(r.structured.sections.filter((s) => s.contentMode === "provided").length).toBeGreaterThan(5);
  });
});

describe("Estado estruturado — domínio puro e fallback legado", () => {
  it("digest: só entra no hash com decisão confirmada/em conflito; prompt distingue critério × adjudicação", () => {
    expect(selectionDecisionsDigest(PENDING_SELECTION_DECISIONS)).toBeNull();
    expect(selectionDecisionsDigest(CONFIRMED)).toMatch(/^[0-9a-f]{32}$/);
    expect(selectionDecisionsPrompt(PENDING_SELECTION_DECISIONS).join("\n")).toMatch(/decisões DISTINTAS/);
  });

  it("fluxo sem modelo: critério persistido válido ⇒ confirmado; inválido ⇒ conflito; ausente ⇒ pendente; adjudicação sempre pendente", () => {
    expect(legacyEditalSelectionDecisions(null)).toEqual(PENDING_SELECTION_DECISIONS);
    const ok = legacyEditalSelectionDecisions({ modality: "pregao", judgmentCriterion: "menor preço" });
    expect(ok.judgmentCriterion.status === "confirmed" || ok.judgmentCriterion.status === "conflict").toBe(true);
    expect(legacyEditalSelectionDecisions({ modality: "pregao", judgmentCriterion: null }).judgmentCriterion.status).toBe("pending");
    expect(legacyEditalSelectionDecisions({ modality: "pregao", judgmentCriterion: "critério inexistente" }).judgmentCriterion.status).toBe("conflict");
    expect(ok.adjudication.status).toBe("pending");
  });

  it("MODEL-ENABLEMENT-FAST-01 (OWN-03): o ETP reutiliza a MESMA decisão de seleção (bloco no prompt); sem decisão, nada é afirmado como decidido", async () => {
    let prompt = "";
    await generateStructuredAuthoring({
      organizationId: 2, kind: "etp", object: "[SINTÉTICO CDF-01] Aquisição de papel sulfite", correlationId: "cdf01-etp",
      sourceContext: buildDocumentAuthoringContext(ctxInput({ kind: "etp" })),
      invoke: async (p) => { prompt = p; return buildMockProviderAuthoring("etp"); },
    });
    expect(prompt).toContain("DECISÕES DE SELEÇÃO DO FORNECEDOR");
    expect(prompt).toMatch(/Forma de adjudicação: PENDENTE/);
  });
});

describe("Auditoria independente — P1-1 e P2 (exemplos reproduzidos pelo auditor)", () => {
  const P = PENDING_SELECTION_DECISIONS;
  it("palavras comuns ('eventual', 'caso de empate') NÃO desligam a guarda", () => {
    for (const t of [
      "O critério de julgamento será o menor preço por item, e eventual empate será resolvido nos termos do art. 60.",
      "O julgamento será pelo menor preço, observado o caso de empate ficto das ME/EPP.",
    ]) expect(guardSelectionDecisionClaims(t, P).flagged, t).toBeGreaterThan(0);
  });
  it("lacunas de contexto cobertas: contratação/disputa", () => {
    for (const t of ["Será contratada a proposta de menor preço.", "A disputa ocorrerá pelo maior desconto sobre a tabela."]) {
      expect(guardSelectionDecisionClaims(t, P).flagged, t).toBeGreaterThan(0);
    }
  });
  it("sem falsos positivos: cotações classificadas, classificação CATMAT, valor global adjudicado", () => {
    for (const t of [
      "A pesquisa de preços considerou o menor preço entre as cotações classificadas.",
      "Os itens seguem a classificação CATMAT e o menor preço obtido na pesquisa.",
      "O valor global estimado será adjudicado ao licitante vencedor.",
    ]) expect(guardSelectionDecisionClaims(t, P), t).toEqual({ prose: t, flagged: 0 });
  });
  it("adjudicação confirmada 'por lote': menção a 'global por lote' com adjudicação por lote não é divergência", () => {
    const d: TrSelectionDecisions = { judgmentCriterion: P.judgmentCriterion, adjudication: { status: "confirmed", value: "por lote", origin: "x" } };
    const t = "A adjudicação será feita por lote, conforme o quadro.";
    expect(guardSelectionDecisionClaims(t, d)).toEqual({ prose: t, flagged: 0 });
    expect(guardSelectionDecisionClaims("A adjudicação será por item.", d).prose).toContain("diverge da forma de adjudicação confirmada no processo (por lote)");
  });
});

describe("Verificação dirigida — substantivo solto não é condição", () => {
  it("'Conforme recomendação técnica, o critério… será o menor preço por item' continua marcado", () => {
    expect(guardSelectionDecisionClaims("Conforme recomendação técnica, o critério de julgamento será o menor preço por item.", PENDING_SELECTION_DECISIONS).flagged).toBeGreaterThan(0);
  });
});
