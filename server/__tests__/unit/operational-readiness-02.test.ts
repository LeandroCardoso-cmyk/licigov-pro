/**
 * OPERATIONAL-READINESS-02 — testes determinísticos (sem banco, sem rede, sem IA paga). Fixtures sintéticas.
 *  - Frente A (HF-VIS-01): origem demonstrada (texto fixo em `choice` sobre `decisao.formaJulgamento`, derivado dos Itens) e verificação
 *    de coerência governada SEM alterar texto, AST, hash semântico da revisão histórica BLL 1.0.1 ou determinismo da composição.
 *  - Frente C: C4 (elegibilidade = mesma guarda do backend), C7 (curadoria dirigida no prompt), C1 (rótulos de identidade da minuta).
 */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { composeTemplate } from "../../domain/institutionalTemplates/composer";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { revisionSemanticHash } from "../../domain/institutionalTemplates/semanticHash";
import { BASE_SCENARIO, BLL_MODEL_DIR, bllCatalog, bllComposeRequest } from "../helpers/institutionalTemplatesBllHarness";
import {
  SELECTION_ADJUDICATION_CONFLICT, SELECTION_ADJUDICATION_PRESUMED, adjudicationCoherenceIssue, assessAdjudicationCoherence, normalizeAdjudication,
} from "../../domain/institutionalTemplates/selectionCoherence";
import { deriveFormaJulgamento } from "../../domain/institutionalTemplates/certameAuthority";
import { instrumentEligibility, planInstrumentStatusChange, ContractStatusTransitionError, type ContractStatus } from "../../domain/contractWorkspace";
import { substantiveDraftingInstructions, SUBSTANTIVE_POLICY_VERSION, TARGETED_LEGAL_ACCURACY_RULES } from "../../domain/authoring/substantiveDraftingPolicy";
import { contractAnalysisInstructions, contractDraftInstructions } from "../../domain/contractDraftAuthoring";
import { draftExportIdentityLabels } from "../../services/draftSnapshotExportService";

const ast = JSON.parse(readFileSync(path.join(BLL_MODEL_DIR, "ast.json"), "utf8")) as TemplateAST2;
const AST_RAW = readFileSync(path.join(BLL_MODEL_DIR, "ast.json"), "utf8");
const BLL_101_SEMANTIC_HASH = "e62297e16e4d3c2e0bbef5d288f1a0e675675c4d741f6b2afe1d5c265431da5d";
const NARR = ["justificativa-art49-lc123", "justificativa-vedacao-consorcio", "justificativa-vedacao-subcontratacao", "obrigacoes-especificas-contratado", "obrigacoes-especificas-contratante", "finalidades-tratamento-dados"]
  .map((slotKey) => ({ organizationId: 975001, slotKey, executionId: `aiexec_${slotKey}`, text: `Texto sintético de ${slotKey}.` }));
const PHRASE_14 = "A licitação é dividida em itens. É facultado ao licitante participar de quantos itens forem de seu interesse, e a disputa, o julgamento e a adjudicação ocorrerão separadamente para cada item.";
const PHRASE_202 = "A adjudicação será feita por item.";

const compose = (over: Record<string, unknown> = {}, omit: readonly string[] = []) =>
  composeTemplate(bllComposeRequest(ast, { ...BASE_SCENARIO, ...over }, { aiNarratives: NARR }, omit));

describe("Frente A — HF-VIS-01: origem demonstrada", () => {
  it("as duas frases são TEXTO FIXO da AST BLL 1.0.1, dentro de `choice` sobre decisao.formaJulgamento (não resolvedor/default)", () => {
    expect(AST_RAW).toContain(PHRASE_14);
    expect(AST_RAW).toContain(PHRASE_202);
    expect((AST_RAW.match(/"var":\s*"decisao\.formaJulgamento"/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  it("o valor que seleciona o ramo é DERIVADO da estrutura dos Itens: nenhum item em lote ⇒ 'item' (estado padrão, não decisão)", () => {
    expect(deriveFormaJulgamento([{ key: "1", lotId: null, lotCode: null }, { key: "2", lotId: null, lotCode: null }])).toEqual({ state: "OK", value: "item" });
    expect(deriveFormaJulgamento([{ key: "1", lotId: "L1", lotCode: "1" }])).toEqual({ state: "OK", value: "lote" });
  });
  it("reprodução: com formaJulgamento='item' a composição traz 1.4 e 20.2; a verificação não altera o texto (origem presumida ⇒ PRESUMED)", () => {
    const r = compose();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.content.text).toContain(PHRASE_14);
    expect(r.value.content.text).toContain(PHRASE_202);
    // MODEL-ENABLEMENT-FAST-01: o valor só chega à composição quando confirmado no ponto único; PRESUMED só quando o chamador declara a origem presumida.
    expect(assessAdjudicationCoherence(r.value.values)).toEqual({ status: "COHERENT", form: "item" });
    const c = assessAdjudicationCoherence(r.value.values, { presumed: true });
    expect(c).toEqual({ status: "PRESUMED", form: "item", criterionConfirmed: true });
    const issue = adjudicationCoherenceIssue(c)!;
    expect(issue.code).toBe(SELECTION_ADJUDICATION_PRESUMED);
    expect(issue.message).toMatch(/não consta como decisão confirmada/);
  });
});

describe("Frente A — matriz de decisões (critério × adjudicação × estrutura)", () => {
  const base = { "decisao.formaJulgamento": "item" } as Record<string, unknown>;
  it("julgamento e adjudicação pendentes ⇒ PRESUMED (aviso menciona também o critério)", () => {
    const c = assessAdjudicationCoherence(base, { presumed: true });
    expect(c).toEqual({ status: "PRESUMED", form: "item", criterionConfirmed: false });
    expect(adjudicationCoherenceIssue(c)!.message).toMatch(/assim como o critério de julgamento/);
  });
  it("julgamento confirmado e adjudicação pendente ⇒ PRESUMED (aviso sem o critério)", () => {
    const c = assessAdjudicationCoherence({ ...base, "julgamento.criterioJulgamento": "menor preço" }, { presumed: true });
    expect(c).toEqual({ status: "PRESUMED", form: "item", criterionConfirmed: true });
    expect(adjudicationCoherenceIssue(c)!.message).not.toMatch(/critério de julgamento/);
  });
  it("adjudicação confirmada por item ⇒ COHERENT (nada sinalizado)", () => {
    const c = assessAdjudicationCoherence({ ...base, "tr.formaAdjudicacao": "por item" });
    expect(c).toEqual({ status: "COHERENT", form: "item" });
    expect(adjudicationCoherenceIssue(c)).toBeNull();
  });
  it("adjudicação confirmada por lote com Itens em lotes ⇒ COHERENT; com Itens sem lote ⇒ CONFLICT (vinculante)", () => {
    expect(assessAdjudicationCoherence({ "decisao.formaJulgamento": "lote", "tr.formaAdjudicacao": "por lote" }).status).toBe("COHERENT");
    const c = assessAdjudicationCoherence({ ...base, "tr.formaAdjudicacao": "por lote" });
    expect(c).toEqual({ status: "CONFLICT", form: "item", confirmed: "por lote" });
    expect(adjudicationCoherenceIssue(c)!.code).toBe(SELECTION_ADJUDICATION_CONFLICT);
  });
  it("adjudicação global (no escopo do catálogo do TR) não tem ramo no Edital ⇒ CONFLICT, nunca encaixada em item/lote", () => {
    expect(normalizeAdjudication("global")).toBeNull();
    expect(assessAdjudicationCoherence({ ...base, "tr.formaAdjudicacao": "global" }).status).toBe("CONFLICT");
  });
  it("sem forma renderizada (estrutura ausente/ambígua ⇒ decisão pendente do motor) ⇒ NOT_APPLICABLE (o motor já bloqueia)", () => {
    expect(assessAdjudicationCoherence({}).status).toBe("NOT_APPLICABLE");
    expect(assessAdjudicationCoherence({ "decisao.formaJulgamento": "misto" }).status).toBe("NOT_APPLICABLE");
  });
});

describe("Frente A — preservação da revisão histórica, determinismo e hash", () => {
  it("BLL 1.0.1 intacta: hash semântico da AST continua e62297e1… (nada reescrito no modelo)", () => {
    expect(revisionSemanticHash({ ast, variableCatalogVersion: bllCatalog.version })).toBe(BLL_101_SEMANTIC_HASH);
  });
  it("composição determinística: a verificação é só leitura (mesma entrada ⇒ mesmo texto e mesmo hash de saída)", () => {
    const a = compose(), b = compose();
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    assessAdjudicationCoherence(a.value.values);
    expect(a.value.content.text).toBe(b.value.content.text);
    expect(JSON.stringify(a.value.values)).toBe(JSON.stringify(b.value.values));
  });
  it("lote ⇒ ramo de lote (texto do modelo) e nenhuma frase 'por item' (remissões do ramo preservadas)", () => {
    const r = compose({ "decisao.formaJulgamento": "lote" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.content.text).not.toContain(PHRASE_202);
    expect(assessAdjudicationCoherence(r.value.values)).toMatchObject({ status: "COHERENT", form: "lote" });
  });
});

describe("Frente C4 — elegibilidade dos instrumentos = mesma guarda do backend", () => {
  const ALL: ContractStatus[] = ["minuta", "vigente", "aditado", "apostilado", "encerrado", "rescindido", "arquivado"];
  it("para todo status, elegível ⇔ planInstrumentStatusChange aceita (nenhuma precondição relaxada)", () => {
    for (const st of ALL) {
      const e = instrumentEligibility(st);
      for (const k of ["aditivo", "apostilamento"] as const) {
        let accepted = true;
        try { planInstrumentStatusChange(st, k); } catch (err) { if (err instanceof ContractStatusTransitionError) accepted = false; else throw err; }
        expect(e[k].eligible).toBe(accepted);
        expect(e[k].reason === null).toBe(accepted);
      }
    }
  });
  it("minuta ⇒ motivo compreensível apontando a formalização", () => {
    expect(instrumentEligibility("minuta").aditivo.reason).toMatch(/ainda está em minuta.*formalização/);
  });
});

describe("Frente C7 — curadoria cognitiva dirigida (prompt)", () => {
  it("política versionada (fingerprint muda) e regras dirigidas presentes em ETP/TR/Edital e na minuta contratual", () => {
    expect(SUBSTANTIVE_POLICY_VERSION).toBe("p11.3");
    for (const k of ["etp", "tr", "edital"] as const) {
      const t = substantiveDraftingInstructions(k).join("\n");
      expect(t).toContain("INDEPENDENTEMENTE do prazo de duração");
      expect(t).toContain("art. 92, § 3º");
      expect(t).toContain("LIQUIDAÇÃO × PAGAMENTO");
    }
    const facts = { contractNumber: "CT-SINT-01", contractor: "Fornecedor Sintético", object: "Objeto sintético", value: null, termText: "6 meses", endDate: null, originLabel: "Sintético", originProcessNumber: "", manager: "", inspector: "" };
    for (const t of [contractDraftInstructions(facts), contractAnalysisInstructions(facts)]) {
      for (const rule of TARGETED_LEGAL_ACCURACY_RULES) expect(t).toContain(rule);
    }
  });
  it("não autoriza a IA a decidir: índice não confirmado continua pendência [REVISAR]", () => {
    expect(TARGETED_LEGAL_ACCURACY_RULES.join("\n")).toContain("[REVISAR: decisão necessária — índice de reajuste]");
    expect(TARGETED_LEGAL_ACCURACY_RULES.join("\n")).toMatch(/Nunca recomende omitir o índice/);
  });
});

describe("Frente C1 — identificação explícita da minuta exportada", () => {
  it("revisão verificável ⇒ `_rN`, rótulo de revisão e identificação do conteúdo; nunca 'v1' fixo", () => {
    const l = draftExportIdentityLabels({ revision: 2, contentSha256: "ab".repeat(32) });
    expect(l).toEqual({ fileSuffix: "_r2", revisionLabel: "2 (vigente; minuta não emitida)", contentIdLabel: "abababababab" });
  });
  it("histórico não verificável ⇒ nenhum número atribuído por presunção", () => {
    const l = draftExportIdentityLabels({ revision: null, contentSha256: "cd".repeat(32) });
    expect(l.fileSuffix).toBe("");
    expect(l.revisionLabel).toMatch(/não verificável/);
  });
});
