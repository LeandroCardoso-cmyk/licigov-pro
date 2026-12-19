/**
 * CONTRACTUAL-READINESS-01 (complemento) — a tela de dados do termo fala a língua do servidor público: rótulos e "exigido quando…" vêm do
 * PRÓPRIO catálogo dos termos, sem notas de curadoria (colchetes, códigos internos, observações sobre o mestre) nem parênteses truncados.
 */
import { describe, it, expect } from "vitest";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { operationalHint, operationalLabel, operationalText } from "../../services/contractInstrumentFieldsService";
import { instrumentKindOfPath } from "../../domain/institutionalTemplates/governedSources";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";

const TECH = /\[|\]|\b[A-Z]{2,}(?:_[A-Z0-9]+)+\b|mestre|SUBJECT_BOUND|resolvedor/i;
const balanced = (s: string) => (s.match(/\(/g) ?? []).length === (s.match(/\)/g) ?? []).length;

describe("rótulos operacionais dos termos (catálogos candidatos reais)", () => {
  for (const slug of ["termo-aditivo", "termo-apostilamento"]) {
    const pkg = MODEL_PACKAGES.find((p) => p.slug === slug && p.candidate)!;
    const vars = pkg.catalog.vars as readonly VariableDef2[];
    const shown = vars.filter((v) => (v.source === "PROCESS" && instrumentKindOfPath(v.path)) || v.source === "CONTRACT");
    it(`${slug}: todo rótulo e toda dica sem código interno, colchete ou parêntese aberto`, () => {
      expect(shown.length).toBeGreaterThan(10);
      for (const v of shown) {
        const label = operationalLabel(v);
        expect(label, v.name).not.toMatch(TECH);
        expect(balanced(label), `${v.name}: ${label}`).toBe(true);
        expect(label.length, v.name).toBeGreaterThan(3);
        const hint = operationalHint(v, pkg.catalog as never);
        if (hint) { expect(hint, v.name).not.toMatch(TECH); expect(balanced(hint), `${v.name}: ${hint}`).toBe(true); }
      }
    });
  }
  it("exemplos: rótulo da finalidade e dica da prorrogação", () => {
    const adt = MODEL_PACKAGES.find((p) => p.slug === "termo-aditivo" && p.candidate)!;
    const v = (n: string) => (adt.catalog.vars as readonly VariableDef2[]).find((x) => x.name === n)!;
    expect(operationalLabel(v("aditivo.finalidadeResumida"))).toBe("Finalidade do aditivo em uma frase");
    expect(operationalHint(v("aditivo.periodoProrrogacao"), adt.catalog as never)).toMatch(/^Cláusula de prorrogação de vigência.*: Sim$/);
    expect(operationalLabel(v("decisao.aditivoParecerJuridico"))).toBe("Preâmbulo cita o parecer jurídico prévio (art. 53, § 4º)");
    expect(operationalText("Nova modalidade de garantia (art. 96, § 1º; TA_X)")).toBe("Nova modalidade de garantia");
  });
});
