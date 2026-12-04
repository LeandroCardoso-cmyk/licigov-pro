/**
 * Prompt 12 (GOV-017) — MySQL 8 REAL, órgãos SINTÉTICOS 960905/960906. Só roda com DATABASE_URL; nunca toca dados reais.
 *
 *   K1. o conhecimento institucional (Knowledge Graph) recuperado para o órgão A é só do órgão A (e vice-versa);
 *   K2. a sugestão de justificativa do órgão A não recebe evidência do órgão B nem processo fictício no contexto
 *       enviado à IA, e nada é persistido como justificativa (aceite humano preservado).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { runMigrations, validateSchema } from "../../bootstrap";
import { createKnowledgeNode } from "../../domain/knowledgeNode";
import { retrieveFromKnowledgeGraph } from "../../services/institutionalRetrievalService";
import { createDirectProcurementWorkspace } from "../../domain/directProcurementWorkspace";
import { insertDirectProcurementWorkspace, getContractJustification } from "../../db/directProcurement";
import { generateContractJustification } from "../../services/directProcurementService";

const DB = process.env.DATABASE_URL;
const ORG_A = 960905;
const ORG_B = 960906;
const CORR = "prompt12-mysql";
const RUN = Date.now().toString(36);
const TABLES = ["knowledge_nodes", "process_timeline", "contract_justifications", "direct_procurement_workspaces"];

let conn: mysql.Connection;

async function cleanup() {
  for (const org of [ORG_A, ORG_B]) {
    for (const t of TABLES) await conn.execute(`DELETE FROM ${t} WHERE organization_id = ?`, [org]).catch(() => {});
  }
}

describe.skipIf(!DB)("Prompt 12 — isolamento do conhecimento institucional e integridade da sugestão (MySQL 8)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await validateSchema(conn);
    for (const id of [ORG_A, ORG_B]) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE nome = VALUES(nome)", [id, `P12 sintético ${id}`, `p12-${id}`]);
    }
    await cleanup();
    // Semeado por SQL parametrizado: `insertKnowledgeNode` grava `created_at` em ISO e falha no MySQL 8 estrito
    // (defeito preexistente do writer do grafo, registrado no backlog do Prompt 12 — fora do escopo desta correção).
    for (const [org, label] of [[ORG_A, "Conhecimento do órgão A"], [ORG_B, "Segredo do órgão B"]] as const) {
      const n = createKnowledgeNode({ organizationId: org, nodeType: "processo", title: `limpeza sintetico ${org} ${RUN}`, description: label, confidence: 0.9, source: "teste", correlationId: CORR });
      await conn.execute(
        "INSERT INTO knowledge_nodes (id, organization_id, node_type, title, normalized_title, description, aliases, metadata, confidence, source, version, active, correlation_id) VALUES (?, ?, ?, ?, ?, ?, '[]', '{}', 0.9, 'teste', 1, 1, ?)",
        [n.id, org, n.nodeType, n.title, n.normalizedTitle, label, CORR],
      );
    }
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanup();
    await conn.end();
  });

  it("K1) cada órgão recupera só o próprio conhecimento institucional", async () => {
    const a = JSON.stringify(await retrieveFromKnowledgeGraph("limpeza sintetico", ORG_A));
    const b = JSON.stringify(await retrieveFromKnowledgeGraph("limpeza sintetico", ORG_B));
    expect(a).toContain("órgão A");
    expect(a).not.toContain("órgão B");
    expect(b).toContain("órgão B");
    expect(b).not.toContain("órgão A");
  }, 60_000);

  it("K2) contexto enviado à IA do órgão A: sem dado do órgão B, sem processo fictício; nada persistido", async () => {
    const ws = createDirectProcurementWorkspace({
      organizationId: ORG_A, processNumber: `SINT-P12/${RUN}`, object: "Aquisição de materiais de limpeza e higiene",
      procurementType: "dispensa", startOption: "sem_dfd", responsibleUser: 41, correlationId: CORR,
    });
    await insertDirectProcurementWorkspace(ws);
    const prompts: string[] = [];
    const res = await generateContractJustification({
      workspaceId: ws.id, organizationId: ORG_A, correlationId: CORR, actorUserId: 41,
      invoke: async (prompt) => {
        prompts.push(prompt);
        return JSON.stringify({ need: "Necessidade [REVISAR: quantidades]", publicInterest: "", motivation: "Motivação [REVISAR: estoque]", legalFoundation: "art. 75 da Lei nº 14.133/2021", benefits: "", alternatives: "", rationale: "r", pendingFacts: ["quantidades"] });
      },
    });
    expect(prompts).toHaveLength(1);
    for (const f of ["Segredo do órgão B", "2024/0042", "2024/0078", "TR-2024/0001", "TR-2024/0015"]) expect(prompts[0]).not.toContain(f);
    expect(prompts[0]).toContain(`Processo nº SINT-P12/${RUN}`);
    expect(res.suggestion?.need).toContain("[REVISAR: quantidades]");
    expect(res.recommendation.analysis.state).toBe("completed");
    expect(await getContractJustification(ws.id, ORG_A)).toBeNull();
  }, 120_000);
});
