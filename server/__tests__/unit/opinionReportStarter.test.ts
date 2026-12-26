/** LG-OVERNIGHT-C3-FAST-DOMAINS-01 — início do relatório do parecer: só fatos do pedido; lacunas e divergências ficam fora do texto. */
import { describe, expect, it } from "vitest";
import { buildOpinionReportStarter } from "../../domain/opinionReportStarter";

const DOC = { title: "Edital 1/2026", version: 2, available: true, bindingVerified: true, newerVersion: null };

describe("buildOpinionReportStarter", () => {
  it("relata assunto, origem, pedido e versões exatas, sem fundamentar nem concluir", () => {
    const s = buildOpinionReportStarter({ title: "Análise do edital", description: "Verificar habilitação", referenceLabel: "Processo nº 2026/0001", documents: [DOC] })!;
    expect(s.text).toBe("Trata-se de solicitação de parecer jurídico — Análise do edital (Processo nº 2026/0001).\n\nConsta da solicitação: Verificar habilitação.\n\nFoi submetido à análise o seguinte documento, na versão indicada:\n1. Edital 1/2026, versão 2.");
    expect(s.pointsToVerify).toEqual([]);
    expect(s.text).not.toMatch(/favor[áa]vel|opina|conclu|conferid|analisad[oa]s? por|art\./i);
  });
  it("não repete a palavra parecer nem o número do processo que o assunto já traz", () => {
    const s = buildOpinionReportStarter({ title: "Parecer — Termo de Referência do processo 2026/0001 (v1)", description: "", referenceLabel: "Processo nº 2026/0001", documents: [] })!;
    expect(s.text).toBe("Trata-se de solicitação de parecer jurídico — Termo de Referência do processo 2026/0001 (v1).");
  });
  it("versão nova, documento indisponível e vínculo não confirmado viram pontos a conferir — nunca texto", () => {
    const s = buildOpinionReportStarter({ title: "T", description: "", referenceLabel: null, documents: [{ ...DOC, newerVersion: 3 }, { ...DOC, title: "Anexo", available: false, bindingVerified: false }, { ...DOC, title: "TR", bindingVerified: false }] })!;
    expect(s.pointsToVerify).toHaveLength(5);
    expect(s.pointsToVerify.join(" ")).toMatch(/versão 3.*não está entre os documentos oficiais.*mesmo do momento do pedido/);
    expect(s.text).not.toMatch(/versão 3|não está|confirmar/);
  });
  it("sem documento, a lacuna é declarada; pedido vazio não gera relatório", () => {
    expect(buildOpinionReportStarter({ title: "T", description: "D", referenceLabel: "R", documents: [] })!.pointsToVerify).toEqual(["Nenhum documento foi vinculado à solicitação: a versão a examinar não está definida."]);
    expect(buildOpinionReportStarter({ title: " ", description: "", referenceLabel: "R", documents: [] })).toBeNull();
  });
});
