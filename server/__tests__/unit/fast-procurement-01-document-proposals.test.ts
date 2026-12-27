/** LICIGOV-FAST-PROCUREMENT-01 — contrato comum das propostas (ETP/TR), reaproveitamento de texto registrado e linhagem dos parâmetros. Puro. */
import { describe, expect, it } from "vitest";
import { interpretProposals, proposalModeOf } from "../../domain/dfdFieldProposalContract";
import {
  DOCUMENT_PROPOSAL_KINDS, DOCUMENT_PROPOSAL_PROFILES, ETP_PROPOSAL_POLICY, REGISTERED_TEXT_REUSE, TR_PROPOSAL_POLICY, divergentRegisteredTexts, registeredTextFor,
} from "../../domain/documentFieldProposals";
import { MODEL_PACKAGES, getModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { encodeTrParamValue, resolveTrParams, trParamsDigest, trParamsLedgerDigest } from "../../domain/trStructuredParams";
import { trSectionVariables } from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { factValueHash, type FactAssertion } from "../../domain/canonicalProcurementContext";

const field = (name: string, type = "text") => ({ name, label: name, type });
const run = (policy: typeof ETP_PROPOSAL_POLICY, list: Array<{ campo: string; valor: string; evidencia: string }>, source: string | null, facts = "") =>
  interpretProposals(list, { pending: list.map((x) => field(x.campo)), registered: [], source, facts, policy });

describe("política por documento", () => {
  it("decisão de mérito nunca recebe valor; campo fora da política é decisão humana", () => {
    for (const [policy, names] of [
      [ETP_PROPOSAL_POLICY, ["decisao.etpConclusao", "decisao.etpParcelamento", "etp.justificativaSolucaoEscolhida", "etp.fundamentosConclusao"]],
      [TR_PROPOSAL_POLICY, ["julgamento.formaSelecaoFornecedor", "julgamento.justificativaCriterioJulgamento", "decisao.fundamentacaoEtp", "campo.inexistente", "constructor"]],
    ] as const) for (const n of names) expect(proposalModeOf(n, policy), n).toBe("human");
    const src = "A solução escolhida é a compra direta de material, conforme conclusão do estudo.";
    const r = run(ETP_PROPOSAL_POLICY, [{ campo: "etp.justificativaSolucaoEscolhida", valor: "compra direta de material", evidencia: src }], src);
    expect(r.proposals).toEqual([]);
    expect(r.gaps.map((g) => g.name)).toContain("etp.justificativaSolucaoEscolhida");
  });
  it("redação sem evidência, com número novo ou só com dado do processo onde se exige documento é descartada", () => {
    const facts = "Justificativa da necessidade (DFD): O estoque atual não cobre as atividades das escolas municipais.";
    const ev = "O estoque atual não cobre as atividades das escolas municipais";
    const names = (l: Parameters<typeof run>[1], src: string | null = null) => run(ETP_PROPOSAL_POLICY, l, src, facts).proposals.map((p) => p.name);
    expect(names([{ campo: "etp.situacaoAtual", valor: "O estoque atual não cobre as atividades das escolas.", evidencia: ev }])).toEqual(["etp.situacaoAtual"]);
    expect(names([{ campo: "etp.situacaoAtual", valor: "O estoque atual não cobre as atividades das escolas.", evidencia: "trecho que não existe na fonte" }])).toEqual([]);
    expect(names([{ campo: "etp.situacaoAtual", valor: "O estoque cobre 30 dias das atividades das escolas.", evidencia: ev }])).toEqual([]);
    expect(names([{ campo: "etp.requisitosContratacao", valor: "O material deve atender às atividades das escolas.", evidencia: ev }])).toEqual([]);
  });
  it("especificação do TR é só cópia literal: marca ou exigência acrescentada é descartada", () => {
    const src = "Especificação: papel sulfite branco, formato A4, gramatura de 75 g/m², embalagem com 500 folhas.";
    const go = (valor: string) => run(TR_PROPOSAL_POLICY, [{ campo: "tr.especificacaoTecnicaDetalhada", valor, evidencia: src }], src).proposals.map((p) => p.value);
    expect(go("papel sulfite branco, formato A4, gramatura de 75 g/m²")).toHaveLength(1);
    expect(go("papel sulfite branco da marca Sintética, formato A4, gramatura de 75 g/m²")).toEqual([]);
  });
  it("todo campo das políticas e dos pares de reaproveitamento existe no catálogo do documento", () => {
    const vars = (key: string) => new Set(getModelPackage(key)!.catalog.vars.map((v) => v.name));
    const etp = vars("ETP_ESTUDO_TECNICO_PRELIMINAR"), tr = vars("TR_TERMO_REFERENCIA_BENS_SERVICOS"), dfd = vars("DFD_FORMALIZACAO_DEMANDA");
    for (const n of Object.keys(ETP_PROPOSAL_POLICY)) expect(etp.has(n), n).toBe(true);
    for (const n of Object.keys(TR_PROPOSAL_POLICY)) expect(tr.has(n), n).toBe(true);
    for (const [to, { path }] of Object.entries(REGISTERED_TEXT_REUSE)) {
      expect((to.startsWith("tr.") ? tr : etp).has(to), to).toBe(true);
      expect((path.startsWith("dfd.") ? dfd : etp).has(path), path).toBe(true);
    }
    expect(DOCUMENT_PROPOSAL_KINDS.map((k) => DOCUMENT_PROPOSAL_PROFILES[k].contractVersion)).toHaveLength(new Set(DOCUMENT_PROPOSAL_KINDS.map((k) => DOCUMENT_PROPOSAL_PROFILES[k].contractVersion)).size);
  });
});

describe("texto já registrado", () => {
  it("oferece só texto real, sem pendência; mostra diferença apenas quando os dois existem e diferem", () => {
    expect(registeredTextFor("etp.descricaoNecessidade", { "dfd.justificativaNecessidade": " Texto. " })).toEqual({ value: "Texto.", from: "justificativa da necessidade, no DFD" });
    for (const v of ["", "  ", "[REVISAR: informar]", 7, null]) expect(registeredTextFor("etp.descricaoNecessidade", { "dfd.justificativaNecessidade": v })).toBeNull();
    expect(registeredTextFor("etp.descricaoSolucao", { "dfd.justificativaNecessidade": "x" })).toBeNull();
    expect(registeredTextFor("toString", {})).toBeNull();
    const s = (own: unknown, src: unknown) => divergentRegisteredTexts({ "etp.descricaoNecessidade": own, "dfd.justificativaNecessidade": src });
    expect(s("A  b", "A b")).toEqual([]);
    expect(s(undefined, "A")).toEqual([]);
    expect(s("A", undefined)).toEqual([]);
    expect(s("A", "B")).toEqual(["etp.descricaoNecessidade"]);
    // Detalhar no TR o que o ETP exige é o esperado: não é tratado como diferença.
    expect(divergentRegisteredTexts({ "tr.especificacaoTecnicaDetalhada": "Papel A4 75 g/m²", "etp.requisitosContratacao": "Material novo" })).toEqual([]);
    expect(divergentRegisteredTexts(undefined)).toEqual([]);
  });
});

describe("linhagem dos parâmetros do TR", () => {
  const fact = (name: string, value: string, over: Partial<FactAssertion> = {}): FactAssertion => ({
    path: `tr.param.${name}`, value, sourceType: "tr", sourceId: "p", sourceVersion: "v1", status: "confirmed", actorUserId: 1, createdAt: "2026-12-01T00:00:00Z", basisValueHash: null, id: 1, valueHash: factValueHash(value), ...over,
  } as FactAssertion);
  const edital = MODEL_PACKAGES[0];
  it("sem parâmetro confirmado não há marcador; valor diferente muda o digest; fato de outro assunto não conta", () => {
    expect(trParamsLedgerDigest([])).toBeNull();
    expect(trParamsLedgerDigest([{ ...fact("x", "1"), path: "process.object" } as FactAssertion])).toBeNull();
    const a = trParamsLedgerDigest([fact("contratacao.localEntrega", "Rua A")]);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(trParamsLedgerDigest([fact("contratacao.localEntrega", "Rua B")])).not.toBe(a);
    expect(trParamsLedgerDigest([fact("contratacao.localEntrega", "Rua A"), { ...fact("x", "1"), path: "process.object" } as FactAssertion])).toBe(a);
  });
  it("parâmetro do TR tem o mesmo tipo e as mesmas opções no Edital (o que se confirma sem modelo de Edital continua válido depois)", () => {
    const tr = (getModelPackage("TR_TERMO_REFERENCIA_BENS_SERVICOS")!.catalog as VariableCatalog2).vars;
    const names = new Set(trSectionVariables(tr));
    for (const m of MODEL_PACKAGES.filter((x) => x.modelKey.startsWith("EDITAL_"))) {
      const byName = new Map((m.catalog as VariableCatalog2).vars.map((v) => [v.name, v]));
      for (const v of tr.filter((x) => names.has(x.name))) {
        const e = byName.get(v.name);
        expect([m.modelKey, v.name, e?.type, e?.enumValues ?? null]).toEqual([m.modelKey, v.name, v.type, v.enumValues ?? null]);
      }
    }
  });
  it("é o mesmo digest que o Edital calcula pelo próprio catálogo", () => {
    const def = (edital.catalog as VariableCatalog2).vars.find((v) => v.name === "contratacao.localEntrega")!;
    const facts = [fact(def.name, (encodeTrParamValue(def, "Rua A") as { encoded: string }).encoded)];
    expect(trParamsLedgerDigest(facts)).toBe(trParamsDigest(resolveTrParams((edital.catalog as VariableCatalog2).vars, facts)));
  });
});
