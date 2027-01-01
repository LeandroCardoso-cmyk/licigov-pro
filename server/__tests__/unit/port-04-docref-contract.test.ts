/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PORT-04 — contrato do motor comum: documento citado por `docRef` só dentro de ramo é pedido apenas quando o ramo vale.
 * Modelo SINTÉTICO, portas em memória, sem banco, rede ou IA. Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 *
 * As portas oficiais do teste se comportam como as reais: pino pedido e ausente ⇒ recusa `OFFICIAL_PIN_REQUIRED`; pino de outro processo ⇒ recusa.
 * O arquivo usa só interfaces que já existiam antes da correção, para que rode (e falhe) contra a versão anterior do motor.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/connection", () => ({ getDb: vi.fn(async () => null) }));
vi.mock("../../services/documentEngineService", () => ({ generateOfficialDocument: vi.fn(async () => ({ id: "odoc_gen", version: 1, lineageId: "odln_gen", status: "gerado" })) }));

import { TemplateSourceUnavailableError, type TemplatePorts } from "../../services/institutionalTemplates/ports";
import { generateTemplatedDocument, officialReferenceNeeds, type GenerateTemplatedDocumentParams } from "../../services/institutionalTemplates/templateCompositionService";
import { docRefActivation } from "../../domain/institutionalTemplates/docRefActivation";
import type { TemplateAST2, TemplateNode2 } from "../../domain/institutionalTemplates/ast2";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates";
import type { GenerationManifest } from "../../domain/institutionalTemplates/manifest";
import { H, identity2, ORG_A, publishedRevision2 } from "../helpers/institutionalTemplatesV2Fixture";

type Kind = "TR" | "PROJETO_BASICO" | "ETP";
const catalog: VariableCatalog2 = {
  format: "tpl-catalog/2", version: "cat-port04-contract/1",
  vars: [
    { name: "processo.objeto", type: "text", source: "PROCESS", path: "object", required: true, renderable: true },
    { name: "controle.documento", type: "enum", source: "PROCESS", path: "definition", required: true, renderable: false, enumValues: ["TR", "PB"] },
    { name: "controle.detalhado", type: "boolean", source: "PROCESS", path: "detailed", required: true, renderable: false },
  ],
};
const text = (v: string) => ({ t: "text", v }) as const;
const ref = (kind: Kind, role: string, order: number): TemplateNode2 => ({ t: "docRef", kind, mode: "EXACT_PINNED", role, order });
const isDoc = (value: string) => ({ op: "eq", var: "controle.documento", value }) as const;
const base: TemplateNode2[] = [{ t: "heading", level: 1, text: [text("Edital sintético")] }, { t: "paragraph", inline: [{ t: "var", name: "processo.objeto" }] }];
const annex: TemplateNode2 = {
  t: "annex", id: "anexo-um", role: "definicao", order: 1,
  title: [{ t: "when", when: isDoc("TR"), then: [text("TERMO DE REFERÊNCIA")] }, { t: "when", when: isDoc("PB"), then: [text("PROJETO BÁSICO")] }],
  children: [{ t: "choice", groupKey: "definicao", mode: "exactly-one", branches: [
    { key: "TR", when: isDoc("TR"), children: [ref("TR", "termo-referencia", 1)] },
    { key: "PB", when: isDoc("PB"), children: [ref("PROJETO_BASICO", "projeto-basico", 2)] },
  ] }],
};
const astOf = (...nodes: TemplateNode2[]): TemplateAST2 => ({ schema: "tpl-ast/2", root: [...base, ...nodes] });
const pinOf = (kind: Kind) => ({ documentId: `odoc_${kind}`, version: 1, contentHash: H(kind === "TR" ? "a" : kind === "ETP" ? "c" : "b") });

let manifests: GenerationManifest[] = [];
let drafts: { content: string }[] = [];
let asked: string[][] = [];
beforeEach(() => { manifests = []; drafts = []; asked = []; });

function portsFor(ast: TemplateAST2, process: Record<string, unknown>): TemplatePorts {
  const revision = publishedRevision2({ ast, catalog });
  return {
    enablement: { isEnabled: async () => true },
    repository: {
      getIdentity: async () => identity2, getRevision: async () => revision, listRevisions: async () => [revision],
      listBindings: async () => [{ id: "tplb_p4", organizationId: ORG_A, documentKind: "edital", scope: {}, identityId: identity2.id, pinnedRevisionId: revision.id, active: true, effectiveFrom: "2026-10-01T00:00:00Z" }],
    },
    catalog: { current: () => catalog, byVersion: (v: string) => (v === catalog.version ? catalog : null) },
    canonical: {
      resolveSources: async (_o: number, _s: string, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, { organizationId: ORG_A, data: process }])),
      resolveOfficialDocuments: async () => ({}),
      pinOfficialDocuments: async (_o: number, _s: string, kinds: readonly Kind[], requested: any) => {
        asked.push([...kinds]);
        return Object.fromEntries(kinds.map((k) => {
          const p = requested[k];
          if (!p) throw new TemplateSourceUnavailableError(`official:${k}`, "OFFICIAL_PIN_REQUIRED", `informe a versão oficial de ${k}`);
          if (p.documentId !== `odoc_${k}`) throw new TemplateSourceUnavailableError(`official:${k}`, "OFFICIAL_PIN_INVALID", "documento de outro processo ou órgão");
          return [k, { organizationId: ORG_A, documentId: p.documentId, lineageId: `odln_${k}`, version: p.version, contentHash: p.contentHash, title: `${k} sintético` }];
        }));
      },
      identityFingerprint: async () => "fp",
    },
    drafts: { reserveDraftId: async () => "gdoc_p4", writeDraft: async (d: { content: string }) => { drafts.push(d); return true; } },
    manifests: { getManifest: async () => null, findGenerationManifestForDraft: async () => null, insertGenerationManifest: async (m: GenerationManifest) => { manifests.push(m); return { created: true }; } },
    clock: { now: () => "2027-01-01T12:00:00.000Z" },
    transactions: { run: async (_l: string, _o: number, _c: string, fn: (tx: unknown) => Promise<unknown>) => fn({}) },
  } as unknown as TemplatePorts;
}
async function generate(ast: TemplateAST2, process: Record<string, unknown>, officialPins: Partial<Record<Kind, any>>) {
  const params = { organizationId: ORG_A, subjectId: "proc_p4", documentKind: "edital", documentType: "edital", scope: {}, title: "Edital sintético", actorUserId: 5, correlationId: "corr-p4", officialPins } as GenerateTemplatedDocumentParams;
  const error = await generateTemplatedDocument(params, portsFor(ast, { object: "Objeto sintético", detailed: false, ...process })).then(() => null, (e: Error) => e.message);
  return { error, text: drafts.at(-1)?.content ?? "", m1: manifests.at(-1) };
}

describe("referência só em ramo", () => {
  it("ramo TR compõe só com o TR; ramo Projeto Básico compõe só com o Projeto Básico", async () => {
    const tr = await generate(astOf(annex), { definition: "TR" }, { TR: pinOf("TR") });
    expect(tr.error).toBeNull();
    expect(tr.text).toContain("ANEXO I — TERMO DE REFERÊNCIA");
    expect(tr.m1!.officialDocRefs.map((r) => [r.role, r.documentId])).toEqual([["termo-referencia", "odoc_TR"]]);
    const pb = await generate(astOf(annex), { definition: "PB" }, { PROJETO_BASICO: pinOf("PROJETO_BASICO") });
    expect(pb.error).toBeNull();
    expect(pb.text).toContain("ANEXO I — PROJETO BÁSICO");
    expect(pb.text).not.toContain("TERMO DE REFERÊNCIA");
    expect(pb.m1!.officialDocRefs.map((r) => [r.role, r.documentId])).toEqual([["projeto-basico", "odoc_PROJETO_BASICO"]]);
  });

  it("pino a mais do ramo não escolhido: conferido, fora do texto, das referências e do hash; o de outro processo é recusado", async () => {
    const clean = await generate(astOf(annex), { definition: "PB" }, { PROJETO_BASICO: pinOf("PROJETO_BASICO") });
    const extra = await generate(astOf(annex), { definition: "PB" }, { PROJETO_BASICO: pinOf("PROJETO_BASICO"), TR: pinOf("TR") });
    expect(extra.error).toBeNull();
    expect(asked.flat()).toContain("TR");
    expect(extra.text).toBe(clean.text);
    expect(extra.m1).toEqual(clean.m1);
    expect(JSON.stringify(extra.m1)).not.toContain("odoc_TR");
    const foreign = await generate(astOf(annex), { definition: "PB" }, { PROJETO_BASICO: pinOf("PROJETO_BASICO"), TR: { ...pinOf("TR"), documentId: "odoc_de_outro_processo" } });
    expect(foreign.error).toMatch(/OFFICIAL_PIN_INVALID/);
  });

  it("ramo escolhido sem documento ⇒ lacuna explícita na minuta, sem referência inventada", async () => {
    const r = await generate(astOf(annex), { definition: "PB" }, {});
    expect(r.error).toBeNull();
    expect(r.text).toMatch(/ANEXO I — PROJETO BÁSICO\s+Documento de referência: \[REVISAR: referência ao Projeto Básico/);
    expect(r.m1!.officialDocRefs).toEqual([]);
  });

  it("decisão ainda não registrada ⇒ nenhum documento é pedido nem usado, e a minuta aponta a decisão", async () => {
    const r = await generate(astOf(annex), { definition: undefined }, { TR: pinOf("TR") });
    expect(r.error).toBeNull();
    expect(r.text).toContain("[REVISAR:");
    expect(r.text).not.toMatch(/TERMO DE REFERÊNCIA|PROJETO BÁSICO/);
    expect(r.m1!.officialDocRefs).toEqual([]);
  });
});

describe("obrigatoriedade preservada", () => {
  it("referência fora de ramo continua exigida", async () => {
    expect((await generate(astOf(ref("TR", "tr", 1)), { definition: "PB" }, {})).error).toMatch(/OFFICIAL_PIN_REQUIRED/);
  });

  it("o mesmo tipo citado também fora de ramo continua exigido, qualquer que seja a decisão", async () => {
    const ast = astOf(annex, ref("TR", "tr-sempre", 3));
    expect((await generate(ast, { definition: "PB" }, { PROJETO_BASICO: pinOf("PROJETO_BASICO") })).error).toMatch(/OFFICIAL_PIN_REQUIRED/);
    const ok = await generate(ast, { definition: "PB" }, { PROJETO_BASICO: pinOf("PROJETO_BASICO"), TR: pinOf("TR") });
    expect(ok.error).toBeNull();
    expect(ok.m1!.officialDocRefs.map((r) => r.role).sort()).toEqual(["projeto-basico", "tr-sempre"]);
  });

  it("ramos aninhados: vale a combinação das condições, inclusive o `else`", async () => {
    const nested: TemplateNode2 = { t: "conditional", when: isDoc("PB"), then: [
      { t: "conditional", when: { op: "eq", var: "controle.detalhado", value: true }, then: [ref("ETP", "etp", 4)], else: [ref("PROJETO_BASICO", "pb", 5)] },
    ] };
    const all = { TR: pinOf("TR"), PROJETO_BASICO: pinOf("PROJETO_BASICO"), ETP: pinOf("ETP") };
    const roles = async (definition: string, detailed: boolean) => {
      const r = await generate(astOf({ t: "conditional", when: isDoc("TR"), then: [ref("TR", "tr", 1)] }, nested), { definition, detailed }, definition === "TR" ? { TR: all.TR } : detailed ? { ETP: all.ETP } : { PROJETO_BASICO: all.PROJETO_BASICO });
      expect(r.error).toBeNull();
      return r.m1!.officialDocRefs.map((x) => x.role);
    };
    expect(await roles("TR", false)).toEqual(["tr"]);
    expect(await roles("PB", true)).toEqual(["etp"]);
    expect(await roles("PB", false)).toEqual(["pb"]);
  });

  it("escolha cujos ramos dependem de decisões diferentes: enquanto uma faltar, nenhum documento é pedido (como no compositor)", async () => {
    const mixed: TemplateNode2 = { t: "choice", groupKey: "misto", mode: "exactly-one", branches: [
      { key: "A", when: isDoc("TR"), children: [ref("TR", "termo-referencia", 1)] },
      { key: "B", when: { op: "eq", var: "controle.detalhado", value: true }, children: [ref("PROJETO_BASICO", "projeto-basico", 2)] },
    ] };
    const sources = { PROCESS: { organizationId: ORG_A, data: { object: "x", definition: "TR" } } };
    expect(docRefActivation(ORG_A, astOf(mixed), catalog, sources as never)).toEqual({ TR: "PENDING", PROJETO_BASICO: "PENDING" });
    expect(docRefActivation(ORG_A, astOf(mixed), catalog, { PROCESS: { organizationId: ORG_A, data: { object: "x", definition: "TR", detailed: false } } } as never)).toEqual({ TR: "ACTIVE", PROJETO_BASICO: "INACTIVE" });
  });
  it("o que a tela pede acompanha a regra: fora de ramo é obrigatório; só em ramo é condicional", () => {
    const needs = (ast: TemplateAST2) => officialReferenceNeeds({ revision: publishedRevision2({ ast, catalog }), catalog });
    expect(needs(astOf(annex))).toEqual([{ kind: "PROJETO_BASICO", required: false }, { kind: "TR", required: false }]);
    expect(needs(astOf(annex, ref("TR", "tr-sempre", 3)))).toEqual([{ kind: "PROJETO_BASICO", required: false }, { kind: "TR", required: true }]);
    expect(needs(astOf(ref("TR", "tr", 1)))).toEqual([{ kind: "TR", required: true }]);
  });
});
