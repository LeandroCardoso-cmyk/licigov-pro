/**
 * DOC-MODELS — extensões transversais do motor documental compartilhado (sem migration, sem banco).
 * Tipos curtos (≤ coluna varchar(16)), bloqueio jurídico da Ata, novas fontes v2 e composição fail-closed para os tipos ainda sem alvo oficial.
 * Evidência automatizada: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { describe, it, expect } from "vitest";
import {
  LEGAL_REVIEW_BLOCKED_KINDS, TEMPLATE_DOCUMENT_KIND_MAX_LENGTH, TEMPLATE_DOCUMENT_KINDS,
} from "../../domain/institutionalTemplates/types";
import { MANIFEST_SOURCE_KEYS } from "../../domain/institutionalTemplates/manifest";
import { VARIABLE_SOURCES_2, validateVariableCatalog2, type VariableCatalog2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { DOC_REF_KINDS_2 } from "../../domain/institutionalTemplates/ast2";
import { DOC_REF_KIND_LABEL } from "../../domain/institutionalTemplates/composer2";
import { BASELINE_CAPABILITIES_D4BB209, INTEGRATED_CAPABILITIES } from "../../domain/institutionalTemplates/governance/capabilities";
import { InstitutionalTemplatesWorkflow } from "../../services/institutionalTemplates/workflowService";
import { TemplateWorkflowError } from "../../services/institutionalTemplates/errors";
import type { WorkflowContext } from "../../services/institutionalTemplates/ports";
import { preflightTemplatedDocument } from "../../services/institutionalTemplates/templateCompositionService";
import { resolveSourcesV2 } from "../../services/institutionalTemplates/adapters/canonicalSources";
import { makeTestPorts } from "../helpers/institutionalTemplatesFakes";

const NEW_KINDS = ["pesquisa_precos", "projeto_basico", "contr_direta", "ata_rp", "apostilamento", "extincao"] as const;
const ctx: WorkflowContext = { organizationId: 11, actor: { kind: "human", userId: 10 }, correlationId: "corr-ext" };

describe("tipos documentais", () => {
  it("todos cabem na coluna document_kind (varchar 16) — sem migration; os 7 originais preservados na ordem", () => {
    for (const k of TEMPLATE_DOCUMENT_KINDS) expect(k.length, k).toBeLessThanOrEqual(TEMPLATE_DOCUMENT_KIND_MAX_LENGTH);
    expect(TEMPLATE_DOCUMENT_KINDS.slice(0, 7)).toEqual(["dfd", "etp", "tr", "edital", "parecer", "contrato", "aditivo"]);
    expect(TEMPLATE_DOCUMENT_KINDS).toEqual(expect.arrayContaining([...NEW_KINDS]));
    expect(new Set(TEMPLATE_DOCUMENT_KINDS).size).toBe(TEMPLATE_DOCUMENT_KINDS.length);
  });

  it("Ata de RP: vínculo recusado com BLOCKED_FOR_LEGAL_REVIEW (SRP_WITHOUT_ATA_LOCAL_PRACTICE) e nada é gravado", async () => {
    expect(LEGAL_REVIEW_BLOCKED_KINDS).toEqual({ ata_rp: "SRP_WITHOUT_ATA_LOCAL_PRACTICE" });
    const { ports, repo } = makeTestPorts();
    const wf = new InstitutionalTemplatesWorkflow(ports);
    const writes = repo.writes;
    const err = await wf.setBinding(ctx, { documentKind: "ata_rp", scope: {}, identityId: "x", pinnedRevisionId: "y", confirm: true }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(TemplateWorkflowError);
    expect((err as TemplateWorkflowError).code).toBe("PUBLICATION_BLOCKED");
    expect((err as TemplateWorkflowError).issues).toEqual([expect.objectContaining({ code: "BLOCKED_FOR_LEGAL_REVIEW", path: "SRP_WITHOUT_ATA_LOCAL_PRACTICE" })]);
    expect(repo.writes).toBe(writes);
  });

  it("os 6 novos tipos ainda não têm alvo oficial: o preflight de composição recusa (fail-closed), nunca compõe", async () => {
    const ports = { enablement: { isEnabled: async () => true } } as unknown as Parameters<typeof preflightTemplatedDocument>[1];
    for (const documentKind of NEW_KINDS) {
      const r = await preflightTemplatedDocument({ organizationId: 11, processId: "p1", documentKind, documentType: "tr", actorUserId: 10 } as unknown as Parameters<typeof preflightTemplatedDocument>[0], ports);
      expect(r, documentKind).toMatchObject({ status: "BLOCKED", issues: [expect.objectContaining({ code: "DOCUMENT_TYPE_INCOMPATIBLE" })] });
    }
  });
});

describe("fontes e referências", () => {
  it("chaves do manifesto: as 12 originais na mesma ordem (hash/replay) e as 3 novas ao final", () => {
    expect(MANIFEST_SOURCE_KEYS).toEqual([
      "processo", "dfd", "etp", "tr", "itens", "parametros", "orcamento", "certame", "politica", "normativo", "resultado", "ciclo",
      "pesquisa", "contrato", "parecer",
    ]);
  });

  it("catálogo v2 aceita PRICE_RESEARCH/CONTRACT/LEGAL_OPINION; capacidades integradas só liberam a pesquisa de preços", () => {
    for (const s of ["PRICE_RESEARCH", "CONTRACT", "LEGAL_OPINION"] as const) expect(VARIABLE_SOURCES_2).toContain(s);
    expect(VARIABLE_SOURCES_2.slice(0, 13)).toEqual(["IDENTITY", "PROCESS", "ITEMS", "TR", "DFD", "ETP", "PARAMS", "BUDGET", "CERTAME_CONFIG", "POLICY", "NORMATIVE", "RESULT", "LIFECYCLE"]);
    const catalog = {
      format: "tpl-catalog/2", version: "ext-test/1",
      vars: [
        { name: "pesquisa.metodologia", type: "string", source: "PRICE_RESEARCH", path: "metodologia", required: false },
        { name: "contrato.numero", type: "string", source: "CONTRACT", path: "numero", required: false },
        { name: "parecer.conclusao", type: "string", source: "LEGAL_OPINION", path: "conclusao", required: false },
      ],
    } as unknown as VariableCatalog2;
    const r = validateVariableCatalog2(catalog);
    const sourceIssues = r.ok ? [] : r.issues.filter((i) => /source/i.test(i.path) || /fonte/i.test(i.message));
    expect(sourceIssues).toEqual([]);
    expect(INTEGRATED_CAPABILITIES.sources).toMatchObject({ PRICE_RESEARCH: true, CONTRACT: true, LEGAL_OPINION: true });
    expect(BASELINE_CAPABILITIES_D4BB209.sources).toMatchObject({ PRICE_RESEARCH: false, CONTRACT: false, LEGAL_OPINION: false });
  });

  it("CONTRACT e LEGAL_OPINION sem pin do sujeito recusam com SUBJECT_PIN_REQUIRED (nunca omitidas em silêncio nem presumidas)", async () => {
    const rc = { organizationId: 11, processId: "p1", catalog: { format: "tpl-catalog/2", version: "x", vars: [] }, asOfDate: "2026-12-13" } as unknown as Parameters<typeof resolveSourcesV2>[0];
    for (const s of ["CONTRACT", "LEGAL_OPINION"] as const) {
      const err = await resolveSourcesV2(rc, [s]).then(() => null, (e: unknown) => e as { reason?: string; source?: string });
      expect(err, s).toMatchObject({ reason: "SUBJECT_PIN_REQUIRED", source: s });
    }
  });

  it("DocRef ATA existe no AST v2 com rótulo institucional", () => {
    expect(DOC_REF_KINDS_2).toContain("ATA");
    expect(DOC_REF_KIND_LABEL.ATA).toBe("Ata de registro de preços");
  });
});
