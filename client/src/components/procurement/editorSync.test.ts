import { describe, it, expect } from "vitest";
import { editorSyncAction, savedBase } from "./editorSync";

const v1 = { hash: "h1", content: "texto v1" };
const v2 = { hash: "h2", content: "texto v2 recomposto" };

describe("RELEASE-READINESS-01 (A) — editor de minuta acompanha a versão persistida", () => {
  it("primeira carga usa a versão persistida", () => {
    expect(editorSyncAction(null, v1, "")).toEqual({ kind: "load", base: v1 });
  });
  it("mesma versão: nada muda (edição em curso preservada)", () => {
    expect(editorSyncAction(v1, v1, "texto v1 editado")).toEqual({ kind: "keep" });
  });
  it("recomposição sem edição local: mostra a nova versão sem reload (sem 'edição não salva' fantasma)", () => {
    expect(editorSyncAction(v1, v2, "texto v1")).toEqual({ kind: "load", base: v2 });
  });
  it("recomposição com edição local: preserva o texto e sinaliza versão obsoleta (nada sobrescrito em silêncio)", () => {
    expect(editorSyncAction(v1, v2, "texto v1 com alteração da pessoa")).toEqual({ kind: "stale" });
  });
  it("após o PRÓPRIO salvar: releitura com hash novo e o mesmo texto ⇒ só o hash muda (sem aviso falso; edição posterior preservada)", () => {
    const pending = savedBase(v1, "texto v1 salvo")!;
    const saved = { hash: "h3", content: "texto v1 salvo" };
    expect(editorSyncAction(pending, saved, "texto v1 salvo")).toEqual({ kind: "rebase", base: saved });
    expect(editorSyncAction(pending, saved, "texto v1 salvo e continuado")).toEqual({ kind: "rebase", base: saved });
    expect(savedBase(null, "x")).toBeNull();
  });
  it("texto local já igual à versão nova ⇒ adota a nova base", () => {
    expect(editorSyncAction(v1, v2, v2.content)).toEqual({ kind: "load", base: v2 });
  });
});
