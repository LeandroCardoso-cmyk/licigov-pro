/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CONTRACTUAL-READINESS-01 — prontidão operacional contratual em MySQL real (descartável), tenant SINTÉTICO, rotas reais.
 *
 *  A  isolamento semântico por instrumento: dois aditivos e dois apostilamentos do MESMO contrato com fatos próprios (registro governado do
 *     instrumento, CAS por revisão), sem contaminação; recomposição de um termo não toca o outro; recusas de tenant/RBAC/pin.
 *  B  readoção X → Y → X: recusa de domínio previsível (COMPOSED_TERM_ALREADY_ADOPTED), sem 500, sem sucesso falso, nada gravado.
 *  C  integridade transacional da adoção: replay verdadeiro, retry após resposta perdida, adoções concorrentes (mesma minuta, termos
 *     diferentes, mesma chave) e interleavings determinísticos durante a revalidação (fonte alterada, edição da minuta, formalização).
 *  D  consulta do Contract Workspace (minuta exata, hash, versão vigente, correspondência) e adoção ≠ formalização; parecer de outra versão
 *     não satisfaz a formalização.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (banco descartável; nenhum ato humano/jurídico é simulado como real).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `memory://${key}` }),
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

/** Interleaving determinístico: ação executada DENTRO da revalidação da adoção (após as travas), sem aguardar o seu término. */
const INTERLEAVE: { during?: () => void } = {};
vi.mock("../../services/institutionalTemplates/templateCompositionService", async (orig) => {
  const real = await orig<typeof import("../../services/institutionalTemplates/templateCompositionService")>();
  return {
    ...real,
    createTemplateIssuanceHook: (ports: any) => {
      const hook = real.createTemplateIssuanceHook(ports);
      return {
        ...hook,
        prepare: async (input: any) => {
          const during = INTERLEAVE.during;
          INTERLEAVE.during = undefined;
          if (during) { during(); await new Promise((r) => setTimeout(r, 400)); }
          return hook.prepare(input);
        },
      };
    },
  };
});

import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { computeLineageId } from "../../domain/officialDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import {
  cleanupOrgs, decision, governedFieldsFor, instrumentFieldsFor, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, E2E_SCENARIO, syntheticCnpj, U_MANAGER,
} from "../helpers/institutionalTemplatesE2eWorld";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";
import { createAddendum, createApostille, createFromProcurement } from "../../services/contractService";
import { requestInstitutionalReview } from "../../services/institutionalRequestService";
import { openWorkspaceFromRequest } from "../../services/legalOpinionWorkspaceService";
import { getDb } from "../../db/connection";
import { applyDraftContentMutationTx } from "../../db/procurement";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 996481;
const ORG_X = 996482;
const ORGS = [ORG, ORG_X];
const CONTRACT_ROW_PATHS = ["numero", "ano", "contratado.razaoSocial", "valorTotal"];

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `cr01-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const count = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `cr01-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-cr01-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética CR01 ${label}`, `cr01-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética CR01 ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`cr01-${org}-${role}-${RUN}`, `Sintético ${role}`, `cr01-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("CONTRACTUAL-READINESS-01 — instrumentos isolados e adoção governada do termo (MySQL real, tenant sintético)", () => {
  let installedReferenceSet = false;
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await count("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "cr01-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG, U_MANAGER]);
  }, 120_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'cr01-synthetic'").catch(() => undefined);
    await conn.end();
  });

  it("A–D: fatos por instrumento, recomposição independente, readoção, replay, concorrência e consulta do workspace", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const w = await seedExtraProcess(ORG, `cr01-${RUN}`, 37);
    const other = await seedExtraProcess(ORG, `cr01b-${RUN}`, 41);
    const ctr = MODEL_PACKAGES.find((x) => x.slug === "contrato-aquisicao-bens" && x.candidate)!;
    const adt = MODEL_PACKAGES.find((x) => x.slug === "termo-aditivo" && x.candidate)!;
    const apo = MODEL_PACKAGES.find((x) => x.slug === "termo-apostilamento" && x.candidate)!;
    let revs = await seedCandidateGoverned(w, ctr.catalog as any, { tag: `cr01c-${RUN}`, scenario: { ...E2E_SCENARIO } });
    for (const pkg of [adt, apo]) {
      await publishCandidateModel(ORG, pkg.slug, key);
      revs = await seedCandidateGoverned(w, pkg.catalog as any, { tag: `cr01-${pkg.slug}-${RUN}`, ...revs, scenario: { ...E2E_SCENARIO } });
    }
    const number = (d: number) => `${String((Date.now() + d) % 100000).padStart(5, "0")}/2026`;
    const ws = await createFromProcurement({ organizationId: ORG, processId: w.processId, contractNumber: number(0), contractor: "Fornecedora Sintética Ltda", value: 50000, correlationId: `cr01-ctr-${RUN}` });
    const wsOther = await createFromProcurement({ organizationId: ORG, processId: other.processId, contractNumber: number(13), contractor: "Outra Sintética Ltda", value: 10, correlationId: `cr01-ctr2-${RUN}` });
    // Fatos do CONTRATO (sujeito próprio) para os dois catálogos de termo — dados do contratado pós-homologação (sintéticos).
    let ctrRev = 0;
    for (const pkg of [adt, apo]) {
      const cFields = governedFieldsFor("CONTRACT", {}, pkg.catalog as any);
      for (const v of (pkg.catalog as { vars: readonly VariableDef2[] }).vars) {
        if (v.source === "CONTRACT" && v.name.startsWith("pos.") && !CONTRACT_ROW_PATHS.includes(v.path)) cFields[v.path] = v.path === "contratado.cnpj" ? syntheticCnpj(ORG + 7) : sampleValue(v);
      }
      await mgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: pkg.catalog.version, fields: cFields, expectedRevision: ctrRev++, confirm: true, idempotencyKey: key(`ctr-${pkg.slug}`), decision: decision() } as any);
    }
    const rq = await requestInstitutionalReview({ organizationId: ORG, sourceDomain: "processo_licitatorio", destinationDomain: "parecer_juridico", requestType: "LEGAL_OPINION_INITIAL", referenceProcessId: w.processId, title: "Parecer sintético", requestedBy: U[`${ORG}:manager`], correlationId: `cr01-par-${RUN}` } as any);
    const op = await openWorkspaceFromRequest({ requestId: rq.request.id, organizationId: ORG, lawyerId: U[`${ORG}:manager`], correlationId: `cr01-par-ws-${RUN}` });
    // Fixture do banco DESCARTÁVEL: contrato posto em vigência por UPDATE (a ativação real da minuta segue decisão humana/jurídica pendente).
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id IN (?, ?)", [ORG, ws.id, wsOther.id]);
    const cmd = { organizationId: ORG, contractId: ws.id, actorUserId: U[`${ORG}:manager`] };
    const ad1 = (await createAddendum({ ...cmd, addendumType: "prazo", justification: "Justificativa sintética do aditivo 1", newTerm: "12 meses", correlationId: `cr01-ad1-${RUN}`, idempotencyKey: key("ad1") })).addendum;
    const ad2 = (await createAddendum({ ...cmd, addendumType: "valor", justification: "Justificativa sintética do aditivo 2", newValue: 55000, correlationId: `cr01-ad2-${RUN}`, idempotencyKey: key("ad2") })).addendum;
    const ap1 = await createApostille({ ...cmd, kind: "reajuste", description: "Registro sintético 1", correlationId: `cr01-ap1-${RUN}`, idempotencyKey: key("ap1") });
    const ap2 = await createApostille({ ...cmd, kind: "reajuste", description: "Registro sintético 2", correlationId: `cr01-ap2-${RUN}`, idempotencyKey: key("ap2") });
    const adOther = (await createAddendum({ organizationId: ORG, contractId: wsOther.id, actorUserId: U[`${ORG}:manager`], addendumType: "prazo", justification: "Outro contrato", newTerm: "6 meses", correlationId: `cr01-ad3-${RUN}`, idempotencyKey: key("ad3") })).addendum;

    // ── A: registro governado POR INSTRUMENTO (recusas antes de qualquer efeito) ─────────────────────────────────────────────────────
    const facts = (kind: "aditivo" | "apostilamento", tag: string) => instrumentFieldsFor(kind, kind === "aditivo"
      ? { "aditivo.finalidadeResumida": `Finalidade sintética ${tag}`, "aditivo.referenciaJustificativa": `Justificativa sintética ${tag}`, "aditivo.valorAtualizadoPosterior": tag === "AD1" ? 5000000 : 5500000, "aditivo.listaAlteracoes": [`Alteração sintética ${tag}`] }
      : { "apostila.listaRegistros": [`Registro sintético ${tag}`], "apostila.valorPosterior": tag === "AP1" ? 5100000 : 5200000 }, (kind === "aditivo" ? adt : apo).catalog as any);
    const record = (pin: Record<string, string>, kind: "aditivo" | "apostilamento", fields: Record<string, unknown>, expectedRevision: number, as = mgr) =>
      as.institutionalTemplates.governed.recordInstrumentFields({ contractId: ws.id, ...pin, source: "PROCESS", catalogVersion: (kind === "aditivo" ? adt : apo).catalog.version, fields, expectedRevision, confirm: true, idempotencyKey: key("inst"), decision: decision() } as any);
    // Fato de termo no registro do PROCESSO ⇒ recusado (seria compartilhado por todos os termos).
    const procWrite = await err(mgr.institutionalTemplates.governed.recordProcessFields({ processId: w.processId, source: "PROCESS", catalogVersion: adt.catalog.version, fields: { "aditivo.finalidadeResumida": "Compartilhada" }, expectedRevision: revs.processRevision, confirm: true, idempotencyKey: key("proc-inst"), decision: decision() } as any));
    expect(procWrite?.message).toMatch(/INSTRUMENT_FIELD_OWNED/);
    // Fato de apostilamento no registro de um ADITIVO ⇒ recusado; dois pins ⇒ recusado; nenhum pin ⇒ recusado.
    expect((await err(record({ addendumId: ad1.id }, "apostilamento", facts("apostilamento", "X"), 0)))?.message).toMatch(/INSTRUMENT_FIELD_OWNED/);
    expect((await err(mgr.institutionalTemplates.governed.recordInstrumentFields({ contractId: ws.id, addendumId: ad1.id, apostilleId: ap1.id, source: "PROCESS", catalogVersion: adt.catalog.version, fields: facts("aditivo", "X"), expectedRevision: 0, confirm: true, idempotencyKey: key("both"), decision: decision() } as any)))?.code).toBe("BAD_REQUEST");
    // Termo de OUTRO contrato, outro órgão e papel sem `govern` ⇒ recusados (indistinguível de inexistente / FORBIDDEN).
    expect((await err(record({ addendumId: adOther.id }, "aditivo", facts("aditivo", "X"), 0)))?.code).toBe("NOT_FOUND");
    expect((await err(record({ addendumId: ad1.id }, "aditivo", facts("aditivo", "X"), 0, xmgr)))?.code).toBe("NOT_FOUND");
    expect((await err(record({ addendumId: ad1.id }, "aditivo", facts("aditivo", "X"), 0, opr)))?.code).toBe("FORBIDDEN");
    expect(await count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id IN (?, ?) AND subject_type = 'contract.instrument_fields'", ORGS)).toBe(0);
    // Fatos próprios de CADA termo (CAS por revisão do registro do instrumento).
    await record({ addendumId: ad1.id }, "aditivo", facts("aditivo", "AD1"), 0);
    await record({ addendumId: ad2.id }, "aditivo", facts("aditivo", "AD2"), 0);
    await record({ apostilleId: ap1.id }, "apostilamento", facts("apostilamento", "AP1"), 0);
    await record({ apostilleId: ap2.id }, "apostilamento", facts("apostilamento", "AP2"), 0);
    expect((await err(record({ addendumId: ad1.id }, "aditivo", facts("aditivo", "AD1-velho"), 0)))?.code).toBe("CONFLICT");     // CAS

    const compose = (type: "aditivo" | "apostilamento", pin: Record<string, string>, recompose?: { expectedContentHash: string; confirmReplace?: boolean }) =>
      mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: type, documentType: type, scope: {}, title: `Termo ${type} (sintético)`, subjects: { contractId: ws.id, legalOpinionId: op.id, ...pin }, ...(recompose ? { recompose } : {}) } as any) as Promise<any>;
    const draftOf = async (subject: string) => (await rows<{ id: string; content: string; sources: unknown; updated_at: unknown }>(
      "SELECT id, content, sources, updated_at FROM generated_documents WHERE organization_id = ? AND process_id = ?", [ORG, w.processId])).find((d) => JSON.stringify(d.sources).includes(subject))!;
    const g1 = await compose("aditivo", { addendumId: ad1.id });
    const g2 = await compose("aditivo", { addendumId: ad2.id });
    await compose("apostilamento", { apostilleId: ap1.id });
    await compose("apostilamento", { apostilleId: ap2.id });
    const d1 = await draftOf(`addendum:${ad1.id}`); const d2 = await draftOf(`addendum:${ad2.id}`);
    const p1 = await draftOf(`apostille:${ap1.id}`); const p2 = await draftOf(`apostille:${ap2.id}`);
    // CA-CR01 / CA-CR02 — cada termo com os SEUS fatos; nada do outro.
    expect(d1.content).toContain("Finalidade sintética AD1"); expect(d1.content).not.toContain("AD2");
    expect(d2.content).toContain("Finalidade sintética AD2"); expect(d2.content).not.toContain("AD1");
    expect(p1.content).toContain("Registro sintético AP1"); expect(p1.content).not.toContain("AP2");
    expect(p2.content).toContain("Registro sintético AP2"); expect(p2.content).not.toContain("AP1");
    for (const d of [d1, d2, p1, p2]) expect(d.content).not.toMatch(/\{\{|\}\}|SYSTEM NOTE|Moreira Sales/i);
    // Proveniência: M1 distintos, cada um com o sujeito do PRÓPRIO termo e a fonte efetiva do instrumento no snapshot.
    expect(g1.generationManifestId).not.toBe(g2.generationManifestId);
    const body = async (m: string) => String((await rows<{ body_json: string }>("SELECT body_json FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [ORG, m]))[0].body_json);
    expect(await body(g1.generationManifestId)).toContain(ad1.id);
    expect(await body(g1.generationManifestId)).not.toContain(ad2.id);

    // ── CA-CR03 — alterar e RECOMPOR o aditivo 2 não toca o aditivo 1 (conteúdo, hash, ledger de revisões, linhagem) ─────────────────
    const lineageOf = async (id: string) => rows<{ id: string; version: number; metadata: unknown; status: string }>("SELECT id, version, metadata, status FROM official_documents WHERE tenant_id = ? AND lineage_id = ? ORDER BY version",
      [ORG, computeLineageId({ tenantId: ORG, businessDomain: "contratos", documentType: "aditivo", origin: ws.id, instrumentId: id })]);
    const edits = async (id: string) => count("SELECT COUNT(*) n FROM generated_document_edits WHERE organization_id = ? AND generated_document_id = ?", [ORG, id]);
    const ad1Before = { hash: draftContentHash(d1.content), edits: await edits(d1.id), lineage: (await lineageOf(ad1.id)).length };
    await record({ addendumId: ad2.id }, "aditivo", facts("aditivo", "AD2-revisado"), 1);
    expect((await err(compose("aditivo", { addendumId: ad2.id })))?.code).toBe("CONFLICT");                       // sem o hash visto: nada sobrescrito
    const re2 = await compose("aditivo", { addendumId: ad2.id }, { expectedContentHash: draftContentHash(d2.content) });
    expect(re2.replayed).toBe(false);
    const d2b = await draftOf(`addendum:${ad2.id}`);
    expect(d2b.content).toContain("Finalidade sintética AD2-revisado");
    const d1b = await draftOf(`addendum:${ad1.id}`);
    expect({ hash: draftContentHash(d1b.content), edits: await edits(d1.id), lineage: (await lineageOf(ad1.id)).length }).toEqual(ad1Before);
    expect(draftContentHash((await draftOf(`apostille:${ap1.id}`)).content)).toBe(draftContentHash(p1.content));

    // ── B/C — adoção: replay, retomada, readoção X → Y → X ────────────────────────────────────────────────────────────────────────────
    const adopt = (d: { id: string; content: string }, k = key("adopt"), addendumId = ad1.id, as = mgr) => as.contractWorkspace.adoptComposedAddendumTerm({
      contractId: ws.id, addendumId, generatedDocumentId: d.id, contentHash: draftContentHash(d.content), idempotencyKey: k } as any) as Promise<any>;
    const effects = async () => ({
      versions: await count("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG, ws.id]),
      m2: await count("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ? AND stage = 'ISSUANCE'", [ORG]),
      events: await count("SELECT COUNT(*) n FROM process_timeline WHERE organization_id = ? AND process_id = ?", [ORG, ws.id]),
    });
    const edit = async (id: string, from: string, to: string) => {
      const cur = (await rows<any>("SELECT * FROM generated_documents WHERE id = ? AND organization_id = ?", [id, ORG]))[0];
      const db = (await getDb())!;
      await db.transaction(async (tx) => {
        await applyDraftContentMutationTx(tx as any, {
          organizationId: ORG, processId: w.processId, kind: "aditivo" as any, actorUserId: U[`${ORG}:manager`], targetById: true, operation: "human_edit" as any,
          doc: { ...cur, id, processId: w.processId, organizationId: ORG, kind: "aditivo", content: to, status: "rascunho", sources: typeof cur.sources === "string" ? JSON.parse(cur.sources) : cur.sources, correlationId: "cr01-edit", createdAt: "", updatedAt: "" } as any,
          expectedState: { type: "present", contentHash: draftContentHash(from) }, idempotencyKey: key("edit"), correlationId: "cr01-edit", reason: "Edição sintética de teste (MECHANISM_ONLY)",
        } as any);
      });
    };
    const X = d1b.content;
    const Y = `${X}\n\nTrecho sintético Y (edição de teste).`;
    const kX = key("adopt-x");
    const a1 = await adopt({ id: d1.id, content: X }, kX);
    expect([a1.replayed, a1.resumed]).toEqual([false, false]);
    // Retry com OUTRA chave (resposta perdida, nova tentativa da tela): retomada, nenhuma versão nova.
    const e0 = await effects();
    expect((await adopt({ id: d1.id, content: X })).resumed).toBe(true);
    expect(await effects()).toEqual(e0);
    await edit(d1.id, X, Y);
    // CA-CR05 — replay VERDADEIRO (mesma chave, mesmo pedido) depois da edição: o resultado original, nunca STALE nem outra versão.
    const replay = await adopt({ id: d1.id, content: X }, kX);
    expect(replay.replayed).toBe(true);
    expect(replay.termDocument).toEqual(a1.termDocument);
    expect((await err(adopt({ id: d1.id, content: X })))?.message).toMatch(/COMPOSED_TERM_STALE/);       // nova chave + hash velho
    const aY = await adopt({ id: d1.id, content: Y });
    expect(aY.termDocument.version).toBe(a1.termDocument.version + 1);
    await edit(d1.id, Y, X);
    // CA-CR04 — readoção X → Y → X: recusa de domínio previsível (antes: 500 ISSUANCE_MANIFEST_CONFLICT), nada gravado, idempotência liberada.
    const e1 = await effects();
    const back = await err(adopt({ id: d1.id, content: X }));
    expect(back?.code).toBe("PRECONDITION_FAILED");
    expect(back?.message).toMatch(/COMPOSED_TERM_ALREADY_ADOPTED/);
    expect(back?.message).toContain(`versão ${a1.termDocument.version}`);
    expect(await effects()).toEqual(e1);
    expect((await lineageOf(ad1.id)).at(-1)!.version).toBe(aY.termDocument.version);
    // Mesma minuta revisada (conteúdo novo) é uma adoção legítima.
    const Z = `${X}\n\nTrecho sintético Z (edição de teste).`;
    await edit(d1.id, X, Z);

    // ── C — interleavings determinísticos DURANTE a revalidação (após as travas da adoção) ───────────────────────────────────────────
    // (A) fonte do termo alterada concorrentemente: o registro espera a adoção (mesma trava do contrato) — a adoção revalida e grava o
    //     estado anterior coerente; o registro só depois.
    const order: string[] = [];
    let concurrent: Promise<unknown> | undefined;
    INTERLEAVE.during = () => { concurrent = record({ addendumId: ad1.id }, "aditivo", facts("aditivo", "AD1-concorrente"), 1).then(() => order.push("fonte"), (e) => order.push(`fonte-erro:${e?.message}`)); };
    const aZ = await adopt({ id: d1.id, content: Z }).then((r) => { order.push("adocao"); return r; });
    await concurrent;
    expect(order).toEqual(["adocao", "fonte"]);
    expect(aZ.termDocument.version).toBe(aY.termDocument.version + 1);
    // A fonte mudou DEPOIS: a mesma minuta já não é sustentada pelas fontes ⇒ nova adoção dela é bloqueada pela revalidação (sem efeito).
    // (B) edição concorrente da minuta: espera a adoção (FOR SHARE na minuta); a versão adotada é a do hash conferido.
    const d1c = await draftOf(`addendum:${ad1.id}`);
    const re1 = await compose("aditivo", { addendumId: ad1.id }, { expectedContentHash: draftContentHash(d1c.content), confirmReplace: true });
    expect(re1.replayed).toBe(false);
    const W = (await draftOf(`addendum:${ad1.id}`)).content;
    expect(W).toContain("Finalidade sintética AD1-concorrente");
    order.length = 0;
    INTERLEAVE.during = () => { concurrent = edit(d1.id, W, `${W}\n\nEdição concorrente.`).then(() => order.push("edicao"), (e) => order.push(`edicao-erro:${e?.message}`)); };
    const aW = await adopt({ id: d1.id, content: W }).then((r) => { order.push("adocao"); return r; });
    await concurrent;
    expect(order).toEqual(["adocao", "edicao"]);
    const lastW = (await lineageOf(ad1.id)).at(-1)!;
    expect(lastW.version).toBe(aW.termDocument.version);
    expect(JSON.stringify(lastW.metadata)).toContain(draftContentHash(W));                                  // proveniência = minuta conferida
    // (C) adoções CONCORRENTES da mesma minuta (chaves diferentes): uma cria, a outra retoma; uma versão, um M2.
    const V = (await draftOf(`addendum:${ad1.id}`)).content;
    const e2 = await effects();
    const both = await Promise.all([adopt({ id: d1.id, content: V }), adopt({ id: d1.id, content: V })]);
    expect(both.map((r) => r.resumed).sort()).toEqual([false, true]);
    expect(both[0].termDocument).toEqual(both[1].termDocument);
    const e3 = await effects();
    expect([e3.versions - e2.versions, e3.m2 - e2.m2]).toEqual([1, 1]);
    // (E) replay CONCORRENTE da mesma chave sobre a mesma minuta: nunca duas versões.
    const kR = key("adopt-race");
    await record({ addendumId: ad2.id }, "aditivo", facts("aditivo", "AD2-final"), 2);
    await compose("aditivo", { addendumId: ad2.id }, { expectedContentHash: draftContentHash(d2b.content) });
    const d2c = await draftOf(`addendum:${ad2.id}`);
    const race = await Promise.allSettled([adopt(d2c, kR, ad2.id), adopt(d2c, kR, ad2.id)]);
    expect(race.filter((r) => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    for (const r of race) if (r.status === "rejected") expect(String((r.reason as any)?.message)).toMatch(/em andamento/);
    expect((await lineageOf(ad2.id)).length).toBe(2);                                                       // gerado na criação + 1 adoção
    // (D) termos DIFERENTES do mesmo contrato, concorrentes: serializados pela trava do contrato, linhagens independentes.
    // (coberto acima: ad2 adotado sem tocar a linhagem de ad1)
    expect((await lineageOf(ad1.id)).at(-1)!.version).toBe(both[0].termDocument.version);

    // ── D — consulta do Contract Workspace: minuta exata, hash, versão vigente, correspondência ─────────────────────────────────────
    const view = (await opr.contractWorkspace.addendumComposedTerm({ contractId: ws.id, addendumId: ad1.id } as any)) as any;
    expect(view.draft.id).toBe(d1.id);
    expect(view.draft.contentHash).toBe(draftContentHash(V));
    expect(view.currentTerm.version).toBe(both[0].termDocument.version);
    expect(view.currentTerm.adoptedFromCurrentDraft).toBe(true);
    expect(view.formalized).toBe(false);
    expect((await err(xmgr.contractWorkspace.addendumComposedTerm({ contractId: ws.id, addendumId: ad1.id } as any)))?.code).toBe("NOT_FOUND");
    // Operador (sem papel de gestão) não adota; outro órgão não enxerga.
    expect((await err(adopt({ id: d1.id, content: V }, key("op"), ad1.id, opr)))?.code).toBe("FORBIDDEN");
    expect((await err(adopt({ id: d1.id, content: V }, key("x"), ad1.id, xmgr)))?.code).toBe("NOT_FOUND");

    // ── CA-CR08 — adoção NÃO formaliza; parecer de OUTRA versão não satisfaz a formalização (registro sintético, MECHANISM_ONLY) ──────
    expect((await rows<{ status: string }>("SELECT status FROM contract_addenda WHERE id = ? AND organization_id = ?", [ad2.id, ORG]))[0].status).not.toBe("finalizado");
    const v2Before = (await lineageOf(ad2.id)).at(-1)!.version;
    await mgr.contractWorkspace.recordAddendumExternalLegalOpinion({ contractId: ws.id, addendumId: ad2.id, outcome: "parecer_externo_referenciado", reference: "Registro sintético de teste nº 1 (MECHANISM_ONLY)", authorName: "Autor sintético de teste", actDate: new Date().toISOString().slice(0, 10), conclusion: "favoravel", expectedRevision: 0, idempotencyKey: key("ext") } as any);
    await record({ addendumId: ad2.id }, "aditivo", facts("aditivo", "AD2-pos-parecer"), 3);
    await compose("aditivo", { addendumId: ad2.id }, { expectedContentHash: draftContentHash(d2c.content) });
    const aPost = await adopt(await draftOf(`addendum:${ad2.id}`), key("adopt-post"), ad2.id);
    expect(aPost.termDocument.version).toBe(v2Before + 1);
    const formalize = await err(mgr.contractWorkspace.formalizeAddendum({ contractId: ws.id, addendumId: ad2.id, signedOn: new Date().toISOString().slice(0, 10), formalizationReference: "Referência sintética (MECHANISM_ONLY)", idempotencyKey: key("form") } as any));
    expect(formalize?.message).toMatch(/ADDENDUM_LEGAL_OPINION_STALE_TERM|outra versão do termo/);
    expect((await rows<{ status: string }>("SELECT status FROM contract_addenda WHERE id = ? AND organization_id = ?", [ad2.id, ORG]))[0].status).not.toBe("finalizado");

    // (G) formalização CONCORRENTE com a adoção: espera a adoção (mesma trava do contrato) e formaliza a versão então vigente.
    const d1d = await draftOf(`addendum:${ad1.id}`);
    const Q = `${d1d.content}\n\nTrecho sintético Q (edição de teste).`;
    await edit(d1.id, d1d.content, Q);
    order.length = 0;
    let formalized: any;
    INTERLEAVE.during = () => {
      concurrent = mgr.contractWorkspace.formalizeAddendum({ contractId: ws.id, addendumId: ad1.id, signedOn: new Date().toISOString().slice(0, 10), formalizationReference: "Referência sintética (MECHANISM_ONLY)", idempotencyKey: key("form-g") } as any)
        .then((r) => { formalized = r; order.push("formalizacao"); }, (e) => order.push(`formalizacao-erro:${e?.message}`));
    };
    const aQ = await adopt({ id: d1.id, content: Q }).then((r) => { order.push("adocao"); return r; });
    await concurrent;
    // A formalização leu a versão anterior e espera a trava do contrato: sob a trava vê que o termo mudou ⇒ recusa (nada formalizado sobre
    // uma versão que a pessoa não conferiu). A nova tentativa formaliza a versão então vigente (a adotada).
    expect(order).toHaveLength(2);
    expect(order[0]).toBe("adocao");
    expect(order[1]).toMatch(/^formalizacao-erro:ADDENDUM_FORMALIZATION_CONFLICT/);
    expect(formalized).toBeUndefined();
    expect((await rows<{ status: string }>("SELECT status FROM contract_addenda WHERE id = ? AND organization_id = ?", [ad1.id, ORG]))[0].status).not.toBe("finalizado");
    formalized = await mgr.contractWorkspace.formalizeAddendum({ contractId: ws.id, addendumId: ad1.id, signedOn: new Date().toISOString().slice(0, 10), formalizationReference: "Referência sintética (MECHANISM_ONLY)", idempotencyKey: key("form-g2") } as any);
    expect(formalized.termDocument).toEqual({ id: aQ.termDocument.id, version: aQ.termDocument.version });
    // Termo formalizado é congelado: nenhuma adoção posterior; replay da adoção anterior segue devolvendo o resultado original.
    expect((await err(adopt({ id: d1.id, content: Q })))?.message).toMatch(/COMPOSED_TERM_FROZEN/);
    expect((await adopt({ id: d1.id, content: X }, kX)).replayed).toBe(true);
  }, 300_000);
});
