/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * COGNITIVE-DOCUMENT-FIDELITY-01 (HF-R04-01) — minuta contratual progressiva contra MySQL REAL (tenant SINTÉTICO, router real).
 *
 * Fixture EQUIVALENTE ao CT01 da HOM-FAST-01/R04 (sem acessar staging): contrato avulso, fornecedor sintético, valor
 * demonstrativo R$ 100,00 e prazo textual "30 dias". Prova, inspecionando CONTEÚDO (não só a existência do arquivo):
 *  - fatos registrados (objeto, fornecedor, R$ 100,00, 30 dias) no conteúdo canônico, na versão oficial e nos bytes PDF/DOCX;
 *  - clausulado operacional (cláusulas numeradas) em vez de "pontos de referência para redigir";
 *  - análise/raciocínio/evidências separados do texto contratual (metadados);
 *  - valor ausente ⇒ pendência (nunca R$ 0,00); prazo textual ⇒ sem datas fictícias;
 *  - resposta da IA inválida ⇒ recusa governada, NENHUMA versão nova, minuta anterior intacta;
 *  - valor inventado pela IA ⇒ [REVISAR]; exatamente 3 execuções cognitivas por geração;
 *  - RBAC (viewer recusado) e isolamento de tenant.
 * Provider simulado (sem chamada paga). Só roda com DATABASE_URL. `CDF01_SAMPLES_DIR` grava as amostras sintéticas.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import * as mammoth from "mammoth";
import { createHash } from "crypto";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { createManualContract, generateContractDocument } from "../../services/contractService";
import { getOfficialDocument, listVersions } from "../../db/officialDocuments";

const DB = process.env.DATABASE_URL;
const ORG = 996801;
const ORG_B = 996802;
const RUN = Date.now().toString(36);
const SAMPLES = process.env.CDF01_SAMPLES_DIR;

let conn: mysql.Connection;
const U = { operator: 0, viewer: 0, operatorB: 0 };
let seq = 0;

async function caller(userId: number, org = ORG) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `cdf-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-cdf-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
const lastStored = (ext: string, org = ORG) => STORED.get([...STORED.keys()].filter((k) => k.endsWith(`.${ext}`) && k.includes(`/${org}/`)).pop()!)!;
async function pdfText(b: Buffer): Promise<string> {
  const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
  const p = new PDFParse({ data: new Uint8Array(b), verbosity: 0 });
  try { return (await p.getText()).text; } finally { await p.destroy(); }
}
/** Normalização para comparar texto de PDF (quebras/hifenização de linha) com DOCX/conteúdo. */
const norm = (s: string) => s.replace(/\*\*/g, "").replace(/^#+\s*/gm, "").replace(/^[-•]\s*/gm, "").replace(/\s+/g, " ").trim();
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

async function cleanup() {
  for (const org of [ORG, ORG_B]) {
    for (const [t, col] of [
      ["official_document_artifacts", "tenant_id"], ["official_document_timeline", "tenant_id"], ["official_documents", "tenant_id"],
      ["contract_ws_documents", "organization_id"], ["contract_workspaces", "organization_id"], ["operational_events", "organization_id"],
      ["process_timeline", "organization_id"], ["activity_logs", "organizationId"], ["idempotency_keys", "organizationId"],
      ["organization_members", "organizationId"],
    ] as const) {
      await conn.execute(`DELETE FROM ${t} WHERE ${col} = ?`, [org]).catch(() => {});
    }
  }
}

/** Resposta simulada por copiloto (seam `invoke`): o redator recebe o schema de cláusulas no prompt; os analistas, texto livre. */
function invokeWith(drafterOutput: string, calls: string[]) {
  return async (prompt: string) => {
    calls.push(prompt);
    return /TAREFA: redigir a MINUTA PROGRESSIVA/.test(prompt) ? drafterOutput : "Análise de apoio (simulada): conferir garantias e dotação orçamentária.";
  };
}

describe.skipIf(!DB)("CDF-01 — minuta contratual progressiva: fatos, clausulado, exportações e governança (MySQL real)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanup();
    for (const org of [ORG, ORG_B]) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética CDF ${org}`, `cdf-sintetica-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`cdf-${k}-${RUN}`, `Sintético ${k}`, `cdf-${k}-${RUN}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG, U.operator, "operator"], [ORG, U.viewer, "viewer"], [ORG_B, U.operatorB, "operator"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanup().catch(() => {});
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`cdf-%-${RUN}`]).catch(() => {});
    await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.end();
  });

  let ct01Id = "";
  let v1DocId = "";

  it("CA-CDF01/02/03/04 — fixture equivalente ao CT01: fatos + clausulado no conteúdo canônico, na versão oficial, no PDF e no DOCX", async () => {
    const ct = await createManualContract({
      organizationId: ORG, contractNumber: `CDF-CT01-${RUN}`, contractor: "Fornecedor Sintético CDF-01",
      object: "[SINTÉTICO CDF-01] Minuta de teste sem contratação ou formalização.", value: 100, term: "Prazo sintético de teste: 30 dias",
      correlationId: "cdf-ct01", createdBy: U.operator,
    });
    ct01Id = ct.id;
    const op = await caller(U.operator);
    // Router real (RBAC operator + tenant) e pipeline cognitivo oficial (provider simulado; sem chamada paga).
    const out: any = await op.contractWorkspace.generateDocuments({ contractId: ct.id, kind: "contrato" });
    v1DocId = out.officialDocumentId;
    const ws = (await rows<{ content: string; metadata: any }>("SELECT content, metadata FROM contract_ws_documents WHERE organization_id = ? AND contract_id = ? ORDER BY created_at DESC LIMIT 1", [ORG, ct.id]))[0]!;
    const official = (await getOfficialDocument(v1DocId, ORG))!;
    // Mesma versão canônica nos dois registros (workspace e documento oficial).
    expect(official.content).toBe(ws.content);
    expect(official.version).toBe(1);
    const c = official.content;
    // CA-CDF01 — fatos registrados reutilizados, sem datas fictícias.
    expect(c).toContain("Fornecedor Sintético CDF-01");
    expect(c).toContain("[SINTÉTICO CDF-01] Minuta de teste");
    expect(c).toContain("- Valor: R$ 100,00");
    expect(c).toContain("Prazo sintético de teste: 30 dias (prazo informado no cadastro; datas de início e término não registradas)");
    expect(c).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
    // CA-CDF02 — clausulado operacional, não referências para redigir.
    expect(c).toMatch(/### CLÁUSULA PRIMEIRA — DO OBJETO/);
    expect(c).toMatch(/### CLÁUSULA SEGUNDA — DO PREÇO E DAS CONDIÇÕES DE PAGAMENTO/);
    expect(c).toContain("O valor do contrato é de R$ 100,00, conforme registrado");
    expect(c).not.toContain("Pontos de referência para a redação das cláusulas");
    // CA-CDF03 — raciocínio/confiança/evidências fora do corpo; análise preservada nos metadados.
    expect(c).not.toMatch(/REASONING|CONFIDENCE|Considere:|"clauses"/);
    const meta = typeof ws.metadata === "string" ? JSON.parse(ws.metadata) : ws.metadata;
    expect(meta.clauseOrigin).toBe("copiloto_redator_revisavel");
    expect(meta.draft).toMatchObject({ clauseCount: 4, sanitizedMarks: 0 });
    expect(String(meta.reasoning)).not.toContain("\"clauses\"");
    expect(out.recommendation.reasoning).not.toContain("\"clauses\"");
    expect(out.recommendation.rejectable).toBe(true);

    // CA-CDF04 — PDF e DOCX da MESMA versão, com paridade textual dos trechos contratuais.
    await op.documentEngine.exportInstitutional({ documentId: v1DocId, format: "docx" });
    const docx = lastStored("docx");
    await op.documentEngine.exportInstitutional({ documentId: v1DocId, format: "pdf" });
    const pdf = lastStored("pdf");
    const docxText = norm((await mammoth.extractRawText({ buffer: docx })).value);
    const pdfTxt = norm(await pdfText(pdf));
    const probes = [
      "Fornecedor Sintético CDF-01", "Valor: R$ 100,00", "Prazo sintético de teste: 30 dias",
      "CLÁUSULA PRIMEIRA — DO OBJETO", "CLÁUSULA QUARTA — DAS OBRIGAÇÕES DAS PARTES", "O valor do contrato é de R$ 100,00, conforme registrado",
      "Pendências para completar a minuta",
    ];
    for (const p of probes) {
      expect(docxText, `docx: ${p}`).toContain(p);
      expect(pdfTxt, `pdf: ${p}`).toContain(p);
    }
    for (const t of [docxText, pdfTxt]) expect(t).not.toMatch(/Pontos de referência para a redação|REASONING|CONFIDENCE/);
    // Ledger de artefatos: os dois formatos registrados para a versão exata (hash dos bytes).
    const arts = await rows<{ format: string; artifact_hash: string; document_version: number }>(
      "SELECT format, artifact_hash, document_version FROM official_document_artifacts WHERE tenant_id = ? AND document_id = ?", [ORG, v1DocId]).catch(() => [] as any[]);
    if (arts.length) {
      expect(new Set(arts.map((a) => a.format))).toEqual(new Set(["docx", "pdf"]));
      expect(arts.find((a) => a.format === "pdf")!.artifact_hash).toBe(sha(pdf));
    }

    if (SAMPLES) {
      mkdirSync(SAMPLES, { recursive: true });
      writeFileSync(join(SAMPLES, "CDF01_CT01_EQUIV_minuta_v1.md"), c);
      writeFileSync(join(SAMPLES, "CDF01_CT01_EQUIV_minuta_v1.docx"), docx);
      writeFileSync(join(SAMPLES, "CDF01_CT01_EQUIV_minuta_v1.pdf"), pdf);
      writeFileSync(join(SAMPLES, "CDF01_CT01_EQUIV_docx_text.txt"), docxText);
      writeFileSync(join(SAMPLES, "CDF01_CT01_EQUIV_pdf_text.txt"), pdfTxt);
      writeFileSync(join(SAMPLES, "manifesto.json"), JSON.stringify({
        natureza: "AMOSTRA SINTÉTICA LOCAL — provider simulado (mock), MySQL descartável; NÃO é documento da homologação de staging; sem revisão humana",
        documento: { versao: official.version, status: official.status, contentHashSha256: sha(c), lineageId: official.lineageId },
        arquivos: {
          "CDF01_CT01_EQUIV_minuta_v1.md": sha(c), "CDF01_CT01_EQUIV_minuta_v1.docx": sha(docx), "CDF01_CT01_EQUIV_minuta_v1.pdf": sha(pdf),
        },
        paridade: probes,
      }, null, 2));
    }
  }, 180_000);

  it("CA-CDF05 — valor e prazo ausentes ⇒ pendências explícitas (nunca R$ 0,00 nem datas)", async () => {
    const ct = await createManualContract({ organizationId: ORG, contractNumber: `CDF-CT02-${RUN}`, object: "[SINTÉTICO CDF-01] Objeto sem valor", correlationId: "cdf-ct02", createdBy: U.operator });
    const out: any = await (await caller(U.operator)).contractWorkspace.generateDocuments({ contractId: ct.id, kind: "contrato" });
    const c = (await getOfficialDocument(out.officialDocumentId, ORG))!.content;
    expect(c).toContain("- Valor: [PENDENTE: valor não registrado]");
    expect(c).toContain("- Contratado(a): [PENDENTE: contratado(a) não registrado(a)]");
    expect(c).toContain("- Prazo/vigência: [PENDENTE: prazo/vigência não registrado]");
    expect(c).toContain("- Valor do contrato não registrado.");
    expect(c).toContain("O valor do contrato será [REVISAR: valor não registrado]");
    expect(c).not.toMatch(/R\$\s?0,00/);
  }, 120_000);

  it("CA-CDF09/CA-CDF06 — resposta inválida ⇒ recusa governada sem nova versão; valor inventado ⇒ [REVISAR]; 3 execuções por geração", async () => {
    const before = await listVersions((await getOfficialDocument(v1DocId, ORG))!.lineageId, ORG);
    const calls: string[] = [];
    // (a) Saída fora do contrato (Markdown com REASONING, como na R04): nada é gravado.
    const bad = await err(generateContractDocument({
      organizationId: ORG, contractId: ct01Id, kind: "contrato", actorUserId: U.operator, correlationId: "cdf-bad",
      invoke: invokeWith("### CONTEÚDO\nMINUTA ...\n### REASONING\n...", calls),
    }));
    expect(bad?.code).toBe("PRECONDITION_FAILED");
    expect(bad?.message).toContain("CONTRACT_DRAFT_NOT_PRODUCED");
    expect(calls.length).toBe(3); // as 3 execuções existentes; nenhuma 4ª execução de consolidação
    const afterBad = await listVersions((await getOfficialDocument(v1DocId, ORG))!.lineageId, ORG);
    expect(afterBad.length).toBe(before.length);
    expect((await getOfficialDocument(v1DocId, ORG))!.content).toContain("- Valor: R$ 100,00"); // v1 intacta
    const ev = await rows<{ summary: string }>("SELECT summary FROM process_timeline WHERE organization_id = ? AND process_id = ? AND correlation_id = 'cdf-bad'", [ORG, ct01Id]);
    expect(ev.some((e) => /sem clausulado válido/.test(e.summary))).toBe(true);

    // (b) Cláusulas com rótulo REASONING dentro do JSON ⇒ recusa.
    const labeled = JSON.stringify({ clauses: [1, 2, 3].map((i) => ({ title: `C${i}`, text: `### REASONING texto de raciocínio ${i} que não é cláusula` })), pendingFacts: [], rationale: "" });
    expect((await err(generateContractDocument({ organizationId: ORG, contractId: ct01Id, kind: "contrato", correlationId: "cdf-lab", invoke: invokeWith(labeled, []) })))?.message).toContain("CONTRACT_DRAFT_NOT_PRODUCED");

    // (c) IA contraria o fato registrado (R$ 999,00): a minuta é gerada, o fato do SISTEMA prevalece e o valor divergente é marcado.
    const contradict = JSON.stringify({
      clauses: [
        { title: "Cláusula Primeira – Do objeto", text: "O objeto é o registrado neste contrato, conforme a Lei nº 14.133/2021." },
        { title: "DO PREÇO", text: "O valor global é de R$ 999,00, pago em parcela única." },
        { title: "DA VIGÊNCIA", text: "A vigência é de 30 dias, contados de [REVISAR: data de início]." },
      ],
      pendingFacts: ["Dotação orçamentária"], rationale: "Minuta simulada para teste de contradição.",
    });
    const calls2: string[] = [];
    const ok = await generateContractDocument({ organizationId: ORG, contractId: ct01Id, kind: "contrato", actorUserId: U.operator, correlationId: "cdf-contra", invoke: invokeWith(contradict, calls2) });
    expect(calls2.length).toBe(3);
    // O prompt do redator levou os fatos registrados.
    const drafterPrompt = calls2.find((p) => /TAREFA: redigir a MINUTA PROGRESSIVA/.test(p))!;
    expect(drafterPrompt).toContain("- Valor registrado: R$ 100,00 (valor cadastrado no contrato)");
    expect(drafterPrompt).toContain("- Prazo/vigência informado (texto): Prazo sintético de teste: 30 dias");
    const v2 = (await getOfficialDocument(ok.officialDocumentId, ORG))!;
    expect(v2.version).toBe(before.length + 1); // nova versão, histórico preservado
    expect(v2.content).toContain("- Valor: R$ 100,00");
    expect(v2.content).toContain("R$ 999,00 [REVISAR: valor não consta do processo]");
    expect(v2.content).toContain("### CLÁUSULA PRIMEIRA — DO OBJETO");
    expect(v2.content).toContain("- Dotação orçamentária");
    // Versão anterior imutável.
    expect((await getOfficialDocument(v1DocId, ORG))!.content).not.toContain("R$ 999,00");
  }, 180_000);

  it("CA-CDF10 — RBAC (viewer recusado) e isolamento de tenant (outro órgão não gera nem exporta)", async () => {
    const count = async () => Number((await rows<{ n: number }>("SELECT COUNT(*) AS n FROM official_documents WHERE tenant_id = ?", [ORG]))[0].n);
    const n0 = await count();
    expect((await err((await caller(U.viewer)).contractWorkspace.generateDocuments({ contractId: ct01Id, kind: "contrato" })))?.code).toBe("FORBIDDEN");
    const cross = await err((await caller(U.operatorB, ORG_B)).contractWorkspace.generateDocuments({ contractId: ct01Id, kind: "contrato" }));
    expect(cross).not.toBeNull();
    expect(["NOT_FOUND", "FORBIDDEN"]).toContain(cross!.code);
    expect((await err((await caller(U.operatorB, ORG_B)).documentEngine.exportInstitutional({ documentId: v1DocId, format: "pdf" })))?.code).toBe("NOT_FOUND");
    expect(await count()).toBe(n0);
    expect(Number((await rows<{ n: number }>("SELECT COUNT(*) AS n FROM official_documents WHERE tenant_id = ?", [ORG_B]))[0].n)).toBe(0);
  }, 120_000);
});
