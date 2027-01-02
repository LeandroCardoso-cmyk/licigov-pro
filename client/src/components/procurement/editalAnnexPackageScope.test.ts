/**
 * PB-DOC-JOURNEY-01 — o bloco do que acompanha o Edital (Anexo I e peças técnicas) é só do Edital da Licitação. Monta a seção real de emissão em cada
 * documento e contexto: Contratação Direta, TR, ETP e Projeto Básico continuam como eram, e ela nunca consulta o pacote da Licitação.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
(globalThis as { React?: typeof React }).React = React;

const calls = vi.hoisted(() => ({ pack: [] as string[] }));
vi.mock("@/lib/trpc", () => {
  const inv = { invalidate: async () => {} };
  return { trpc: {
    useUtils: () => ({ procurementProcess: { officialSummary: inv, reviewableDraft: inv, loadDFD: inv }, documentEngine: { list: inv }, directProcurement: { getPreparatoryDocuments: inv } }),
    procurementProcess: {
      officialSummary: { useQuery: () => ({ isSuccess: true, isFetching: false, data: { draft: { exists: false }, latestOfficial: null, diverged: false, neverEmitted: true, blockers: [], diffFromLatest: null } }) },
      promoteOfficial: { useMutation: () => ({ mutate: () => {}, isPending: false, isError: false, isSuccess: false, error: null }) },
      editalAnnexPackage: { useQuery: (i: { processId: string }) => { calls.pack.push(i.processId); return { data: {
        edital: { documentId: "e1", version: 1, title: "Edital" }, annex: { documentId: "p1", version: 1, emissionNumber: 1, contentHash: "h", label: "Projeto Básico" }, pieces: [], newerAnnexVersion: null,
      } }; } },
      technicalPieceDownload: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) },
    },
  } };
});
vi.mock("@/_core/hooks/useProcessPermissions", () => ({ useProcessPermissions: () => ({ canEmit: true, canAuthor: true, loading: false }) }));
vi.mock("@/components/documents/OfficialDocumentPanel", () => ({ default: () => null }));
vi.mock("@/components/procurement/ProcessLegalOpinionPanel", () => ({ default: () => null }));

import OfficialPromotionSection from "./OfficialPromotionSection";
import { ContractingSubjectProvider } from "./contractingSubjectScope";

type Kind = "dfd" | "etp" | "tr" | "projeto_basico" | "edital";
const render = (subject: "licitacao" | "direta", kind: Kind) => renderToStaticMarkup(
  createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ContractingSubjectProvider, { kind: subject, children: createElement(OfficialPromotionSection, { processId: "p-sintetico", kind }) })),
);

describe("bloco do pacote do Edital", () => {
  beforeEach(() => { calls.pack.length = 0; });
  it("aparece no Edital da Licitação", () => {
    expect(render("licitacao", "edital")).toContain("O que acompanha o Edital emitido");
    expect(calls.pack).toEqual(["p-sintetico"]);
  });
  it("não aparece nem é consultado na Contratação Direta, em nenhum documento", () => {
    for (const kind of ["dfd", "etp", "tr", "projeto_basico", "edital"] as const) expect(render("direta", kind), kind).not.toContain("O que acompanha o Edital emitido");
    expect(calls.pack).toEqual([]);
  });
  it("não aparece nos demais documentos da Licitação", () => {
    for (const kind of ["dfd", "etp", "tr", "projeto_basico"] as const) expect(render("licitacao", kind), kind).not.toContain("O que acompanha o Edital emitido");
    expect(calls.pack).toEqual([]);
  });
});
