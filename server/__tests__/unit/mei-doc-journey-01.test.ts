/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MEI-DOC-JOURNEY-01 — decisão por unidade de disputa, derivação e cláusula candidata. Puro (sem banco, rede ou IA). Limites vêm da
 * referência versionada (V2) já existente; nenhum valor é reescrito aqui além dos limiares do mandato.
 */
import { describe, expect, it } from "vitest";
import { manifestValueOn } from "../../domain/legalReference/manifestV2";
import type { ParticipationConfig } from "../../domain/institutionalTemplates/certameAuthority";
import { validateParticipation } from "../../domain/institutionalTemplates/governedSources";
import {
  MEI_EXCLUSIVE_REGIME as MEI, MEI_EXCLUSIVITY_VARIABLE, ME_EPP_EXCLUSIVE_REGIME as MEEPP, PARTICIPATION_CLAUSE_MISMATCH, RESERVED_QUOTA_REGIME,
  assessMeiParticipation, participationClauseIssues, unitsNeedingException, type MeiBasis, type ParticipationFacts,
} from "../../domain/institutionalTemplates/meiExclusivity";
import { assessLc123ForProcessItems } from "../../services/lc123ExclusivityService";
import { decidedSchedule, participationFactsFrom } from "../../services/institutionalTemplates/participationFacts";
import { MEI01_CLAUSE_TITLE, MEI01_TARGETS } from "../../services/institutionalTemplates/meiClauseCandidates";
import { MODEL_PACKAGES, distributablePackages, getModelPackageVersion, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { composeSynthetic } from "../helpers/docReadiness01Harness";

const OPEN = "Ampla participação, com os benefícios da LC nº 123/2006";
const v2 = async (l: string, d: string): Promise<any> => {
  const v = manifestValueOn(l, d);
  return v ? { status: "verificado", ...v, sourceIdentifier: v.source.identifier, sourceUrl: v.source.url } : { status: "sem_limite" };
};
const unavailable = async (): Promise<any> => ({ status: "indisponivel", reasonCode: "REFERENCE_SET_NOT_ACTIVE", reason: "referência normativa ainda não ativada" });
interface I { cents: number | null; qty?: number | null; lot?: string }
async function facts(items: I[], opts: { date?: string | null; today?: string; resolve?: typeof v2; form?: string } = {}): Promise<ParticipationFacts> {
  const date = opts.date === undefined ? "2027-02-01" : opts.date;
  const lc = await assessLc123ForProcessItems({ schedule: { dataDivulgacaoPrevista: date }, provisionalDate: opts.today ?? null,
    items: items.map((i, n) => ({ key: `k${n + 1}`, ordinal: n + 1, description: null, unitPriceCents: i.cents, quantity: i.qty === undefined ? 1 : i.qty, lotCode: i.lot ?? null })) }, opts.resolve ?? v2);
  return participationFactsFrom(items.map((i, n) => ({ key: `k${n + 1}`, lotId: i.lot ?? null, lotCode: i.lot ?? null })), [], lc);
}
const codes = (p: ParticipationConfig, f: ParticipationFacts, stored?: MeiBasis | null) => {
  const s = assessMeiParticipation(p, f, stored);
  return s.state === "BLOCKED" ? s.issues.map((i) => i.code) : s.state;
};

describe("decisão por MEI: vigência, limite e unidade de disputa", () => {
  it.each([[3_440_858, "OK"], [3_440_859, "OK"], [3_440_860, ["MEI_OVER_LIMIT"]]])("limite inclusivo em centavos: %i", async (cents, expected) => {
    expect(codes({ default: MEI }, await facts([{ cents }]))).toEqual(expected);
  });
  it.each([[13_763_435, true], [13_763_436, true], [13_763_437, false]])("limite de ME/EPP inalterado (%i): disputa aberta pede fundamento só dentro do limite", async (cents, inside) => {
    expect(unitsNeedingException({ default: OPEN }, await facts([{ cents }])).length > 0).toBe(inside);
  });
  it("sem data, com estimativa de hoje, em 2026, com referência inativa ou ano sem tabela ⇒ nunca confirma, nunca usa valor de outro ano", async () => {
    const p = { default: MEI };
    expect(codes(p, await facts([{ cents: 100 }], { date: null, today: "2027-03-01" }))).toEqual(["MEI_DATE_MISSING"]);
    expect(codes(p, await facts([{ cents: 100 }], { date: "2026-12-31" }))).toEqual(["MEI_NOT_IN_FORCE"]);
    expect(codes(p, await facts([{ cents: 100 }], { date: "2027-01-01" }))).toBe("OK");
    expect(codes(p, await facts([{ cents: 100 }], { resolve: unavailable }))).toEqual(["MEI_REFERENCE_UNAVAILABLE"]);
    expect(codes(p, await facts([{ cents: 100 }], { date: "2028-02-01" }))).toEqual(["MEI_REFERENCE_UNAVAILABLE"]);
  });
  it("sem data e sem estimativa ⇒ pede a data", async () => {
    expect(codes({ default: MEI }, await facts([{ cents: 100 }], { date: null }))).toEqual(["MEI_DATE_MISSING"]);
  });
  it("valor do item = unitário × quantidade; sem preço ou quantidade ⇒ não confirma", async () => {
    expect(codes({ default: MEI }, await facts([{ cents: 100, qty: 34_409 }]))).toEqual(["MEI_OVER_LIMIT"]);
    expect(codes({ default: MEI }, await facts([{ cents: null }]))).toEqual(["MEI_VALUE_MISSING"]);
    expect(codes({ default: MEI }, await facts([{ cents: 100, qty: null }]))).toEqual(["MEI_VALUE_MISSING"]);
  });
  it("por lote vale a soma; itens abaixo do limite não salvam o lote; lote não mistura regimes", async () => {
    const f = await facts([{ cents: 2_000_000, lot: "1" }, { cents: 2_000_000, lot: "1" }, { cents: 100, lot: "2" }]);
    expect(codes({ byLot: { "1": MEI, "2": OPEN } }, f)).toEqual(["MEI_OVER_LIMIT"]);
    expect(codes({ default: OPEN, byLot: { "2": MEI } }, f)).toBe("OK");
    expect(codes({ default: OPEN, byItem: { k1: MEI } }, f)).toEqual(["MEI_LOT_MIXED"]);
  });
  it("itens agrupados e isolados no mesmo processo ⇒ unidade ambígua ⇒ não confirma", async () => {
    expect(codes({ default: MEI }, await facts([{ cents: 100, lot: "1" }, { cents: 100 }]))).toEqual(["MEI_DISPUTE_UNDEFINED"]);
  });
  it("combinação: cada item com o próprio regime, e o item acima do limite é nomeado", async () => {
    const f = await facts([{ cents: 100 }, { cents: 9_000_000 }, { cents: 20_000_000 }]);
    expect(codes({ default: OPEN, byItem: { k1: MEI, k2: MEEPP } }, f)).toBe("OK");
    const s = assessMeiParticipation({ default: MEI }, f);
    expect(s.state === "BLOCKED" && s.issues.map((i) => i.ref)).toEqual(["k2", "k3"]);
  });
  it("ME/EPP escolhida para item que também cabia em MEI ⇒ MEI não é usada nem sugerida como decisão", async () => {
    expect(codes({ default: MEEPP }, await facts([{ cents: 100 }]))).toBe("NOT_USED");
  });
  it("mudou valor, unidade, item ou limite depois do registro ⇒ conferir de novo; só a data, com o mesmo limite, não invalida", async () => {
    const f = await facts([{ cents: 1_000 }, { cents: 2_000 }]);
    const s = assessMeiParticipation({ default: MEI }, f);
    const basis = s.state === "OK" ? s.basis : null!;
    expect(codes({ default: MEI }, f, basis)).toBe("OK");
    expect(codes({ default: MEI }, await facts([{ cents: 1_000 }, { cents: 2_000 }], { date: "2027-06-01" }), basis)).toBe("OK");
    expect(codes({ default: MEI }, await facts([{ cents: 1_001 }, { cents: 2_000 }]), basis)).toEqual(["MEI_BASIS_CHANGED"]);
    expect(codes({ default: MEI }, await facts([{ cents: 1_000 }, { cents: 2_000 }, { cents: 5 }]), basis)).toEqual(["MEI_BASIS_CHANGED"]);
    expect(codes({ default: MEI }, await facts([{ cents: 1_000, lot: "1" }, { cents: 2_000, lot: "2" }]), basis)).toEqual(["MEI_BASIS_CHANGED"]);
    expect(codes({ default: MEI }, f, { ...basis, limitCents: basis.limitCents - 1 })).toEqual(["MEI_BASIS_CHANGED"]);
    expect(codes({ default: MEI }, f, null)).toEqual(["MEI_BASIS_MISSING"]);
  });
  it("data do cronograma: só datas ISO registradas no processo", () => {
    expect(decidedSchedule({ PROCESS: { dataDivulgacaoPrevista: "01/02/2027" }, CERTAME_CONFIG: { dataAbertura: "2027-03-01" } })).toEqual({ dataDivulgacaoPrevista: null, dataSessao: "2027-03-01" });
    expect(decidedSchedule(null)).toEqual({ dataDivulgacaoPrevista: null, dataSessao: null });
  });
});

describe("registro: o cliente nunca fornece a conferência", () => {
  const basis = { unit: "item", legalDate: "2027-02-01", limitCents: 1, source: "x", units: [{ ref: "k1", valueCents: 1 }] };
  it("`meiBasis` na escrita é recusada; na leitura só a forma exata é aceita", () => {
    expect(validateParticipation({ default: MEI, meiBasis: basis }).ok).toBe(false);
    expect(validateParticipation({ default: MEI, meiBasis: basis }, "read").ok).toBe(true);
    expect(validateParticipation({ default: MEI, meiBasis: { ...basis, extra: 1 } }, "read").ok).toBe(false);
    expect(validateParticipation({ default: OPEN }, "read").ok).toBe(true);
  });
});

// ─── Modelos ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const base = (slug: string, version: string): ModelPackage => MODEL_PACKAGES.find((p) => p.slug === slug && p.provenance.sourceLogicalVersion === version)!;
const registered = MEI01_TARGETS.map((t) => [t.slug, base(t.slug, t.baseSourceLogicalVersion), getModelPackageVersion(t.modelKey, `${t.baseSourceLogicalVersion}.mei1`)!] as const);
const SCENARIO = {
  "decisao.consorcio": "veda", "decisao.formaJulgamento": "item", "decisao.inversaoFases": false, "decisao.recursosUniao": false, "decisao.protocoloAntecipado": false,
  "controle.dataDivulgacaoPrevista": "2027-02-01", "processo.dataFimRecebimentoPropostas": "2027-02-19", "processo.dataAbertura": "2027-02-20", "habilitacao.percentualGarantiaProposta": 1,
  "processo.naturezaObjeto": "bem especial", "controle.documentoDefinicaoObjeto": "Termo de Referência",
};
const compose = (p: ModelPackage, over: Record<string, unknown>) => {
  const known = new Set(p.catalog.vars.map((v) => v.name));
  return composeSynthetic(p, Object.fromEntries(Object.entries({ ...SCENARIO, ...over }).filter(([k]) => known.has(k))));
};
const text = (p: ModelPackage, over: Record<string, unknown>): string => {
  const out = compose(p, over);
  if (!out.ok) throw new Error(JSON.stringify(out.issues).slice(0, 500));
  return (out.value as any).content.text as string;
};
const NONE = { "decisao.exclusivoMeEpp": false, "decisao.cotaReservada": false, [MEI_EXCLUSIVITY_VARIABLE]: false };

describe.each(registered)("cláusula candidata — %s", (_slug, b, c) => {
  it("sem MEI, o documento é idêntico ao da versão anterior (ampla e ME/EPP); a cota reservada segue com a mesma recusa prévia", () => {
    const obra = _slug.startsWith("edital-concorrencia") ? [{ "processo.naturezaObjeto": "obra", "controle.documentoDefinicaoObjeto": "Projeto Básico" }] : [];
    for (const over of [{}, { "decisao.exclusivoMeEpp": true }, ...obra]) {
      const s = { ...NONE, ...over };
      expect(text(c, s)).toBe(text(b, s));
    }
    const cota = { ...NONE, "decisao.cotaReservada": true };
    const [now, before] = [compose(c, cota), compose(b, cota)];
    expect(now.ok).toBe(before.ok);
    if (!now.ok && !before.ok) expect(now.issues).toEqual(before.issues);
  });
  it("com MEI, entra uma cláusula numerada, com remissões resolvidas e sem identificador interno; ME/EPP e MEI convivem", () => {
    const only = text(c, { ...NONE, [MEI_EXCLUSIVITY_VARIABLE]: true });
    expect(only.split(MEI01_CLAUSE_TITLE).length).toBe(2);
    const line = only.split("\n").find((l) => l.includes(MEI01_CLAUSE_TITLE))!;
    expect(line).toMatch(/7\.\d+/);
    expect(line).toMatch(/quadro do item 1\.3 como/);
    expect(only).toMatch(/não se aplica o empate ficto do item 7\.\d+/);
    for (const internal of ["edital.item", "decisao.", "xref", "MEI-DOC-JOURNEY", "undefined"]) expect(line).not.toContain(internal);
    const both = text(c, { ...NONE, "decisao.exclusivoMeEpp": true, [MEI_EXCLUSIVITY_VARIABLE]: true });
    const withoutMei = text(c, { ...NONE, "decisao.exclusivoMeEpp": true });
    expect(both).toContain(MEI01_CLAUSE_TITLE);
    expect(both.length).toBeGreaterThan(withoutMei.length);
  });
  it("candidata nova e pendente de revisão jurídica; base intacta", () => {
    expect(c.report.astSemanticHash).not.toBe(b.report.astSemanticHash);
    expect(c.candidate).toBeTruthy();
    expect(b.catalog.vars.some((v) => v.name === MEI_EXCLUSIVITY_VARIABLE)).toBe(false);
  });
});

describe("portfólio", () => {
  it("as seis famílias de Edital têm candidata com MEI; nenhuma é distribuída; as Concorrências nascem da revisão do Anexo I condicional", () => {
    expect(distributablePackages().some((p) => p.provenance.sourceLogicalVersion.includes(".mei1"))).toBe(false);
    expect(distributablePackages().length).toBe(5);
    expect(registered.length).toBe(6);
    for (const [slug, b, c] of registered) {
      expect(c.catalog.version.length).toBeLessThanOrEqual(64);
      expect((c.provenance as any).derivedFrom.semanticHash).toBe(b.report.astSemanticHash);
      if (!slug.startsWith("edital-concorrencia")) continue;
      expect(b.provenance.sourceLogicalVersion).toBe("1.0.1-draft.dr01.port04");
      const annexes = (p: ModelPackage) => JSON.stringify((p.ast as any).root.filter((n: any) => n.t === "annex"));
      expect(annexes(c).length).toBeGreaterThan(2);
      expect(annexes(c)).toBe(annexes(b));   // Anexo I da PORT-04 intocado
    }
  });
});

describe("quadro × cláusulas", () => {
  const v = (regimes: string[], over: Record<string, unknown> = {}) => ({ ...NONE, "processo.quadroItensContratacao": regimes.map((regimeParticipacao) => ({ regimeParticipacao })), ...over });
  it("divergência entre o regime do quadro e a cláusula de ME/EPP ou cota vira pendência, com ou sem a cláusula de MEI no modelo", () => {
    expect(participationClauseIssues(v([MEEPP]))[0]).toMatchObject({ code: PARTICIPATION_CLAUSE_MISMATCH, path: "decisao.exclusivoMeEpp" });
    expect(participationClauseIssues(v([OPEN], { "decisao.cotaReservada": true }))[0]).toMatchObject({ path: "decisao.cotaReservada" });
    expect(participationClauseIssues(v([MEI]))[0]).toMatchObject({ path: MEI_EXCLUSIVITY_VARIABLE });
    expect(participationClauseIssues(v([OPEN], { [MEI_EXCLUSIVITY_VARIABLE]: true }))[0]).toMatchObject({ path: MEI_EXCLUSIVITY_VARIABLE });
    expect(participationClauseIssues(v([MEEPP, MEI, RESERVED_QUOTA_REGIME], { "decisao.exclusivoMeEpp": true, "decisao.cotaReservada": true, [MEI_EXCLUSIVITY_VARIABLE]: true }))).toEqual([]);
    const legacy = { ...v([MEEPP]) } as Record<string, unknown>; delete legacy[MEI_EXCLUSIVITY_VARIABLE];
    expect(participationClauseIssues(legacy)).toMatchObject([{ path: "decisao.exclusivoMeEpp" }]);
    expect(participationClauseIssues(v([MEEPP, OPEN], { "decisao.exclusivoMeEpp": true, "decisao.beneficioAfastado": true }))).toMatchObject([{ path: "decisao.beneficioAfastado" }]);
    expect(participationClauseIssues(v([OPEN], { "decisao.beneficioAfastado": true }))).toEqual([]);
  });
});
