/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * LICIGOV-FAST MINUTA PRIMEIRO — mundo SINTÉTICO comum às fatias (MySQL descartável, rotas reais, modelos do catálogo da plataforma adotados pelo
 * fluxo real). Oferece o cenário ESCASSO (só o objeto da contratação) e o RICO (unidade requisitante e itens confirmados).
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED. Nenhum dado de órgão real.
 */
import * as mammoth from "mammoth";
import mysql from "mysql2/promise";
import { runMigrations } from "../../bootstrap";
import { approveAndActivateReferenceSet, installGovernedLegalReferenceV1 } from "../../db/legalReference";
import { createDirectProcurementWorkspaceWithInitialEvent } from "../../db/directProcurement";
import { insertProcess } from "../../db/procurement";
import { createDirectProcurementWorkspace } from "../../domain/directProcurementWorkspace";
import { draftContentHash } from "../../domain/generatedDocument";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { createProcurementWorkspace } from "../../domain/procurementProcess";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { cleanupOrgs, decision, publishCandidateModel, seedExtraProcess, setFlag, syntheticCnpj, U_AUTHOR } from "./institutionalTemplatesE2eWorld";

export type MinutaRole = "owner" | "manager" | "operator" | "viewer";
export type BoundKind = "dfd" | "etp" | "tr" | "pesquisa_precos";
export const SYNTHETIC_OBJECT = "Aquisição sintética de material de expediente";

/** `tag` separa execuções e suítes; `orgs` são ids exclusivos da suíte (removidos no início e no fim). */
export async function openMinutaWorld(p: { databaseUrl: string; tag: string; orgs: readonly number[]; stored: ReadonlyMap<string, Buffer> }) {
  const run = Date.now().toString(36);
  const approvalSource = `${p.tag}-synthetic`;
  const users: Record<string, number> = {};
  let seq = 0;
  let installed = false;
  const conn = await mysql.createConnection(p.databaseUrl);
  const key = (t: string) => `${p.tag}-${t}-${run}-${++seq}`.slice(0, 120);
  const rows = async <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, args as never))[0]) as unknown as T[];

  await runMigrations(conn);
  await cleanupOrgs(conn, [...p.orgs]);
  configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
  configureTemplateCompositionPorts(createTemplateCompositionPorts());
  if (Number((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n) === 0) {
    await installGovernedLegalReferenceV1();
    await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource });
    installed = true;
  }

  const caller = async (role: MinutaRole, org = p.orgs[0]): Promise<any> => {
    const { appRouter } = await import("../../routers");
    const id = users[`${org}:${role}`];
    return appRouter.createCaller({
      user: { id, role: "user", name: `Ator ${id}`, email: `${p.tag}-${id}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-${p.tag}-${id}-${++seq}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  };

  for (const org of p.orgs) {
    const name = `Prefeitura Sintética ${p.tag} ${org}`;
    await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1", [org, name, `${p.tag}-${org}`]);
    await saveInstitutionalIdentity(org, { organizationName: name, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
    await setFlag(conn, org, true);
    for (const role of ["owner", "manager", "operator", "viewer"] as const) {
      const handle = `${p.tag}-${org}-${role}-${run}`;
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [handle, `Sintético ${role}`, `${handle}@teste.local`]);
      users[`${org}:${role}`] = r.insertId;
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
    }
    const mgr = await caller("manager", org);
    const modelKeys = PLATFORM_DISTRIBUTION_PINS.filter((x) => x.releasesCandidate).map((x) => x.modelKey);
    const effects = { makeAvailable: true, bind: true };
    const preview = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys, effects });
    await mgr.institutionalTemplates.derivation.adoptCoordinated({
      modelKeys, effects, expectedDigest: preview.digest, confirm: true, idempotencyKey: key("adopt"),
      decision: decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: "Execução sintética de teste (MECHANISM_ONLY)", reason: "Adoção de modelo em teste automatizado — não é ato de órgão real nem aprovação jurídica." }),
    });
  }

  // A distribuição da plataforma não inclui a instrução da Direta: o modelo-base entra pelo ciclo sintético real (registro, aprovação, publicação, vínculo).
  for (const org of p.orgs) await publishCandidateModel(org, "contratacao-direta", key);

  const processNumber = () => `2026/${String((Date.now() + ++seq) % 1_000_000).padStart(6, "0")}`;
  return {
    conn, key, rows, caller,
    /** Licitação só com o objeto: sem unidade, itens, preços, natureza ou decisão. */
    scarceProcess: async (org = p.orgs[0]): Promise<string> => {
      const ws = createProcurementWorkspace({ organizationId: org, processNumber: processNumber(), object: SYNTHETIC_OBJECT, modality: "pregao", startOption: "criar_dfd", responsibleUser: U_AUTHOR, correlationId: key("scarce") });
      await insertProcess(ws);
      return ws.id;
    },
    /** Licitação com unidade requisitante, cotações e itens confirmados pelos serviços reais. */
    richProcess: async (org = p.orgs[0]): Promise<string> => (await seedExtraProcess(org, key("rich"), ++seq, { adjudication: "item" })).processId,
    /** Contratação direta só com o objeto. */
    scarceDirect: async (org = p.orgs[0]): Promise<string> => {
      const correlationId = key("direct");
      const ws = await createDirectProcurementWorkspaceWithInitialEvent(
        createDirectProcurementWorkspace({ organizationId: org, processNumber: processNumber(), object: SYNTHETIC_OBJECT, procurementType: "dispensa", startOption: "criar_dfd", responsibleUser: users[`${org}:manager`], correlationId }),
        { actor: "teste", summary: "workspace sintético", correlationId },
      );
      return ws.id;
    },
    view: (c: any, processId: string, documentKind: BoundKind, extra: Record<string, unknown> = {}): Promise<any> => c.procurementProcess.boundTemplateComposition({ processId, documentKind, ...extra }),
    /** O pedido de UM clique da tela: nenhum dado digitado. */
    compose: (c: any, processId: string, documentKind: string, documentType: string = documentKind, current?: string): Promise<any> => c.institutionalTemplates.compose.generate({
      processId, documentKind, documentType, scope: {}, title: `${documentType} (sintético)`, ...(current ? { recompose: { expectedContentHash: draftContentHash(current) } } : {}),
    }),
    draftOf: async (processId: string, kind: string): Promise<{ id: string; content: string } | undefined> => (await rows("SELECT id, content FROM generated_documents WHERE process_id = ? AND kind = ?", [processId, kind]))[0],
    /** Exporta a minuta exata e devolve os arquivos e o texto extraído do DOCX e do PDF. */
    exportDraft: async (c: any, processId: string, kind: string, extra: Record<string, unknown> = {}) => {
      const target = (await c.procurementProcess.draftExportTargets({ processId, ...extra })).targets.find((t: any) => t.kind === kind);
      const pin = { documentId: target.documentId, revision: target.revisions[0].revision, contentHash: target.revisions[0].contentHash };
      const files = {} as Record<"docx" | "pdf", Buffer>;
      for (const fmt of ["docx", "pdf"] as const) {
        const before = new Set(p.stored.keys());
        await c.procurementProcess.exportDraftSnapshot({ processId, kind, pin, mode: "INDIVIDUAL", formats: [fmt], ...extra });
        files[fmt] = p.stored.get([...p.stored.keys()].find((k) => !before.has(k) && k.endsWith(`.${fmt}`))!)!;
      }
      const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
      const pdf = new PDFParse({ data: new Uint8Array(files.pdf), verbosity: 0 });
      try {
        const flat = (s: string) => s.replace(/\s+/g, " ");
        return { files, docx: flat((await mammoth.extractRawText({ buffer: files.docx })).value), pdf: flat((await pdf.getText()).text) };
      } finally { await pdf.destroy(); }
    },
    /** Tentativa de emissão pela rota real: devolve a recusa do servidor (ou `null`, se emitiu). */
    tryIssue: async (c: any, processId: string, kind: string, extra: Record<string, unknown> = {}): Promise<{ code: string; message: string } | null> => {
      const [d] = await rows("SELECT content FROM generated_documents WHERE process_id = ? AND kind = ?", [processId, kind]);
      return c.procurementProcess.promoteOfficial({ processId, kind, idempotencyKey: key("issue"), expectedContentHash: draftContentHash(d.content), reason: "Verificação de recusa em teste automatizado (MECHANISM_ONLY).", ...extra })
        .then(() => null, (e: { code: string; message: string }) => e);
    },
    issuedCount: async (org = p.orgs[0]): Promise<number> => Number((await rows("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND status = 'emitido'", [org]))[0].n),
    close: async () => {
      await cleanupOrgs(conn, [...p.orgs]);
      if (installed) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = ?", [approvalSource]).catch(() => undefined);
      await conn.end();
    },
  };
}
export type MinutaWorld = Awaited<ReturnType<typeof openMinutaWorld>>;
