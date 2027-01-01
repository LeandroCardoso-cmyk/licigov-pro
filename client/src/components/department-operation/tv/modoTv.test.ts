/** OPS-UX-TV-01 — Modo TV: bloqueio, expiração e apresentação sem rolagem nem ação. Dados sintéticos. */
import { describe, expect, it } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "fs";
import { join } from "path";
import type { TvItem, TvPanel } from "@shared/tvPanel";
import { errorCode, EXPIRE_AFTER_MS, INITIAL_TV_STATE, isStale, nextDelay, REFRESH_MS, STALE_AFTER_MS, tvReducer, type TvState } from "./tvState";
import { nextView, tvDate, tvItemLabel, tvTime } from "./tvView";
import TvBoard from "./TvBoard";

(globalThis as { React?: typeof React }).React = React;
const TODAY = "2026-12-31";
const item = (n: number, o: Partial<TvItem> = {}): TvItem => ({ key: String(n), eventType: "sessao_publica", category: "sessoes", number: `${n}/2026`, date: TODAY, endDate: "", time: "09:00", ...o });
const panel = (items: TvItem[] = [], scope = "a"): TvPanel => ({
  organizationName: "Órgão sintético", scope, generatedAt: "2026-12-31T12:00:00.000Z", today: TODAY, timeZone: "America/Sao_Paulo",
  elevatedSession: false, incomplete: false, counters: { today: items.length, sessions7d: 0, expirations30d: 0 }, items,
});
const ready = (at = 1_000): TvState => tvReducer(INITIAL_TV_STATE, { type: "ok", panel: panel([item(1)]), at });

describe("estado da leitura", () => {
  it.each([["UNAUTHORIZED", "session"], ["FORBIDDEN", "access"], ["NOT_FOUND", "access"], ["BAD_REQUEST", "organization"]])("%s ⇒ bloqueia e apaga os dados", (code, blocked) => {
    const s = tvReducer(ready(), { type: "error", code });
    expect(s).toMatchObject({ panel: null, lastOkAt: null, scope: null, blocked });
    // Bloqueado não volta sozinho, nem por resposta atrasada.
    expect(tvReducer(s, { type: "ok", panel: panel([item(1)]), at: 2_000 })).toBe(s);
    expect(tvReducer(s, { type: "restart" })).toEqual(INITIAL_TV_STATE);
  });
  it("outro usuário ou órgão na resposta ⇒ bloqueia sem exibir nenhum dos dois", () => {
    expect(tvReducer(ready(), { type: "ok", panel: panel([item(2)], "b"), at: 2_000 })).toMatchObject({ panel: null, blocked: "context" });
  });
  it("mudança de sessão em outra aba ⇒ some já; mesmo escopo volta, escopo diferente bloqueia", () => {
    const s = tvReducer(ready(), { type: "context" });
    expect(s).toMatchObject({ panel: null, blocked: null, scope: "a" });
    expect(tvReducer(s, { type: "ok", panel: panel([], "a"), at: 2_000 }).panel).not.toBeNull();
    expect(tvReducer(s, { type: "ok", panel: panel([], "b"), at: 2_000 }).blocked).toBe("context");
  });
  it("falha de rede ⇒ mantém sinalizado como desatualizado e retira após o prazo", () => {
    const s = tvReducer(ready(), { type: "error", code: null });
    expect(s.panel).not.toBeNull();
    expect(isStale(s, 1_001)).toBe(true);
    expect(tvReducer(s, { type: "tick", at: 1_000 + EXPIRE_AFTER_MS - 1 }).panel).not.toBeNull();
    expect(tvReducer(s, { type: "tick", at: 1_000 + EXPIRE_AFTER_MS })).toMatchObject({ panel: null, expired: true });
  });
  it("na pausa a tela não muda, mas o acesso continua conferido e a recusa apaga", () => {
    const s = tvReducer(ready(), { type: "ok", panel: panel([item(9)]), at: 500_000, frozen: true });
    expect([s.panel?.items[0].key, s.lastOkAt, s.checkedAt]).toEqual(["1", 1_000, 500_000]);
    expect(isStale(s, 500_000)).toBe(true);
    expect(tvReducer(s, { type: "tick", at: 1_000 + EXPIRE_AFTER_MS }).panel).not.toBeNull();
    expect(tvReducer(s, { type: "ok", panel: panel([], "b"), at: 600_000, frozen: true }).blocked).toBe("context");
    expect(tvReducer(s, { type: "error", code: "FORBIDDEN" })).toMatchObject({ panel: null, blocked: "access" });
  });
  it("sem falha só fica desatualizado após o limite (pausa)", () => {
    expect([isStale(ready(), 1_000 + STALE_AFTER_MS - 1), isStale(ready(), 1_000 + STALE_AFTER_MS)]).toEqual([false, true]);
  });
  it("novas tentativas espaçadas e com teto", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 30].map(nextDelay)).toEqual([REFRESH_MS, 15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
  });
  it("código do erro: tRPC, HTTP 401/403 e rede", () => {
    expect([errorCode({ data: { code: "FORBIDDEN" } }), errorCode({ data: { httpStatus: 401 } }), errorCode({ meta: { response: { status: 403 } } }), errorCode(new Error("rede")), errorCode(null)])
      .toEqual(["FORBIDDEN", "UNAUTHORIZED", "FORBIDDEN", null, null]);
  });
});

describe("apresentação", () => {
  const html = (p: TvPanel, view: "dia" | "semana" | "mes") => renderToStaticMarkup(createElement(TvBoard, { panel: p, today: TODAY, view }));
  it("sem nenhum controle, link ou campo no conteúdo", () => {
    for (const v of ["dia", "semana", "mes"] as const) expect(html(panel([item(1)]), v)).not.toMatch(/<(a|button|input|select|form)\b/);
  });
  it("excedente do dia é contado, nunca omitido em silêncio", () => {
    expect(html(panel(Array.from({ length: 12 }, (_, i) => item(i))), "dia")).toContain("e mais 5");
    expect(html(panel(Array.from({ length: 12 }, (_, i) => item(i))), "semana")).toContain("e mais 8");
  });
  it("sem dados: diz que não há compromisso, sem inventar número", () => {
    const out = html(panel(), "dia");
    expect(out).toContain("Nenhum compromisso registrado para hoje.");
    expect(out).toContain("<strong>0</strong>");
  });
  it("virada do dia sem leitura nova: contadores de ontem não são exibidos como de hoje", () => {
    const out = renderToStaticMarkup(createElement(TvBoard, { panel: panel([item(1)]), today: "2027-01-01", view: "dia" }));
    expect(out).toContain("<strong>—</strong>");
  });
  it("relógio e data no fuso do painel (virada do dia em Brasília, não em UTC)", () => {
    const at = Date.parse("2027-01-01T01:30:00Z");
    expect([tvDate(at, "America/Sao_Paulo"), tvTime(at, "America/Sao_Paulo")]).toEqual(["2026-12-31", "22:30"]);
  });
  it("rotação percorre as três visões; rótulo sem número quando omitido", () => {
    expect([nextView("dia"), nextView("semana"), nextView("mes")]).toEqual(["semana", "mes", "dia"]);
    expect(tvItemLabel({ eventType: "vencimento_contrato", number: null })).toBe("Vence contrato");
  });
  it("a leitura da TV não usa cache de consultas, storage nem mutação", () => {
    const src = ["useTvPanel.ts", "TvBoard.tsx"].map((f) => readFileSync(join(import.meta.dirname, f), "utf8")).join("") + readFileSync(join(import.meta.dirname, "../../../pages/ModoTV.tsx"), "utf8");
    expect(src).not.toMatch(/useMutation|\.mutate|setItem\(|useQuery\(/);
  });
});
