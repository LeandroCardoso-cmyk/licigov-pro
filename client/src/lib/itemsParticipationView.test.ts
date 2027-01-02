import { describe, expect, it } from "vitest";
import { canAnticipateRationale, canReconfirm, meEppAllowedAsDefault, meiAllowedAsDefault, participationPayload, participationUnits, rationaleNeed, type ParticipationData } from "./itemsParticipationView";
import { revalidationIssueMessage } from "./editalPreparation";

const MEI = "Exclusiva para MEI (art. 48, IV, da LC nº 123/2006)", MEEPP = "Exclusiva para ME/EPP/MEI", OPEN = "Ampla participação, com os benefícios da LC nº 123/2006";
const data = (o: { unit?: "item" | "lote" | null; mei?: string | null; kind?: string; state?: string; issues?: string[] } = {}): ParticipationData => ({
  lots: [{ code: "1", name: "Mobiliário" }],
  items: [{ key: "a", ordinal: 1, description: "Mesa", lotCode: "1" }, { key: "b", ordinal: 2, description: null, lotCode: "1" }],
  dispute: { unit: o.unit === undefined ? "item" : o.unit }, mei: { regime: o.mei === undefined ? MEI : o.mei, state: o.state ?? "NOT_USED" },
  review: { issues: o.issues ?? [], warnings: [], rationale: null },
  lc123: { status: "AVALIADO", legalDateKind: o.kind ?? "PUBLICACAO_EDITAL",
    items: [{ key: "a", itemValueCents: 3_440_859, meEpp: "OBRIGATORIA", mei: "FACULTATIVA" }, { key: "b", itemValueCents: 20_000_000, meEpp: "NAO_APLICAVEL", mei: "NAO_APLICAVEL" }],
    lots: [{ code: "1", valueCents: 23_440_859, meEpp: "NAO_APLICAVEL", mei: "NAO_APLICAVEL" }] },
});

describe("regime por unidade de disputa na tela de Itens", () => {
  it("por item: nada preenchido de antemão; MEI só onde cabe; padrão só quando cabe em todos que o seguem", () => {
    const u = participationUnits(data(), {});
    expect(u.map((x) => [x.label, x.regime, x.meiAllowed])).toEqual([["Item 1 — Mesa", null, true], ["Item 2", null, false]]);
    expect(meiAllowedAsDefault(u)).toBe(false);
    expect(meiAllowedAsDefault(participationUnits(data(), { byItem: { b: OPEN } }))).toBe(true);
  });
  it("por lote: usa o valor do lote; forma indefinida ou data só estimada não liberam MEI", () => {
    expect(participationUnits(data({ unit: "lote" }), {})[0]).toMatchObject({ kind: "lote", ref: "1", meiAllowed: false, meiReason: "valor acima do limite" });
    expect(participationUnits(data({ unit: null }), {}).every((x) => !x.meiAllowed)).toBe(true);
    expect(participationUnits(data({ kind: "ESTIMATIVA_HOJE" }), {})[0]).toMatchObject({ meiAllowed: false, meiReason: "informe a data prevista de divulgação do edital" });
  });
  it("fundamento só quando a escolha o exige e com a data decidida; vale também no modelo sem a cláusula de MEI", () => {
    const need = (d: ParticipationData, p: object) => rationaleNeed(d, participationUnits(d, p));
    expect(need(data(), { default: OPEN, byItem: { a: MEI } })).toBe("MEI");
    expect(need(data(), { default: OPEN })).toBe("ART49");
    expect(need(data(), { default: OPEN, byItem: { a: MEEPP } })).toBeNull();
    expect(need(data({ mei: null }), { default: OPEN })).toBe("ART49");
    expect(need(data({ kind: "ESTIMATIVA_HOJE" }), { default: OPEN })).toBeNull();
  });
  it("valor mudou e a MEI ainda cabe: a mesma escolha pode ser conferida de novo; se não cabe mais, é preciso trocar", () => {
    const can = (d: ParticipationData, p: object) => canReconfirm(d, participationUnits(d, p));
    expect(can(data({ state: "BLOCKED" }), { default: OPEN, byItem: { a: MEI } })).toBe(true);
    expect(can(data({ state: "OK" }), { default: OPEN, byItem: { a: MEI } })).toBe(false);
    expect(can(data({ state: "BLOCKED" }), { default: OPEN, byItem: { b: MEI } })).toBe(false);
    expect(can(data(), { default: OPEN })).toBe(false);   // nada mudou: não pede de novo
    expect(can(data({ issues: ["mudou"] }), { default: OPEN })).toBe(true);   // ampla que passou a caber em ME/EPP: mesma escolha, agora com fundamento
    expect(can(data({ issues: ["mudou"] }), { default: MEEPP })).toBe(false);   // item 2 passou do limite: é preciso trocar
  });
  it("limite ainda não verificável: o fundamento pode ser adiantado, sem obrigar", () => {
    const early = (d: ParticipationData, p: object) => canAnticipateRationale(d, participationUnits(d, p));
    expect(early(data({ kind: "ESTIMATIVA_HOJE" }), { default: OPEN })).toBe(true);
    expect(early(data({ kind: "ESTIMATIVA_HOJE" }), { default: MEEPP })).toBe(false);
    expect(early(data(), { default: OPEN })).toBe(false);   // já é obrigatório
    expect(early(data(), {})).toBe(false);
  });
  it("exclusividade de ME/EPP acima do limite não pode ser escolhida; a estimativa de hoje só orienta", () => {
    const u = participationUnits(data(), {});
    expect(u.map((x) => x.meEppOver)).toEqual([false, true]);
    expect(meEppAllowedAsDefault(u)).toBe(false);
    expect(meEppAllowedAsDefault(participationUnits(data(), { byItem: { b: OPEN } }))).toBe(true);
    const guess = participationUnits(data({ kind: "ESTIMATIVA_HOJE" }), {});
    expect(guess.map((x) => [x.meEppOver, x.meEppRequired])).toEqual([[false, false], [false, false]]);
    expect(guess[0].hint).toMatch(/^Estimativa com a data de hoje/);
  });
  it("MEI em um item e exceção do art. 49 em outro: a pergunta cobre as duas", () => {
    const base = data(); const d = { ...base, lc123: { ...base.lc123!, items: base.lc123!.items.map((i) => ({ ...i, meEpp: "OBRIGATORIA" as const })) } };
    expect(rationaleNeed(d, participationUnits(d, { default: OPEN, byItem: { a: MEI } }))).toBe("AMBOS");
  });
  it("envia só exceções da unidade em vigor e de itens existentes; nunca a conferência do servidor", () => {
    const p = { default: OPEN, byItem: { a: MEI, sumiu: MEI }, byLot: { "1": MEEPP }, meiBasis: {} } as never;
    expect(participationPayload(data(), p)).toEqual({ default: OPEN, byItem: { a: MEI } });
    expect(participationPayload(data({ unit: "lote" }), p)).toEqual({ default: OPEN, byLot: { "1": MEEPP } });
  });
  it("divergência entre quadro e cláusula aparece em linguagem clara, com o lugar de corrigir", () => {
    const m = revalidationIssueMessage({ code: "PARTICIPATION_CLAUSE_MISMATCH", path: "decisao.exclusivoMeEpp", message: "O quadro de itens tem exclusividade de ME/EPP." });
    expect(m).toMatch(/^O quadro de itens.*Itens da contratação/);
    expect(m).not.toContain("decisao.");
  });
});
