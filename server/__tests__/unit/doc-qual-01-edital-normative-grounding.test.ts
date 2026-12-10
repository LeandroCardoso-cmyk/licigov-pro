/**
 * DOC-QUAL-01 — Fundamentação normativa do Edital, identificação documental na telemetria e rótulo do parâmetro de regime.
 *
 * Reprodução determinística (sem IA paga, sem banco) dos achados da homologação do processo sintético 001/2026:
 *  1. citações CORRETAS na forma que o próprio prompt do Edital orienta ("arts. 62 a 70", "LC 123/2006, arts. 42 a 49",
 *     "Lei Federal nº…", "Lei nº 14.133, de 2021") não eram reconhecidas pelo parser compartilhado ⇒ a seção ficava
 *     "sem referência normativa validada" (ou a citação correta era REMOVIDA como diploma ausente);
 *  2. a geração do Edital registrava `taskType: "tr"` no ContextPackage e nos eventos de recuperação;
 *  3. "Por item" gravado no campo de regime era exibido como "regime".
 * Nada aqui é revisão humana ou jurídica: "validada" significa apenas "o dispositivo existe e está vigente no corpus".
 */
import { describe, it, expect } from "vitest";
import { parseLegalReferences, normalizeDiplomaHint, expandArticleList } from "../../domain/institutionalIntegration/canonicalLocator";
import { validateCitedLegalReferences } from "../../services/authoring/legalReferenceValidationService";
import { getAuthoringLegalIndex } from "../../services/authoring/authoringCorpus";
import { generateEditalAuthoring, buildMockProviderAuthoring } from "../../services/authoring/structuredAuthoringService";
import { getIntegrationEvents } from "../../services/institutionalIntegration/institutionalIntegrationObservabilityService";
import type { EditalSourceContext } from "../../services/authoring/editalContext";
import { EDITAL_SECTION_NORMATIVE_BASIS } from "../../domain/authoring/editalSectionNormativeBasis";
import { executionRegimeParameterLabel } from "@shared/editalParameterSemantics";
import { describeEditalParameters } from "../../domain/draftRegeneration";

const index = getAuthoringLegalIndex();
const ids = (text: string) => validateCitedLegalReferences(index, text).valid.map((v) => v.locatorId);

describe("DOC-QUAL-01 — parser/validador de citações (motor compartilhado ETP/TR/Edital)", () => {
  it("forma PLURAL: intervalo e lista viram artigos individuais, cada um conferido no corpus", () => {
    expect(ids("habilitação nos termos dos arts. 62 a 70 da Lei nº 14.133/2021")).toEqual(
      [62, 63, 64, 65, 66, 67, 68, 69, 70].map((n) => `lei-14133-2021:art-${n}`));
    expect(ids("arts. 9º, 14, 15 e 16 da Lei nº 14.133/2021")).toEqual(["lei-14133-2021:art-9", "lei-14133-2021:art-14", "lei-14133-2021:art-15", "lei-14133-2021:art-16"]);
    expect(ids("Lei nº 14.133/2021, arts. 165 a 168")).toEqual([165, 166, 167, 168].map((n) => `lei-14133-2021:art-${n}`));
    expect(ids("tratamento diferenciado (LC 123/2006, arts. 44 e 45)")).toEqual(["lc-123-2006:art-44", "lc-123-2006:art-45"]);
  });

  it("variações de escrita do diploma: LC, Lei Complementar, Lei Federal, ', de 2021' e número sem ano (único no corpus)", () => {
    expect(ids("art. 42 da LC nº 123/2006")).toEqual(["lc-123-2006:art-42"]);
    expect(ids("art. 44 da Lei Complementar nº 123/2006")).toEqual(["lc-123-2006:art-44"]);
    expect(ids("art. 90 da Lei Federal nº 14.133/2021")).toEqual(["lei-14133-2021:art-90"]);
    expect(ids("art. 71 da Lei nº 14.133, de 1º de abril de 2021")).toEqual(["lei-14133-2021:art-71"]);
    expect(ids("art. 71 da Lei nº 14.133, de 2021")).toEqual(["lei-14133-2021:art-71"]);
    expect(ids("art. 25 da Lei 14133")).toEqual(["lei-14133-2021:art-25"]);
    expect(normalizeDiplomaHint("Lei Complementar nº 123/2006")).toBe("lc-123-2006");
    expect(normalizeDiplomaHint("IN SEGES/ME nº 65/2021")).toBe("in-seges-65-2021");
  });

  it("anti-alucinação preservada: artigo, diploma e intervalo inexistentes continuam REJEITADOS (nada é promovido)", () => {
    const fake = validateCitedLegalReferences(index, "arts. 900 a 902 da Lei nº 14.133/2021");
    expect(fake.valid).toEqual([]);
    expect(fake.rejected).toHaveLength(1);
    expect(fake.rejected[0].raw).toBe("arts. 900 a 902 da Lei nº 14.133/2021");
    // Intervalo parcialmente inexistente: a citação é uma só — nenhum artigo dela vira referência validada.
    expect(validateCitedLegalReferences(index, "arts. 190 a 199 da Lei nº 14.133/2021").valid).toEqual([]);
    expect(validateCitedLegalReferences(index, "art. 3º da Lei nº 8.666/93").rejected).toHaveLength(1);
    expect(validateCitedLegalReferences(index, "art. 999 da LC nº 123/2006").rejected).toHaveLength(1);
    expect(validateCitedLegalReferences(index, "art. 18, § 99 da Lei nº 14.133/2021").rejected).toHaveLength(1);
    // Sem diploma identificável: não comprovável, mas também não fabricado nem rejeitado.
    expect(validateCitedLegalReferences(index, "conforme arts. 62 a 70")).toEqual({ valid: [], rejected: [] });
  });

  it("intervalo grande não é expandido artigo a artigo (só extremidades); forma singular inalterada", () => {
    expect(expandArticleList("1 a 100")).toEqual(["1", "100"]);
    expect(expandArticleList("56 a 58")).toEqual(["56", "57", "58"]);
    expect(parseLegalReferences("Art. 18, § 1º, IX da Lei nº 14.133/2021").map((r) => r.segments.join(":"))).toEqual(["art-18:par-1:inc-ix"]);
  });
});

// ─── Edital: fundamentação por seção + telemetria ───────────────────────────────────────────────────────────────

const ORG = 900301; // tenant sintético de teste (sem dados institucionais reais)
const sourceContext = {
  promptContext: "- Objeto: aquisição de material de expediente (fixture sintética)\n- Modalidade: pregão",
  usedSources: [], missing: [], sourcesDigest: "fixture", lineageMarkers: [], authoritativeBlock: "",
  quantitySource: "canonical_planned", canonical: null, legacyQuotedItemCount: 0, objectProposal: null, sourceDigests: {},
  sourceVersions: { dfd: null, etp: null, tr: null },
} as unknown as EditalSourceContext;

/**
 * Provider determinístico que cita, em cada seção, EXATAMENTE o dispositivo que o prompt do Edital orienta
 * (`EDITAL_SECTION_NORMATIVE_BASIS[*].guidance`), na forma textual da orientação + "da Lei nº 14.133/2021".
 * Decisões que cabem à Administração permanecem como [REVISAR] (não são preenchidas).
 */
function guidanceShapedProvider(): string {
  const overrides: Record<string, { prose: string; legalReferences: { identifier: string; diploma?: string }[] }> = {};
  for (const [key, basis] of Object.entries(EDITAL_SECTION_NORMATIVE_BASIS)) {
    const lc = basis.lc123 ? ` Tratamento de ME/EPP conforme LC 123/2006, arts. ${basis.lc123[0]} a ${basis.lc123[basis.lc123.length - 1]}.` : "";
    overrides[key] = {
      prose: `Regra aplicável nos termos da Lei nº 14.133/2021 (${basis.guidance}).${lc} [REVISAR: decisão necessária — condição específica do órgão]`,
      // Referência estruturada na MESMA forma plural da orientação (ex.: "arts. 62 a 70").
      legalReferences: [{ identifier: basis.guidance.split(" (")[0].split(";")[0], diploma: "Lei nº 14.133/2021" }],
    };
  }
  return buildMockProviderAuthoring("edital", overrides);
}

describe("DOC-QUAL-01 — Edital: fundamentação por seção e identificação documental", () => {
  it("seções com citação plural/LC correta passam a ter referência normativa validada e pertinente", async () => {
    const correlationId = "doc-qual-01-edital-grounding";
    const raw = guidanceShapedProvider();
    const res = await generateEditalAuthoring({
      organizationId: ORG, object: "Aquisição de material de expediente", modality: "pregao", form: "eletronico", platform: "bll",
      sourceContext, correlationId, invoke: async () => raw,
    });
    const s = res.structured.sections;
    const ungrounded = s.filter((x) => x.contentMode === "provided" && !x.grounded).map((x) => x.key);
    // Antes da correção, esta mesma fixture deixava 6 de 14 seções "sem referência normativa validada" (participação, modo de
    // disputa, julgamento, habilitação, recursos, sanções — exatamente as de orientação plural/LC) e `taskType: "tr"`.
    expect(ungrounded).toEqual([]);
    expect(res.groundingState).toBe("grounded");
    expect(res.rejectedReferences).toEqual([]);
    const refsOf = (k: string) => s.find((x) => x.key === k)!.legalReferences.map((r) => r.locatorId);
    expect(refsOf("habilitacao")).toEqual(expect.arrayContaining(["lei-14133-2021:art-62", "lei-14133-2021:art-70"]));
    expect(refsOf("recursos")).toEqual(expect.arrayContaining(["lei-14133-2021:art-165", "lei-14133-2021:art-168"]));
    expect(refsOf("sancoes")).toEqual(expect.arrayContaining(["lei-14133-2021:art-155"]));
    expect(refsOf("participacao")).toEqual(expect.arrayContaining(["lc-123-2006:art-42", "lei-14133-2021:art-14"]));
    // Toda referência promovida existe no corpus vigente (nenhuma fabricada).
    for (const sec of s) for (const r of sec.legalReferences) expect(r.status).toBe("vigente");
    // Lacunas humanas preservadas: [REVISAR] não é removido nem convertido em fato.
    expect(res.content.match(/\[REVISAR: decisão necessária — condição específica do órgão\]/g)?.length).toBe(14);
  });

  it("citação fabricada continua removida da prosa e rebaixa a fundamentação (emissão não fica permissiva)", async () => {
    const raw = buildMockProviderAuthoring("edital", {
      recursos: { prose: "Recursos conforme arts. 900 a 902 da Lei nº 14.133/2021.", legalReferences: [] },
    });
    const res = await generateEditalAuthoring({
      organizationId: ORG, object: "Aquisição de material", modality: "pregao", form: "eletronico", platform: "bll",
      sourceContext, correlationId: "doc-qual-01-fabricated", invoke: async () => raw,
    });
    const recursos = res.structured.sections.find((x) => x.key === "recursos")!;
    expect(recursos.prose).not.toContain("arts. 900 a 902");
    expect(recursos.prose).toContain("[referência não verificada removida]");
    expect(recursos.grounded).toBe(false);
    expect(res.groundingState).toBe("partially_grounded");
  });

  it("telemetria: a recuperação da geração do Edital é identificada como 'edital' (não 'tr')", async () => {
    const correlationId = "doc-qual-01-telemetry";
    const res = await generateEditalAuthoring({
      organizationId: ORG, object: "Aquisição de material", modality: "pregao", form: "eletronico", platform: "bll",
      sourceContext, correlationId, invoke: async () => buildMockProviderAuthoring("edital"),
    });
    expect(res.contextPackage.taskType).toBe("edital");
    const events = getIntegrationEvents(correlationId);
    expect(events.length).toBeGreaterThan(0);
    expect(new Set(events.map((e) => e.taskType))).toEqual(new Set(["edital"]));
    expect(events.every((e) => e.tenantId === ORG)).toBe(true); // atribuição organizacional preservada
  });
});

describe("DOC-QUAL-01 — rótulo do parâmetro gravado no campo de regime", () => {
  it("'Por item' é apresentado como adjudicação/disputa; regime de execução real permanece 'regime de execução'", () => {
    expect(executionRegimeParameterLabel("Por item")).toBe("adjudicação/disputa: Por item (informada no campo de regime)");
    expect(executionRegimeParameterLabel("empreitada por preço unitário")).toBe("regime de execução: empreitada por preço unitário");
    expect(executionRegimeParameterLabel("  ")).toBeNull();
    const d = describeEditalParameters({ modality: "pregao", form: "eletronico", platform: "bll", judgmentCriterion: "menor preço", executionRegime: "Por item" });
    expect(d).toContain("adjudicação/disputa: Por item");
    expect(d).not.toContain("regime de execução: Por item");
  });
});

describe("DOC-QUAL-01 — achados da auditoria independente", () => {
  it("P1: segunda citação (singular ou plural) na mesma janela também é conferida", () => {
    const plural = validateCitedLegalReferences(index, "arts. 62 a 70 da Lei nº 14.133/2021 e arts. 900 a 902 da Lei nº 14.133/2021");
    expect(plural.rejected.map((r) => r.raw)).toEqual(["arts. 900 a 902 da Lei nº 14.133/2021"]);
    expect(plural.valid.map((v) => v.locatorId)).toContain("lei-14133-2021:art-62");
    const singular = validateCitedLegalReferences(index, "art. 18 da Lei 14.133/2021 e art. 999 da Lei 14.133/2021");
    expect(singular.valid.map((v) => v.locatorId)).toEqual(["lei-14133-2021:art-18"]);
    expect(singular.rejected).toHaveLength(1);
  });

  it("P1: Contratação Direta remove de fato a citação plural rejeitada (mensagem de remoção é verdadeira)", async () => {
    const { removeRejectedReferences } = await import("../../domain/directProcurementJustificationSuggestion");
    const text = "Fundamento nos arts. 18 e 999 da Lei nº 14.133/2021 e no art. 72 da mesma Lei.";
    const rejected = validateCitedLegalReferences(index, text).rejected;
    expect(rejected).toHaveLength(1);
    const out = removeRejectedReferences(text, rejected);
    expect(out).not.toContain("arts. 18 e 999");
    expect(out).toContain("[referência não verificada removida] da Lei nº 14.133/2021");
    expect(out).toContain("art. 72"); // citação válida preservada
  });

  it("P2: 'n.º', 'no' e 'IN SEGES/ME nº' reconhecidos; regex sem crescimento quadrático em texto longo", () => {
    expect(ids("Lei n.º 14.133/2021, arts. 62 a 64")).toEqual([62, 63, 64].map((n) => `lei-14133-2021:art-${n}`));
    expect(ids("art. 5º da Lei no 14.133/2021")).toEqual(["lei-14133-2021:art-5"]);
    expect(ids("art. 5º da IN SEGES/ME nº 65/2021")).toEqual(["in-seges-65-2021:art-5"]);
    const long = "art. 1 da Lei" + " ".repeat(16000) + "x";
    const t0 = Date.now();
    validateCitedLegalReferences(index, long);
    expect(Date.now() - t0).toBeLessThan(150);
  });
});

describe("DOC-QUAL-01 — restrição legal do modo de disputa (art. 56, §§ 1º e 2º) no caminho resumido", () => {
  it("menor preço / maior desconto vedam o fechado isolado; técnica e preço veda o aberto; demais sem regra", async () => {
    const { disputeModeRestriction } = await import("@shared/editalParameterSemantics");
    expect(disputeModeRestriction("menor preço")).toContain("art. 56, § 1º");
    expect(disputeModeRestriction("maior desconto")).toContain("vedada a utilização ISOLADA do modo fechado");
    expect(disputeModeRestriction("técnica e preço")).toContain("art. 56, § 2º");
    expect(disputeModeRestriction("maior lance")).toBeNull();
    // A orientação normativa por seção carrega a vedação; o dispositivo citado existe no corpus.
    expect(EDITAL_SECTION_NORMATIVE_BASIS.modo_disputa.guidance).toContain("art. 56, § 1º");
    expect(ids("art. 56, § 1º da Lei nº 14.133/2021")).toEqual(["lei-14133-2021:art-56:par-1"]);
  });
});
