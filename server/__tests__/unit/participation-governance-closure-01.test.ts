/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PARTICIPATION-GOVERNANCE-CLOSURE-01 — decisão única em Itens: limites ao centavo, o que pede nova conferência, registro antigo e derivação das
 * cláusulas. Puro (sem banco, rede ou IA). Limites vêm da referência versionada; nada é reescrito aqui além dos limiares do mandato.
 */
import { describe, expect, it } from "vitest";
import { manifestValueOn } from "../../domain/legalReference/manifestV2";
import { ALWAYS_DERIVED, type ParticipationConfig } from "../../domain/institutionalTemplates/certameAuthority";
import { validateGovernedPayload, validateGovernedSection } from "../../domain/institutionalTemplates/governedSources";
import { MEI_EXCLUSIVE_REGIME as MEI, ME_EPP_EXCLUSIVE_REGIME as MEEPP, RESERVED_QUOTA_REGIME as COTA, type ParticipationFacts } from "../../domain/institutionalTemplates/meiExclusivity";
import {
  PARTICIPATION_CHECK_PATH, buildParticipationCheck, meEppScopeText, readParticipationCheck, reviewParticipation, unitsOverMeEppLimit,
  type LegacyParticipationMarks, type ParticipationCheck,
} from "../../domain/institutionalTemplates/participationGovernance";
import { assessLc123ForProcessItems } from "../../services/lc123ExclusivityService";
import { buildContextReuse } from "../../services/institutionalTemplates/editalContextReuse";
import { MODEL_PACKAGES, getModelPackageVersion } from "../../services/institutionalTemplates/modelPackages";
import { participationFactsFrom } from "../../services/institutionalTemplates/participationFacts";

const OPEN = "Ampla participação, com os benefícios da LC nº 123/2006";
const WHY = "Fundamento sintético do art. 49 para o teste.";
const v2 = async (l: string, d: string): Promise<any> => {
  const v = manifestValueOn(l, d);
  return v ? { status: "verificado", ...v, sourceIdentifier: v.source.identifier, sourceUrl: v.source.url } : { status: "sem_limite" };
};
const inactive = async (): Promise<any> => ({ status: "indisponivel", reasonCode: "REFERENCE_SET_NOT_ACTIVE", reason: "referência normativa ainda não ativada" });
const otherAct = async (l: string, d: string): Promise<any> => ({ ...(await v2(l, d)), sourceIdentifier: "Ato sintético posterior" });
interface I { cents: number | null; qty?: number | null; lot?: string }
async function facts(items: I[], opts: { date?: string | null; resolve?: typeof v2 } = {}): Promise<ParticipationFacts> {
  const lc = await assessLc123ForProcessItems({ schedule: { dataDivulgacaoPrevista: opts.date === undefined ? "2027-02-01" : opts.date },
    items: items.map((i, n) => ({ key: `k${n + 1}`, ordinal: n + 1, description: null, unitPriceCents: i.cents, quantity: i.qty === undefined ? 1 : i.qty, lotCode: i.lot ?? null })) }, opts.resolve ?? v2);
  return participationFactsFrom(items.map((i, n) => ({ key: `k${n + 1}`, lotId: i.lot ?? null, lotCode: i.lot ?? null })), [], lc);
}
const issues = (p: ParticipationConfig, f: ParticipationFacts, check: ParticipationCheck | null = null, legacy: LegacyParticipationMarks = {}) => reviewParticipation(p, f, check, legacy).blocking.map((i) => `${i.code}${i.ref ? `:${i.ref}` : ""}`);
const LIMIT = 13_763_436;

describe("limites de ME/EPP por unidade de disputa", () => {
  it.each([[LIMIT - 1, 0], [LIMIT, 0], [LIMIT + 1, 1]])("exclusividade inclusiva em centavos: %i", async (cents, over) => {
    const f = await facts([{ cents }]);
    expect(unitsOverMeEppLimit({ default: MEEPP }, f)).toHaveLength(over);
    expect(issues({ default: MEEPP }, f)).toEqual(over ? ["PARTICIPATION_OVER_LIMIT:k1"] : []);
    // A mesma régua, do outro lado: aberta dentro do limite é exceção do art. 49.
    expect(issues({ default: OPEN }, f)).toEqual(over ? [] : ["PARTICIPATION_EXCEPTION_UNJUSTIFIED:k1"]);
  });
  it("31/12/2026 usa o limite do texto anterior; 01/01/2027, o novo; 2028 sem tabela e referência em rascunho não confirmam nem usam valor de outro ano", async () => {
    const at = async (date: string, cents: number, resolve = v2) => issues({ default: MEEPP }, await facts([{ cents }], { date, resolve }));
    expect(await at("2026-12-31", 8_000_000)).toEqual([]);
    expect(await at("2026-12-31", 8_000_001)).toEqual(["PARTICIPATION_OVER_LIMIT:k1"]);
    expect(await at("2027-01-01", 8_000_001)).toEqual([]);
    expect(await at("2028-02-01", 100)).toEqual(["PARTICIPATION_LIMIT_UNVERIFIED:k1"]);
    expect(await at("2027-02-01", 100, inactive)).toEqual(["PARTICIPATION_LIMIT_UNVERIFIED:k1"]);
  });
  it("sem data, sem valor ou com quantidade que não fecha em centavos: exclusividade fica pendente; disputa aberta só recebe aviso", async () => {
    expect(issues({ default: MEEPP }, await facts([{ cents: 100 }], { date: null }))).toEqual(["PARTICIPATION_LIMIT_UNVERIFIED"]);
    expect(issues({ default: OPEN }, await facts([{ cents: 100 }], { date: null }))).toEqual([]);
    for (const item of [{ cents: null }, { cents: 100, qty: null }, { cents: 1, qty: 0.3333 }]) {   // quantidade do processo tem até 3 casas
      const f = await facts([item]);
      if (f.itemAssessments[0].valueCents !== null) throw new Error(`esperava valor não verificável: ${JSON.stringify(item)} ${f.itemAssessments[0].valueCents}`);
      expect(issues({ default: MEEPP }, f)).toEqual(["PARTICIPATION_LIMIT_UNVERIFIED:k1"]);
      const open = reviewParticipation({ default: OPEN }, f, null);
      expect([open.blocking.length, open.warnings.length]).toEqual([0, 1]);
    }
  });
  it("por lote vale a soma do lote inteiro e um regime só", async () => {
    const f = await facts([{ cents: LIMIT - 1, lot: "1" }, { cents: 1, lot: "1" }, { cents: 100, lot: "2" }]);
    expect(issues({ default: MEEPP }, f)).toEqual([]);
    expect(issues({ default: MEEPP }, await facts([{ cents: LIMIT, lot: "1" }, { cents: 1, lot: "1" }]))).toEqual(["PARTICIPATION_OVER_LIMIT:1"]);
    expect(issues({ default: MEEPP, byItem: { k1: COTA } }, f)).toEqual(["PARTICIPATION_LOT_MIXED:1"]);
    expect(issues({ default: MEEPP }, await facts([{ cents: 1, lot: "1" }, { cents: null, lot: "1" }]))).toEqual(["PARTICIPATION_LIMIT_UNVERIFIED:1"]);
  });
  it("cota reservada dentro do limite também é exceção; MEI e ausência de regime ficam com a conferência própria", async () => {
    const f = await facts([{ cents: 100 }]);
    expect(issues({ default: COTA }, f)).toEqual(["PARTICIPATION_EXCEPTION_UNJUSTIFIED:k1"]);
    expect(issues({ default: MEI }, f)).toEqual([]);
    expect(issues({}, f)).toEqual([]);
    expect(reviewParticipation(null, f, null)).toEqual({ blocking: [], warnings: [] });
  });
});

describe("o que pede nova conferência", () => {
  const record = (p: ParticipationConfig, f: ParticipationFacts, why: string | null = null) => buildParticipationCheck(p, f, why);
  it("ampla acima do limite: mudar o valor não incomoda; ao cair para dentro do limite, pede o fundamento; registrado, vale", async () => {
    const p = { default: OPEN };
    const check = record(p, await facts([{ cents: LIMIT + 500 }]));
    expect(check.units).toEqual([]);
    expect(issues(p, await facts([{ cents: LIMIT + 90_000 }]), check)).toEqual([]);
    const eligible = await facts([{ cents: LIMIT }]);
    expect(issues(p, eligible, check)).toEqual(["PARTICIPATION_EXCEPTION_UNJUSTIFIED:k1"]);
    expect(issues(p, eligible, record(p, eligible, WHY))).toEqual([]);
    expect(issues(p, eligible, record(p, eligible, "curto"))).toEqual(["PARTICIPATION_EXCEPTION_UNJUSTIFIED:k1"]);
  });
  it("exceção fundamentada cobre só as unidades conferidas; valor novo pede confirmar a mesma opção", async () => {
    const p = { default: OPEN };
    const check = record(p, await facts([{ cents: 100 }]), WHY);
    expect(issues(p, await facts([{ cents: 100 }, { cents: 200 }]), check)).toEqual(["PARTICIPATION_EXCEPTION_UNJUSTIFIED:k2"]);
    expect(issues(p, await facts([{ cents: 101 }]), check)).toEqual(["PARTICIPATION_BASIS_CHANGED:k1"]);
  });
  it("exclusiva de ME/EPP: valor, item novo, forma de disputa e limite pedem conferência; data no mesmo regime e outro item não", async () => {
    const p = { default: MEEPP, byItem: { k2: OPEN } };
    const check = record(p, await facts([{ cents: 100 }, { cents: LIMIT + 1 }]));
    expect(check.units).toEqual([{ ref: "k1", regime: MEEPP, valueCents: 100, exception: false }]);
    const now = async (items: I[], o = {}) => issues(p, await facts(items, o), check);
    expect(await now([{ cents: 100 }, { cents: LIMIT + 1 }])).toEqual([]);
    expect(await now([{ cents: 100 }, { cents: LIMIT + 999 }])).toEqual([]);
    expect(await now([{ cents: 100 }, { cents: LIMIT + 1 }], { date: "2027-06-30" })).toEqual([]);
    expect(await now([{ cents: 200 }, { cents: LIMIT + 1 }])).toEqual(["PARTICIPATION_BASIS_CHANGED:k1"]);
    expect(await now([{ cents: 100 }, { cents: LIMIT + 1 }, { cents: 5 }])).toEqual(["PARTICIPATION_BASIS_CHANGED:k3"]);
    expect(await now([{ cents: LIMIT + 1 }, { cents: LIMIT + 1 }])).toEqual(["PARTICIPATION_OVER_LIMIT:k1"]);
    expect(await now([{ cents: 100 }, { cents: LIMIT + 1 }], { resolve: otherAct })).toEqual(["PARTICIPATION_BASIS_CHANGED"]);
    expect(await now([{ cents: 100 }, { cents: LIMIT + 1 }], { date: "2026-12-01" })).toEqual(["PARTICIPATION_BASIS_CHANGED"]);
    expect(issues({ default: MEEPP }, await facts([{ cents: 100, lot: "1" }]), record({ default: MEEPP }, await facts([{ cents: 100 }])))).toEqual(["PARTICIPATION_BASIS_CHANGED"]);
  });
  it("registrada antes de haver data: quando a data chega e o valor cabe, não pede nada de novo; se não cabe, bloqueia", async () => {
    const check = record({ default: MEEPP }, await facts([{ cents: 100 }], { date: null }));
    expect(issues({ default: MEEPP }, await facts([{ cents: 100 }]), check)).toEqual([]);
    expect(issues({ default: MEEPP }, await facts([{ cents: LIMIT + 1 }]), check)).toEqual(["PARTICIPATION_OVER_LIMIT:k1"]);
  });
});

describe("fundamento adiantado quando o limite ainda não pode ser verificado", () => {
  it("escrito antes da data ou do valor, vale quando o valor fica dentro do limite; em branco ou com opção por MEI, não", async () => {
    const later = await facts([{ cents: 100 }, { cents: 100 }]), undated = await facts([{ cents: 100 }, { cents: 100 }], { date: null });
    expect(issues({ default: OPEN }, later, buildParticipationCheck({ default: OPEN }, undated, WHY))).toEqual([]);
    const blank = buildParticipationCheck({ default: OPEN }, undated, null);
    expect(blank).toMatchObject({ units: [], rationale: null });
    expect(issues({ default: OPEN }, later, blank)).toEqual(["PARTICIPATION_EXCEPTION_UNJUSTIFIED:k1", "PARTICIPATION_EXCEPTION_UNJUSTIFIED:k2"]);
    const noValue = await facts([{ cents: 100 }, { cents: null }]), mixed = { default: OPEN, byItem: { k1: MEI } };
    expect(buildParticipationCheck(mixed, noValue, WHY).units).toEqual([]);   // o fundamento é o da opção por MEI
    expect(issues(mixed, later, buildParticipationCheck(mixed, noValue, WHY))).toEqual(["PARTICIPATION_EXCEPTION_UNJUSTIFIED:k2"]);
    const lots = await facts([{ cents: 1, lot: "1" }, { cents: 1, lot: "1" }], { date: null });
    expect(buildParticipationCheck({ default: OPEN }, lots, WHY).units).toEqual([{ ref: "1", regime: OPEN, valueCents: null, exception: true }]);
  });
  it("texto que não foi pedido nem serve de fundamento não é guardado como tal", async () => {
    expect(buildParticipationCheck({ default: MEEPP }, await facts([{ cents: 100 }]), "Observação geral sobre o processo.").rationale).toBeNull();
  });
});

describe("registro antigo e compatibilidade", () => {
  it("marcações que discordam ficam pendentes sem escolher uma; iguais seguem; decidir em Itens encerra a divergência", async () => {
    const f = await facts([{ cents: 100 }, { cents: LIMIT + 1 }]);
    const mixed = { default: OPEN, byItem: { k1: MEEPP } };
    expect(issues(mixed, f, null, { exclusivoMeEpp: false, cotaReservada: false })).toEqual(["PARTICIPATION_LEGACY_DIVERGENT"]);
    expect(issues(mixed, f, null, { exclusivoMeEpp: true, cotaReservada: true })).toEqual(["PARTICIPATION_LEGACY_DIVERGENT"]);
    expect(issues(mixed, f, null, { exclusivoMeEpp: true, cotaReservada: false })).toEqual([]);
    expect(issues(mixed, f, null)).toEqual([]);
    expect(issues(mixed, f, buildParticipationCheck(mixed, f, null), { exclusivoMeEpp: false, cotaReservada: true })).toEqual([]);
  });
  it("afastamento do art. 49 já decidido no certame antigo continua valendo até haver nova decisão em Itens", async () => {
    const f = await facts([{ cents: 100 }]);
    expect(issues({ default: OPEN }, f, null, { beneficioAfastado: true })).toEqual([]);
    expect(issues({ default: OPEN }, f, buildParticipationCheck({ default: OPEN }, f, null), { beneficioAfastado: true })).toEqual(["PARTICIPATION_EXCEPTION_UNJUSTIFIED:k1"]);
  });
  it("a conferência é do servidor: nenhum modelo declara o caminho, a escrita comum o recusa, a releitura o tolera e forma inválida não vale", () => {
    const check = { v: 1, unit: "item", legalDate: "2027-02-01", limitCents: 1, source: "x", units: [], rationale: null };
    for (const pkg of MODEL_PACKAGES) expect(pkg.catalog.vars.some((v) => v.path === PARTICIPATION_CHECK_PATH), pkg.slug).toBe(false);
    const catalog = getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft")!.catalog as any;
    expect(validateGovernedSection(catalog, "PROCESS", "ITEMS", { [PARTICIPATION_CHECK_PATH]: check }, "write").ok).toBe(false);
    expect(validateGovernedPayload(catalog, "PROCESS", { sections: { ITEMS: { [PARTICIPATION_CHECK_PATH]: check } } }).ok).toBe(true);
    expect(readParticipationCheck({ [PARTICIPATION_CHECK_PATH]: check })).toEqual(check);
    for (const bad of [undefined, 1, { ...check, v: 2 }, { ...check, limitCents: 1.5 }, { ...check, units: [{ ref: "a" }] }, { ...check, rationale: 3 }]) expect(readParticipationCheck({ [PARTICIPATION_CHECK_PATH]: bad })).toBeNull();
  });
  it("a segunda marcação deixou de ser gravável em todos os Editais", () => {
    for (const n of ["decisao.exclusivoMeEpp", "decisao.cotaReservada", "participacao.abrangenciaExclusividadeMeEpp"]) expect(ALWAYS_DERIVED(n), n).toBe(true);
    for (const pkg of MODEL_PACKAGES.filter((x) => x.documentKind === "edital")) {
      const r = validateGovernedSection(pkg.catalog as any, "PROCESS", "ITEMS", { "decisoes.exclusivoMeEpp": true }, "write");
      expect(r.ok ? "aceitou" : JSON.stringify(r.issues), pkg.slug).toContain("DERIVED_AUTHORITY_OWNED");
    }
  });
});

describe("cláusulas acompanham o quadro", () => {
  const catalog = getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft")!.catalog as any;
  const items = [{ key: "a", lotId: null, lotCode: null }, { key: "b", lotId: null, lotCode: null }];
  const reuse = (participation: ParticipationConfig | undefined, over: object = {}, sections: object = {}) => buildContextReuse({ catalog, orgRecord: null, trAssertions: [], asOf: "2027-02-01", items,
    processRecord: { payload: { sections, participation } as any, raw: { sections } as any, hash: "h".repeat(64), revision: 1, decision: {} as never }, ...over });
  const val = (r: ReturnType<typeof reuse>, n: string) => r.values.get(n)?.value;
  it("regimes mistos, todos exclusivos e nenhum: booleanos e alcance saem da mesma decisão; valor antigo não prevalece", () => {
    const mixed = reuse({ default: OPEN, byItem: { a: MEEPP } }, {}, { ITEMS: { "decisoes.exclusivoMeEpp": false } });
    expect([val(mixed, "decisao.exclusivoMeEpp"), val(mixed, "decisao.cotaReservada")]).toEqual([true, false]);
    expect(val(mixed, "participacao.abrangenciaExclusividadeMeEpp")).toBe(`nos itens identificados no quadro de itens como "${MEEPP}"`);
    expect(val(reuse({ default: MEEPP }), "participacao.abrangenciaExclusividadeMeEpp")).toBe("em todos os itens");
    const none = reuse({ default: COTA });
    expect([val(none, "decisao.exclusivoMeEpp"), val(none, "decisao.cotaReservada"), val(none, "participacao.abrangenciaExclusividadeMeEpp")]).toEqual([false, true, undefined]);
    expect(meEppScopeText({ byLot: { "1": MEEPP }, default: OPEN }, [{ key: "a", lotId: "x", lotCode: "1" }, { key: "b", lotId: "y", lotCode: "2" }])).toMatch(/^nos lotes identificados/);
  });
  it("pendência de conferência vira UMA lacuna no regime, com o motivo", () => {
    const r = reuse({ default: MEEPP }, { participation: { blocking: [{ code: "PARTICIPATION_OVER_LIMIT", ref: "a", message: "Item 1: acima." }], warnings: [] } });
    expect(val(r, "julgamento.regimeParticipacao")).toBeUndefined();
    expect(r.problems.get("julgamento.regimeParticipacao")).toMatchObject({ code: "ITEMS_INVALID", fix: "ITEMS", reason: expect.stringContaining("Item 1: acima.") });
    expect([...r.problems.keys()].filter((n) => /exclusivoMeEpp|cota|abrang/i.test(n))).toEqual([]);
  });
});
