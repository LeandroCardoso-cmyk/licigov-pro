/**
 * ADMIN-6 / D1 — o medidor de uso de IA nunca prende a resposta (já paga) esperando o banco: com o pool saturado o registro
 * desiste no limite, registra `ai_usage_record_timeout` (resultado desconhecido) e NÃO tenta uma segunda gravação.
 * Puro: `getDb` e o log estruturado são substituídos por dublês.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const logs: Array<Record<string, unknown>> = [];
const insertValues = vi.fn();
let dbBehavior: "hang" | "ok" | "fail" | "absent" = "ok";

vi.mock("../../services/observabilityService", () => ({
  structuredLog: (entry: Record<string, unknown>) => { logs.push(entry); },
}));
vi.mock("../../db/connection", () => ({
  getDb: async () => {
    if (dbBehavior === "absent") return null;
    if (dbBehavior === "hang") return new Promise(() => {}); // pool saturado: nunca responde
    return {
      insert: () => ({
        values: async (row: unknown) => {
          insertValues(row);
          if (dbBehavior === "fail") throw new Error("falha sintética de gravação");
        },
      }),
    };
  },
}));

const { recordAiUsage, AI_USAGE_RECORD_TIMEOUT_MS } = await import("../../services/aiUsageMeter");

const INPUT = {
  source: "cognitive_task" as const,
  provider: "gemini",
  model: "modelo-sintetico",
  usage: { inputTokens: 10, outputTokens: 5 },
  correlationId: "corr-sintetico-a6",
} as unknown as Parameters<typeof recordAiUsage>[0];

describe("medidor de uso de IA — limite de tempo do registro", () => {
  beforeEach(() => { logs.length = 0; insertValues.mockClear(); });

  it("limite padrão curto (2 s) — a resposta da IA não espera o pool", () => {
    expect(AI_USAGE_RECORD_TIMEOUT_MS).toBe(2_000);
  });

  it("banco que não responde: desiste no limite, loga `ai_usage_record_timeout` com resultado desconhecido, sem regravar", async () => {
    dbBehavior = "hang";
    const started = Date.now();
    await expect(recordAiUsage(INPUT, { timeoutMs: 50 })).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(insertValues).not.toHaveBeenCalled();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      level: "warn", service: "aiUsageMeter", operation: "ai_usage_record_timeout", outcome: "unknown",
      source: "cognitive_task", correlationId: "corr-sintetico-a6",
    });
    // Minimização: o log não carrega tokens, modelo nem conteúdo.
    expect(JSON.stringify(logs[0])).not.toMatch(/modelo-sintetico|Tokens/);
  });

  it("gravação normal dentro do limite: uma única linha, sem log de aviso", async () => {
    dbBehavior = "ok";
    await recordAiUsage(INPUT, { timeoutMs: 1_000 });
    expect(insertValues).toHaveBeenCalledTimes(1);
    expect(logs).toEqual([]);
  });

  it("falha de gravação: nunca propaga para quem chamou a IA; log distinto do estouro de tempo", async () => {
    dbBehavior = "fail";
    await expect(recordAiUsage(INPUT, { timeoutMs: 1_000 })).resolves.toBeUndefined();
    expect(insertValues).toHaveBeenCalledTimes(1);
    expect(logs.map((l) => l.operation)).toEqual(["ai_usage_record_failed"]);
  });

  it("sem banco configurado: não faz nada e não loga", async () => {
    dbBehavior = "absent";
    await recordAiUsage(INPUT, { timeoutMs: 1_000 });
    expect(insertValues).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });
});
