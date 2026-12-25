/**
 * DIRECT-CONTRACT-MODEL-ADOPTION-01 — regras puras: caminhos reservados à minuta contratual de contrato de origem Direta, a separação dos
 * instrumentos/extinção/instrução e a ativação restrita aos catálogos dos modelos de contrato. Sem banco.
 */
import { describe, it, expect } from "vitest";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { CONTRACT_MINUTE_MARKER_PATHS, CONTRACT_MINUTE_PATHS, CONTRACT_ORIGIN_PATH, DIRECT_FORM_PATHS, contradictoryDirectFormPaths, contradictsCanonicalOrigin, instrumentKindOfPath, isContractMinutePath, isExtinctionPath } from "../../domain/institutionalTemplates/governedSources";
import { assertCanonicalDirectForm, assertCanonicalOrigin, contractMinuteSubject } from "../../services/institutionalTemplates/governedSourceService";

type Cat = { vars: readonly { source: string; path: string; required?: boolean }[] };
const processPaths = (c: Cat) => new Set(c.vars.filter((v) => v.source === "PROCESS").map((v) => v.path));
const CONTRACT_SLUGS = ["contrato-aquisicao-bens", "contrato-prestacao-servicos", "contrato-obras-engenharia"];

describe("DCM-01 — caminhos da minuta contratual", () => {
  it("reserva só os fatos pós-ratificação do contrato; nada de instrução, aditivo/apostilamento", () => {
    for (const p of CONTRACT_MINUTE_PATHS) expect(isContractMinutePath(p), p).toBe(true);
    for (const p of ["naturezaObjeto", "objetoResumido", "numeroProcesso", "ano", "dotacaoOrcamentaria", "fonteRecursos", "aditivo.valor", "apostila.descricao", "extincao.dataExtincao", "criterioJulgamento"]) expect(isContractMinutePath(p), p).toBe(false);
  });
  it("não se confunde com instrumentos: o dono do caminho continua sendo o processo (licitação inalterada)", () => {
    for (const p of CONTRACT_MINUTE_PATHS) expect(instrumentKindOfPath(p), p).toBeUndefined();
  });
  it("assunto do registro: `<contrato>:contract`, id validado (sem separador forjado) e distinto da extinção", () => {
    expect(contractMinuteSubject("abc123")).toBe("abc123:contract");
    expect(() => contractMinuteSubject("a:b")).toThrow();
    expect(() => contractMinuteSubject("")).toThrow();
    expect(isExtinctionPath("gestorContrato")).toBe(true);        // o gestor é fato da extinção E da minuta: cada um no seu registro
    expect(isContractMinutePath("gestorContrato")).toBe(true);
  });
  it("só os catálogos dos modelos de contrato declaram os marcadores de ativação (edital/TR/aditivo/extinção nunca leem o registro da minuta)", () => {
    const withMarker = new Set<string>();
    for (const pkg of MODEL_PACKAGES) {
      const paths = processPaths(pkg.catalog as unknown as Cat);
      if (CONTRACT_MINUTE_MARKER_PATHS.some((m) => paths.has(m))) withMarker.add(pkg.slug);
    }
    expect([...withMarker].sort()).toEqual([...CONTRACT_SLUGS].sort());
  });
  it("todo caminho da minuta que os modelos de contrato declaram é reservado (nenhum fato de instrução cai no registro da minuta por engano)", () => {
    for (const slug of CONTRACT_SLUGS) {
      const pkg = MODEL_PACKAGES.find((x) => x.slug === slug && x.provenance.sourceLogicalVersion !== "1.0.1-draft")!;
      const paths = processPaths(pkg.catalog as unknown as Cat);
      const declaredMinute = CONTRACT_MINUTE_PATHS.filter((p) => paths.has(p));
      expect(declaredMinute.length, slug).toBeGreaterThanOrEqual(8);
      // Os 3 caminhos obrigatórios que a instrução da Direta não declara estão entre os reservados.
      for (const required of ["contrato.atoAutorizacaoContratacao", "contrato.origemResumo", "decisoes.origemContratacao"]) expect(isContractMinutePath(required), `${slug}:${required}`).toBe(true);
    }
  });
});

describe("DOMAIN-ORIGIN-INTEGRITY-01 — origem da contratação × tipo canônico do processo", () => {
  it("só a contradição é recusada; ausente nunca é exigido nem preenchido; outras fontes não são afetadas", () => {
    for (const [kind, ok, bad] of [["direta", "contratacao_direta", "licitacao"], ["licitacao", "licitacao", "contratacao_direta"]] as const) {
      expect(contradictsCanonicalOrigin(kind, ok)).toBe(false);
      expect(contradictsCanonicalOrigin(kind, undefined)).toBe(false);
      expect(contradictsCanonicalOrigin(kind, bad)).toBe(true);
      expect(() => assertCanonicalOrigin(kind, { source: "PROCESS", fields: { [CONTRACT_ORIGIN_PATH]: ok } })).not.toThrow();
      expect(() => assertCanonicalOrigin(kind, { source: "PROCESS", fields: {} })).not.toThrow();
      expect(() => assertCanonicalOrigin(kind, { source: "TR", fields: { [CONTRACT_ORIGIN_PATH]: bad } })).not.toThrow();
      expect(() => assertCanonicalOrigin(kind, { source: "PROCESS", fields: { [CONTRACT_ORIGIN_PATH]: bad } })).toThrow(/origem/);
    }
  });
  it("todo modelo que declara a origem usa o caminho e os dois valores canônicos na fonte PROCESS", () => {
    const defs = MODEL_PACKAGES.flatMap((p) => (p.catalog as unknown as { vars: readonly { name: string; source: string; path: string; enumValues?: readonly string[] }[] }).vars.filter((v) => /origemContratacao/i.test(v.name)));
    expect(defs.length).toBeGreaterThanOrEqual(4);
    for (const v of defs) expect(v).toMatchObject({ source: "PROCESS", path: CONTRACT_ORIGIN_PATH, enumValues: ["licitacao", "contratacao_direta"] });
  });
});

describe("DIRECT-FORM-INTEGRITY-01 — forma da contratação direta × tipo canônico do processo", () => {
  const DISPENSA = "Dispensa de licitação";
  const INEXIGIBILIDADE = "Inexigibilidade de licitação";
  it("só a contradição é recusada, nas duas direções; ausente nunca é exigido nem preenchido; outras fontes não são afetadas", () => {
    for (const [modality, ok, bad] of [["dispensa", DISPENSA, INEXIGIBILIDADE], ["inexigibilidade", INEXIGIBILIDADE, DISPENSA]] as const) {
      const subject = { kind: "direta", modality } as const;
      expect(contradictoryDirectFormPaths(subject, undefined)).toEqual([]);
      expect(() => assertCanonicalDirectForm(subject, { source: "PROCESS", fields: {} })).not.toThrow();
      for (const path of DIRECT_FORM_PATHS) {
        expect(contradictoryDirectFormPaths(subject, { [path]: ok })).toEqual([]);
        expect(contradictoryDirectFormPaths(subject, { [path]: bad })).toEqual([path]);
        expect(() => assertCanonicalDirectForm(subject, { source: "PROCESS", fields: { [path]: ok } })).not.toThrow();
        expect(() => assertCanonicalDirectForm(subject, { source: "TR", fields: { [path]: bad } })).not.toThrow();
        expect(() => assertCanonicalDirectForm(subject, { source: "PROCESS", fields: { [path]: bad } })).toThrow(/forma da contratação direta/);
      }
    }
  });
  it("tipo desconhecido falha fechado; na Licitação a regra não se aplica", () => {
    expect(contradictoryDirectFormPaths({ kind: "direta", modality: "" }, { formaContratacaoDireta: DISPENSA })).toEqual(["formaContratacaoDireta"]);
    expect(contradictoryDirectFormPaths({ kind: "licitacao", modality: "pregao" }, { formaContratacaoDireta: DISPENSA })).toEqual([]);
  });
  it("todo modelo que declara a forma usa um dos caminhos governados e os dois valores canônicos na fonte PROCESS", () => {
    const defs = MODEL_PACKAGES.flatMap((p) => (p.catalog as unknown as { vars: readonly { name: string; source: string; path: string; enumValues?: readonly string[] }[] }).vars.filter((v) => /formaContratacao/i.test(v.name)));
    expect(defs.length).toBeGreaterThanOrEqual(5);
    for (const v of defs) {
      expect(DIRECT_FORM_PATHS, v.name).toContain(v.path);
      expect(v).toMatchObject({ source: "PROCESS", enumValues: [DISPENSA, INEXIGIBILIDADE] });
    }
  });
});
