/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ADOPTION-FAST-01 (achado da auditoria independente, P1) — contrato derivado de Contratação Direta RATIFICADA: o processo de origem do contrato
 * é o workspace da Direta, cuja instrução fica protegida após a ratificação. A resolução de trecho do TERMO DO CONTRATO (alvo por id) não é
 * edição da instrução e precisa funcionar; a edição de documentos da instrução continua recusada (trava intacta). MySQL real, tenant SINTÉTICO.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { runMigrations } from "../../bootstrap";
import { createGeneratedDocument, draftContentHash } from "../../domain/generatedDocument";
import { insertGeneratedDocument } from "../../db/procurement";
import { applyTemplateSlotResolutionEdit } from "../../services/procurementProcessService";

const DB = process.env.DATABASE_URL;
const ORG = 996911;
const RUN = Date.now().toString(36);

describe.skipIf(!DB)("ADOPTION-FAST-01 — resolução de trecho em contrato de origem Direta ratificada (MySQL real)", () => {
  let conn: mysql.Connection;
  const U = { operator: 0, manager: 0 };
  const cleanup = async () => {
    for (const t of ["generated_document_edits", "generated_documents", "process_events", "idempotency_keys"]) {
      const col = t === "idempotency_keys" ? "organizationId" : "organization_id";
      await conn.query(`DELETE FROM \`${t}\` WHERE \`${col}\` = ?`, [ORG]).catch(() => {});
    }
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const t of ["direct_procurement_workspaces", "contracting_subjects", "institutional_decisions"]) await conn.query(`DELETE FROM \`${t}\` WHERE organization_id = ?`, [ORG]).catch(() => {});
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    await conn.query("DELETE FROM organization_members WHERE organizationId = ?", [ORG]).catch(() => {});
  };
  async function caller(userId: number) {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({ user: { id: userId, role: "user", name: `U${userId}`, email: `af1d-${userId}@teste.local` }, req: { headers: { "x-organization-id": String(ORG) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-af1d-${userId}-${RUN}` } as never);
  }

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanup();
    await conn.query("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [ORG, "Org sintética AF1D", `af1d-sintetica-${ORG}`]);
    for (const [k, role] of [["operator", "operator"], ["manager", "manager"]] as const) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, 'user')", [`af1d-${k}-${RUN}`, `AF1D ${k}`, `af1d-${k}-${RUN}@teste.local`]);
      U[k] = r.insertId;
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [ORG, r.insertId, role]);
    }
  }, 120_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanup();
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`af1d-%-${RUN}`]).catch(() => {});
    await conn.end();
  });

  it("instrução ratificada protege a instrução, mas não o termo do contrato (alvo por id)", async () => {
    const op = await caller(U.operator);
    const mgr = await caller(U.manager);
    const ws = (await op.directProcurement.createProcess({ processNumber: `AF1D-${RUN}`.slice(0, 20), object: "Contratação direta sintética (MECHANISM_ONLY)", procurementType: "inexigibilidade", startOption: "sem_dfd", legalBasis: "Art. 74, III, f" } as never)).workspace.id as string;
    const cur: any = await mgr.directProcurement.getRatificationDecision({ workspaceId: ws } as never);
    await mgr.directProcurement.ratify({ workspaceId: ws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01", basisReference: "Despacho sintético", justification: "Registro sintético de teste (MECHANISM_ONLY).", expectedRevision: cur.currentRevision, idempotencyKey: `af1d-rat-${RUN}` } as never);

    // Minuta do contrato (termo) com processo = workspace da Direta (origem do contrato) e um documento "edital" no mesmo processo (controle da trava).
    const term = createGeneratedDocument({ processId: ws, organizationId: ORG, kind: "contrato", title: "Minuta do contrato (sintética)", content: "Cláusula X: [REVISAR: trecho pendente] fim.", sources: ["x"], correlationId: `af1d-term-${RUN}` });
    await insertGeneratedDocument(term);
    const instr = createGeneratedDocument({ processId: ws, organizationId: ORG, kind: "edital", title: "Documento da instrução (sintético)", content: "Instrução [REVISAR] fim.", sources: ["x"], correlationId: `af1d-instr-${RUN}` });
    await insertGeneratedDocument(instr);

    const base = { organizationId: ORG, processId: ws, actorUserId: U.manager, correlationId: `af1d-edit-${RUN}`, afterPersist: async () => undefined };
    // Alvo por id (termo do contrato): permitido mesmo com a instrução da Direta ratificada.
    const out = await applyTemplateSlotResolutionEdit({ ...base, content: "Cláusula X: Texto sintético de teste (MECHANISM_ONLY; sem revisão humana). fim.", reason: "template_slot_resolution (MECHANISM_ONLY)",
      expectedContentHash: draftContentHash(term.content), idempotencyKey: `af1d-key-ok-${RUN}`, target: { draftId: term.id, kind: "contrato" } });
    expect(out.replayed).toBe(false);
    expect(out.document.content).toContain("Texto sintético de teste");
    // Sem alvo (documento do processo — aqui o da instrução): a trava da instrução protegida continua valendo e nada é gravado.
    const before = (await conn.query<mysql.RowDataPacket[]>("SELECT content FROM generated_documents WHERE id = ?", [instr.id]))[0][0].content;
    await expect(applyTemplateSlotResolutionEdit({ ...base, content: "Instrução editada fim.", reason: "template_slot_resolution (MECHANISM_ONLY)",
      expectedContentHash: draftContentHash(instr.content), idempotencyKey: `af1d-key-blocked-${RUN}` })).rejects.toMatchObject({ message: expect.stringMatching(/instru|protegid|ratific/i) });
    expect((await conn.query<mysql.RowDataPacket[]>("SELECT content FROM generated_documents WHERE id = ?", [instr.id]))[0][0].content).toBe(before);
  }, 120_000);
});
