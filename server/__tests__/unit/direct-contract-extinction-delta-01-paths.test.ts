/**
 * DIRECT-CONTRACT-EXTINCTION-DELTA-01 — regras puras: caminhos reservados à extinção de contrato de origem Direta e sua separação dos instrumentos
 * (aditivo/apostilamento) e do registro do processo (licitação). Sem banco.
 */
import { describe, it, expect } from "vitest";
import { EXTINCTION_PATH_PREFIXES, instrumentKindOfPath, isExtinctionPath } from "../../domain/institutionalTemplates/governedSources";
import { extinctionSubject } from "../../services/institutionalTemplates/governedSourceService";

describe("DDE-01 — caminhos da extinção", () => {
  it("reserva extincao.*, decisoes.extincao* e gestorContrato; nada de aditivo/apostilamento/instrução", () => {
    for (const p of ["extincao.dataExtincao", "extincao.prazoDevolucaoBens", "decisoes.extincaoSaldoAPagar", "gestorContrato"]) expect(isExtinctionPath(p), p).toBe(true);
    for (const p of ["aditivo.valor", "apostila.descricao", "decisoes.aditivoValor", "decisoes.exigeGarantiaContratual", "naturezaObjeto", "objetoResumido", "numeroProcesso"]) expect(isExtinctionPath(p), p).toBe(false);
    expect(EXTINCTION_PATH_PREFIXES.length).toBeGreaterThan(0);
  });
  it("não se confunde com instrumentos: o dono do caminho de extinção continua sendo o processo (licitação inalterada)", () => {
    for (const p of ["extincao.dataExtincao", "decisoes.extincaoSaldoAPagar", "gestorContrato"]) expect(instrumentKindOfPath(p), p).toBeUndefined();
  });
  it("assunto do registro da extinção: `<contrato>:extinction`, id validado (sem separador forjado)", () => {
    expect(extinctionSubject("abc123")).toBe("abc123:extinction");
    expect(() => extinctionSubject("a:b")).toThrow();
    expect(() => extinctionSubject("")).toThrow();
  });
});
