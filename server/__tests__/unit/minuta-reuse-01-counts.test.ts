/**
 * MINUTA-REUSE-01 — contagens de aceitação sobre a MESMA massa sintética, pelo motor real. Os totais são ocorrências no texto, não economia de tempo.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { describe, expect, it } from "vitest";
import { labelOfVariable } from "../../domain/institutionalTemplates/progressiveDraft";
import { authorityEntryOf, isDefaultEligible } from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import { buildProcessReview, REVIEW_DOCUMENTS, type ReviewDocument } from "../../domain/processReview";
import { trParamValueFromText } from "../../services/authoring/contextProposalService";
import { composeSynthetic, countOccurrences, EMPTY_PROCESS, packageOf, PROPOSALS, reviewMarks, variableOf } from "../helpers/minutaReuseHarness";

const UNIT = "processo.secretariaRequisitante";
const ITEMS = "processo.quadroItensContratacao";
const reviewOf = (values: Readonly<Record<string, unknown>> = EMPTY_PROCESS) => buildProcessReview(REVIEW_DOCUMENTS.map((kind) => ({
  kind, markers: composeSynthetic(kind, values).draftMarkers ?? [], recovered: [],
  describe: (key) => ({ label: labelOfVariable(variableOf(kind, key), key), value: null, origin: null, action: null }),
})));

/** Destino canônico de cada proposta, pela MESMA matriz que as rotas usam; quadro de itens e trechos sem campo ficam de fora. */
function applicable(kinds: readonly ReviewDocument[]): { typed: Record<string, unknown>; before: Record<string, unknown> } {
  const typed: Record<string, unknown> = {}, before: Record<string, unknown> = {};
  for (const kind of kinds) for (const p of PROPOSALS[kind]) {
    const def = variableOf(kind, p.name);
    const entry = authorityEntryOf(p.name)?.entry;
    if (!def || p.name === ITEMS || p.name in typed) continue;
    if (entry !== undefined && entry !== "REQUESTING_UNIT" && entry !== "TR_SECTION") continue;
    // Quadro: a pessoa monta as linhas; aqui, uma linha sintética por quadro.
    typed[p.name] = def.type === "table" ? [Object.fromEntries((def.columns ?? []).map((c) => [c.key, "linha sintética"]))]
      : entry === "TR_SECTION" ? trParamValueFromText(def, p.value) : p.value;
    if (entry === undefined && def.type !== "table" && kind !== "pesquisa_precos") before[p.name] = p.value;
  }
  return { typed, before };
}

describe("MINUTA-REUSE-01 — contagens com a mesma massa", () => {
  it("critério 1: processo sem registros mantém 292 ocorrências, nos mesmos documentos", () => {
    expect(countOccurrences()).toEqual({ dfd: 21, etp: 45, pesquisa_precos: 31, tr: 59, edital: 136, total: 292 });
  });

  it("critério 2: registrar a unidade requisitante uma vez elimina exatamente cinco, uma em cada documento", () => {
    expect(countOccurrences({ ...EMPTY_PROCESS, [UNIT]: "Unidade Sintética de Teste" })).toEqual({ dfd: 20, etp: 44, pesquisa_precos: 30, tr: 58, edital: 135, total: 287 });
  });

  it("critério 3: propostas com destino, registradas uma vez, deixam no máximo 244 ocorrências (261 antes); o quadro de itens não entra", () => {
    const { typed, before } = applicable(["dfd", "etp", "pesquisa_precos", "tr"]);
    expect(typed).not.toHaveProperty(ITEMS);
    expect(Object.keys(typed)).toEqual(expect.arrayContaining(["contratacao.formaFornecimento", "contratacao.localEntrega", "contratacao.prazoExecucao", "etp.mapaRiscos", "etp.quadroAlternativas", "pesquisaPrecos.analiseEscalaLocal", UNIT]));
    expect(countOccurrences({ ...EMPTY_PROCESS, ...before }).total).toBe(261);
    const after = countOccurrences({ ...EMPTY_PROCESS, ...typed });
    expect(after.total).toBeLessThanOrEqual(244);
    expect(after).toMatchObject({ total: 244 });
    // O quadro de itens continua pendente nos documentos: nada foi escondido.
    for (const kind of ["etp", "tr", "edital"] as const) expect(composeSynthetic(kind, { ...EMPTY_PROCESS, ...typed }).draftMarkers?.some((m) => m.key === ITEMS)).toBe(true);
  });

  it("critério 3: forma, local e prazo de entrega registrados no processo alcançam o TR e o Edital", () => {
    const base = countOccurrences();
    for (const [name, value] of [["contratacao.formaFornecimento", "entrega única"], ["contratacao.localEntrega", "Almoxarifado sintético"], ["contratacao.prazoExecucao", { amount: 15, unit: "day" }]] as const) {
      const now = countOccurrences({ ...EMPTY_PROCESS, [name]: value });
      expect({ name, tr: base.tr - now.tr, edital: base.edital - now.edital, total: base.total - now.total }).toEqual({ name, tr: 1, edital: 2, total: 3 });
    }
  });

  it("critério 5: 156 informações para 292 ocorrências; toda ocorrência do texto tem dona e documento", () => {
    const review = reviewOf();
    expect(review.summary).toMatchObject({ information: 156, occurrences: 292 });
    for (const kind of REVIEW_DOCUMENTS) {
      const inText = reviewMarks(composeSynthetic(kind).content.text).length;
      expect(review.rows.reduce((n, r) => n + (r.documents.find((d) => d.kind === kind)?.occurrences ?? 0), 0)).toBe(inText);
    }
    expect(review.rows.find((r) => r.key === UNIT)?.documents).toHaveLength(5);
    expect(new Set(review.rows.map((r) => r.key)).size).toBe(review.rows.length);
  });

  it("critério 5: nome, cargo e contato da mesma pessoa são informações distintas", () => {
    const keys = reviewOf().rows.map((r) => r.key).filter((k) => k.startsWith("dfd.responsavel"));
    expect(keys).toEqual(expect.arrayContaining(["dfd.responsavelNome", "dfd.responsavelCargo", "dfd.responsavelContato"]));
  });

  it("critério 5: registrar um dado retira só a linha dele", () => {
    const before = new Set(reviewOf().rows.map((r) => r.key));
    const after = new Set(reviewOf({ ...EMPTY_PROCESS, [UNIT]: "Unidade Sintética de Teste" }).rows.map((r) => r.key));
    expect([...before].filter((k) => !after.has(k))).toEqual([UNIT]);
    expect([...after].filter((k) => !before.has(k))).toEqual([]);
  });

  it("critério 4: CNPJ e sítio malformados no cadastro não derrubam a minuta; viram pendência com a correção indicada", () => {
    for (const kind of REVIEW_DOCUMENTS) {
      const doc = composeSynthetic(kind, { ...EMPTY_PROCESS, "instituicao.municipioCnpj": "11.222.333/0001-82", "instituicao.municipioSite": "municipio.exemplo" });
      const invalid = (doc.draftMarkers ?? []).filter((m) => m.kind === "CADASTRO_INVALIDO").map((m) => m.key);
      expect([...new Set(invalid)].every((k) => k === "instituicao.municipioCnpj" || k === "instituicao.municipioSite")).toBe(true);
      expect(doc.content.text).not.toContain("0001-82");
      if (packageOf(kind).catalog.version.startsWith("edital")) {
        expect(invalid.length).toBeGreaterThan(0);
        expect([...(doc.draftGaps?.invalidRegistry ?? [])].sort()).toEqual(["instituicao.municipioCnpj", "instituicao.municipioSite"]);
      }
    }
  });

  it("os quatro padrões do mandato são elegíveis no Perfil", () => {
    for (const n of ["julgamento.modoDisputa", "processo.horarioAbertura", "julgamento.prazoValidadeProposta", "julgamento.parametroExequibilidade"]) expect(isDefaultEligible(n)).toBe(true);
  });
});
