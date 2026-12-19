/**
 * RELEASE-READINESS-01 (B) — regras puras da identificação do DFD: trava de emissão pelo texto governado de ausência e a data do DFD como
 * campo de sistema atribuído na emissão (só no DFD). O fluxo integrado (rotas reais, MySQL) está em release-readiness-01-mysql-smoke.
 */
import { describe, it, expect } from "vitest";
import { emissionBlockers, dfdIdentificationPending } from "../../domain/emissionPreconditions";
import { isLateBoundVariable } from "../../domain/institutionalTemplates/lifecycleLateBound";

const base = { contentHash: "h", sourceState: "current", changedSourceLabels: [], trEmitted: false, lastEmittedContentHash: null, lastEmittedVersion: null } as const;
const codes = (kind: "dfd" | "etp" | "tr", content: string) => emissionBlockers({ ...base, kind, content }).map((b) => b.code);

describe("RELEASE-READINESS-01 (B) — identificação do DFD", () => {
  it("DFD com número 'a preencher' ⇒ emissão bloqueada (só emissão; mensagem orienta onde informar)", () => {
    expect(codes("dfd", "DOCUMENTO DE FORMALIZAÇÃO DA DEMANDA Nº a preencher/2026")).toContain("EMISSION_DFD_IDENTIFICATION_PENDING");
    expect(codes("dfd", "DOCUMENTO DE FORMALIZAÇÃO DA DEMANDA Nº 12/2026\nData: [[SYSTEM_LATE_BOUND:documento.dataEmissao]]")).toEqual([]);
    const msg = emissionBlockers({ ...base, kind: "dfd", content: "Nº a preencher/2026" })[0].message;
    expect(msg).toMatch(/Número do DFD/);
    expect(msg).toMatch(/exportação da minuta continuam disponíveis/);
  });
  it("a regra é do DFD: ETP/TR mantêm o comportamento atual", () => {
    expect(codes("etp", "ESTUDO TÉCNICO PRELIMINAR Nº a preencher")).not.toContain("EMISSION_DFD_IDENTIFICATION_PENDING");
    expect(codes("tr", "TERMO DE REFERÊNCIA Nº a preencher")).not.toContain("EMISSION_DFD_IDENTIFICATION_PENDING");
    expect(dfdIdentificationPending("Nº A Preencher")).toBe(true);
    expect(dfdIdentificationPending("preenchido")).toBe(false);
  });
  it("data de emissão do documento é late-bound só no catálogo do DFD; sem versão de catálogo ⇒ não (falha fechada ao comportamento anterior)", () => {
    const def = { name: "documento.dataEmissao", source: "LIFECYCLE" as const };
    expect(isLateBoundVariable(def, "dfd/1.0.0-draft.c3")).toBe(true);
    expect(isLateBoundVariable(def, "etp/1.0.0-draft.c2")).toBe(false);
    expect(isLateBoundVariable(def)).toBe(false);
    expect(isLateBoundVariable({ name: "documento.dataEmissao", source: "PROCESS" as const }, "dfd/1.0.0-draft.c3")).toBe(false);
    // a data de emissão do Edital continua late-bound em qualquer catálogo
    expect(isLateBoundVariable({ name: "processo.dataEmissaoEdital", source: "LIFECYCLE" as const })).toBe(true);
  });
});
