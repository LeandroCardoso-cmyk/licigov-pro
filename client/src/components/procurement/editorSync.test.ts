import { describe, it, expect } from "vitest";
import { editorSyncAction } from "./editorSync";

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
});
