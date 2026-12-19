/**
 * PROMPT 13 — testes puros da evolução da Contratação Direta: catálogo de hipóteses (arts. 74/75) e checklist contextual,
 * situação do parecer, natureza das fontes jurídicas (15.4), validação de CPF/CNPJ do contratado, nome do anexo.
 */
import { describe, expect, it } from "vitest";
import {
  DIRECT_LEGAL_HYPOTHESES, LEGACY_COMBINED_INEXIGIBILITY_ITEM, art72BaseChecklist, contextualChecklist, findHypothesis, hypothesesFor, planChecklistSync,
} from "../../domain/directLegalBasisCatalog";
import { ACTIVE_REQUEST_STATUSES, DIRECT_LEGAL_OPINION_LABELS, directLegalOpinionState } from "../../domain/directLegalOpinionTracking";
import { citationWithNature, legalSourceNatureOf } from "../../domain/officialCorpus/legalSourceNature";
import { renderContextBlock, type CopilotContext } from "../../services/copilotContextEngineService";
import { normalizeContractorDocument } from "../../services/directProcurementService";
import { requiredDocumentFileName } from "../../domain/requiredDocumentEvidence";

describe("P13 / Frente B — catálogo de hipóteses de contratação direta", () => {
  it("separa hipóteses por tipo e todas têm requisitos e descrição", () => {
    expect(hypothesesFor("dispensa").every((h) => h.article === 75)).toBe(true);
    expect(hypothesesFor("inexigibilidade").every((h) => h.article === 74)).toBe(true);
    for (const h of DIRECT_LEGAL_HYPOTHESES) {
      expect(h.description.length, h.id).toBeGreaterThan(20);
      expect(h.requirements.length, h.id).toBeGreaterThan(0);
    }
    expect(new Set(DIRECT_LEGAL_HYPOTHESES.map((h) => h.id)).size).toBe(DIRECT_LEGAL_HYPOTHESES.length);
  });

  it("limites de valor NÃO são fixados: só art. 75, I/II têm localizador governado", () => {
    const withLimit = DIRECT_LEGAL_HYPOTHESES.filter((h) => h.canonicalLocator).map((h) => h.id).sort();
    expect(withLimit).toEqual(["art75-I", "art75-II"]);
    expect(JSON.stringify(DIRECT_LEGAL_HYPOTHESES)).not.toMatch(/R\$\s?\d/);
  });

  it.each([
    ["inexigibilidade", "Art. 74, III, f", "art74-III-f"],
    ["inexigibilidade", "art. 74, inciso III, alínea 'c'", "art74-III-c"],
    ["inexigibilidade", "Artigo 74 I", "art74-I"],
    ["dispensa", "Art. 75, II", "art75-II"],
    ["dispensa", "art 75 viii", "art75-VIII"],
  ])("reconhece %s / %s", (type, text, id) => {
    expect(findHypothesis(type, text)?.id).toBe(id);
  });

  it.each([
    // Auditoria P13 (P1) — conjunção "e" e "c/c" não são alínea; o inciso é reconhecido mesmo com texto adicional.
    ["inexigibilidade", "Art. 74, III e § 3º", null],
    ["dispensa", "Art. 75, II e § 1º", "art75-II"],
    ["dispensa", "Art. 75, II c/c art. 182", "art75-II"],
    ["inexigibilidade", "Art. 74, III alínea e", "art74-III-e"],
    ["inexigibilidade", "art 74 iii, e", "art74-III-e"],
  ])("não confunde conjunção com alínea: %s / %s", (type, text, id) => {
    expect(findHypothesis(type, text)?.id ?? null).toBe(id);
  });

  it("texto livre/antigo não reconhecido ⇒ null; tipo incompatível ⇒ null; alínea inexistente ⇒ null", () => {
    expect(findHypothesis("dispensa", "conforme parecer")).toBeNull();
    expect(findHypothesis("dispensa", "Art. 74, I")).toBeNull();
    expect(findHypothesis("inexigibilidade", "Art. 74, III, z")).toBeNull();
    expect(findHypothesis("inexigibilidade", "")).toBeNull();
  });

  it("checklist contextual = base do art. 72 + requisitos da hipótese, sem duplicar", () => {
    const base = art72BaseChecklist("inexigibilidade");
    const ctx = contextualChecklist("inexigibilidade", "Art. 74, III, f");
    expect(ctx.slice(0, base.length)).toEqual(base);
    expect(ctx).toContain("Comprovação da notória especialização do profissional ou da empresa (art. 74, § 3º)");
    expect(ctx).toContain("Conteúdo programático e características do curso");
    expect(new Set(ctx).size).toBe(ctx.length);
    // Sem hipótese ⇒ só a base (compatível com fundamentos livres antigos).
    expect(contextualChecklist("dispensa", "texto livre")).toEqual(art72BaseChecklist("dispensa"));
    // Nomes legados preservados (sincronização aditiva não duplica itens de processos existentes).
    expect(art72BaseChecklist("dispensa")).toEqual(expect.arrayContaining(["Documento de Formalização da Demanda (DFD)", "Pesquisa de preços", "Autorização da autoridade competente"]));
    expect(art72BaseChecklist("inexigibilidade")).not.toContain("Pesquisa de preços");
  });
});

describe("P13 — sincronização do checklist ao trocar o fundamento (auditoria P1)", () => {
  const items = (names: string[], required = true) => names.map((name) => ({ name, required }));
  it("itens da hipótese ANTERIOR passam a opcionais (nunca apagados); voltam a exigidos se a hipótese voltar", () => {
    const after74I = contextualChecklist("inexigibilidade", "Art. 74, I");
    const plan = planChecklistSync(items(after74I), "inexigibilidade", "Art. 74, III, c");
    expect(plan.makeOptional).toEqual(expect.arrayContaining(["Vedação de preferência por marca específica (art. 74, § 1º)"]));
    expect(plan.makeOptional).not.toContain("Comprovação de inviabilidade de competição"); // comum às duas hipóteses
    expect(plan.makeOptional).not.toContain("Justificativa da Contratação"); // base do art. 72 nunca muda
    expect(plan.add).toContain("Comprovação da notória especialização do profissional ou da empresa (art. 74, § 3º)");
    const back = planChecklistSync(after74I.map((n) => ({ name: n, required: !plan.makeOptional.includes(n) })), "inexigibilidade", "Art. 74, I");
    expect(back.makeRequired).toEqual(expect.arrayContaining(plan.makeOptional));
  });
  it("item combinado LEGADO vira opcional quando há hipótese reconhecida; itens do órgão ficam intactos", () => {
    const plan = planChecklistSync(items([LEGACY_COMBINED_INEXIGIBILITY_ITEM, "Item criado pelo órgão"]), "inexigibilidade", "Art. 74, III, f");
    expect(plan.makeOptional).toEqual([LEGACY_COMBINED_INEXIGIBILITY_ITEM]);
    const free = planChecklistSync(items([LEGACY_COMBINED_INEXIGIBILITY_ITEM]), "inexigibilidade", "texto livre");
    expect(free.makeOptional).toEqual([]);
  });
  it("idempotente: checklist já sincronizado ⇒ plano vazio", () => {
    const plan = planChecklistSync(items(contextualChecklist("dispensa", "Art. 75, II")), "dispensa", "Art. 75, II");
    expect(plan).toEqual({ add: [], makeOptional: [], makeRequired: [] });
  });
});

describe("P13 / Frente F — situação do parecer jurídico", () => {
  it("mapeia o status da solicitação e só o parecer GOVERNADO libera", () => {
    expect(directLegalOpinionState(null, false)).toBe("nao_solicitado");
    expect(directLegalOpinionState("PENDING", false)).toBe("encaminhado");
    expect(directLegalOpinionState("IN_PROGRESS", false)).toBe("em_analise");
    expect(directLegalOpinionState("WAITING_INFORMATION", false)).toBe("aguardando_complementacao");
    expect(directLegalOpinionState("COMPLETED", false)).toBe("resposta_sem_parecer_governado");
    expect(directLegalOpinionState("COMPLETED", true)).toBe("parecer_disponivel");
    expect(directLegalOpinionState("RETURNED", false)).toBe("devolvido");
    for (const s of ["NEW", "PENDING", "RECEIVED", "IN_PROGRESS", "WAITING_INFORMATION"]) expect(ACTIVE_REQUEST_STATUSES.has(s)).toBe(true);
    for (const s of ["COMPLETED", "RETURNED", "ARCHIVED"]) expect(ACTIVE_REQUEST_STATUSES.has(s)).toBe(false);
    expect(Object.values(DIRECT_LEGAL_OPINION_LABELS).every((l) => l.length > 5)).toBe(true);
  });
});

describe("P13 / 15.4 — natureza das fontes jurídicas", () => {
  it("só 'mandatory' é norma; desconhecido ⇒ referência (fail-safe)", () => {
    expect(legalSourceNatureOf("mandatory").nature).toBe("norma");
    expect(legalSourceNatureOf("mandatory").binding).toBe(true);
    expect(legalSourceNatureOf("prejulgado_tce").binding).toBe(false);
    expect(legalSourceNatureOf("orientacao").nature).toBe("orientacao");
    expect(legalSourceNatureOf("???").nature).toBe("referencia");
    expect(legalSourceNatureOf(null).binding).toBe(false);
    expect(citationWithNature("Lei 14.133/2021, art. 75", "mandatory")).toBe("Lei 14.133/2021, art. 75");
    expect(citationWithNature("Manual TCU", "orientacao")).toMatch(/não vinculante/);
  });

  it("o bloco de contexto da IA agrupa por natureza e nunca apresenta orientação como norma", () => {
    const ev = (id: string, nature: "norma" | "prejulgado_tce" | "orientacao") => ({
      id, content: `trecho ${id}`, source: `fonte-${id}`, relevance: 1, kind: "legal", evidenceClass: "norma_oficial" as const, sourceNature: nature,
    });
    const ctx = {
      id: "c", organizationId: 1, copilotType: "juridico", query: "q", legalRefs: [], graphNodeIds: [], correlationId: "x", createdAt: "",
      evidences: [ev("o1", "orientacao"), ev("n1", "norma"), ev("p1", "prejulgado_tce")],
    } as unknown as CopilotContext;
    const out = renderContextBlock(ctx);
    const iNorma = out.indexOf("### Normas");
    const iPrej = out.indexOf("### Prejulgados");
    const iOri = out.indexOf("### Orientações");
    expect(iNorma).toBeGreaterThan(-1);
    expect(iNorma).toBeLessThan(iPrej);
    expect(iPrej).toBeLessThan(iOri);
    expect(out.indexOf("trecho n1")).toBeLessThan(iPrej);
    expect(out.indexOf("trecho o1")).toBeGreaterThan(iOri);
    expect(out).toMatch(/apenas como apoio interpretativo/);
  });
});

describe("P13 / Frente D — documento do contratado e anexos", () => {
  it("valida CNPJ/CPF pelos dígitos verificadores e formata", () => {
    expect(normalizeContractorDocument("")).toEqual({ ok: true, value: null });
    expect(normalizeContractorDocument("11.222.333/0001-81")).toEqual({ ok: true, value: "11.222.333/0001-81" });
    expect(normalizeContractorDocument("11222333000182").ok).toBe(false);
    expect(normalizeContractorDocument("529.982.247-25")).toEqual({ ok: true, value: "529.982.247-25" });
    expect(normalizeContractorDocument("52998224724").ok).toBe(false);
    expect(normalizeContractorDocument("111.111.111-11").ok).toBe(false);
    expect(normalizeContractorDocument("123").ok).toBe(false);
  });

  it("nome do arquivo derivado da chave emitida pelo servidor", () => {
    expect(requiredDocumentFileName("contratacao_direta/ws-1/1733300000000-certidao_fgts.pdf")).toBe("certidao_fgts.pdf");
    expect(requiredDocumentFileName("s3://anexo")).toBeNull();
    expect(requiredDocumentFileName("")).toBeNull();
  });
});
