import { describe, expect, it } from "vitest";
import { defaultChecked, isChecked, registeredFactsPayload, type FactSuggestion, type RegisteredFactsView } from "./registeredFacts";

const s = (over: Partial<FactSuggestion>): FactSuggestion => ({
  name: "x.a", label: "A", source: "PROCESS", path: "a", status: "SUGERIDO", value: "novo", display: "novo", origin: "Escolha registrada", nature: "REGISTRADO", ...over,
});
const view = (suggestions: FactSuggestion[], over: Partial<RegisteredFactsView> = {}): RegisteredFactsView => ({
  catalogVersion: "c/1", revision: 3, currentFields: { mantido: "valor atual", b: "registrado" }, suggestions, ...over,
});

describe("dados já registrados — o que vem marcado e o que é enviado", () => {
  it("só o campo em branco vem marcado; divergência e valor incompleto não", () => {
    expect(defaultChecked(s({}))).toBe(true);
    expect(defaultChecked(s({ status: "DIVERGENTE" }))).toBe(false);
    expect(defaultChecked(s({ incomplete: true }))).toBe(false);
  });

  it("valor incompleto não é enviado nem quando marcado", () => {
    expect(isChecked(s({ incomplete: true }), { a: true })).toBe(false);
    expect(registeredFactsPayload(view([s({ incomplete: true })]), { a: true })).toBeNull();
  });

  it("preserva os valores atuais e só troca o divergente por escolha explícita", () => {
    const v = view([s({}), s({ path: "b", status: "DIVERGENTE", value: "outro", origin: "Cadastro" })]);
    expect(registeredFactsPayload(v, {})).toEqual({ fields: { mantido: "valor atual", b: "registrado", a: "novo" }, note: "Dados reaproveitados de registros existentes (1): Escolha registrada", count: 1 });
    expect(registeredFactsPayload(v, { b: true })?.fields).toEqual({ mantido: "valor atual", b: "outro", a: "novo" });
  });

  it("nada escolhido ou registro ilegível ⇒ nada a enviar", () => {
    expect(registeredFactsPayload(view([s({})]), { a: false })).toBeNull();
    expect(registeredFactsPayload(view([s({})], { revision: null }), {})).toBeNull();
  });

  it("a observação com as origens cabe no limite da rota", () => {
    const many = Array.from({ length: 60 }, (_, i) => s({ path: `p${i}`, origin: `Origem ${i} ${"x".repeat(60)}` }));
    expect(registeredFactsPayload(view(many), {})!.note.length).toBeLessThanOrEqual(2000);
  });
});
