/**
 * PROMPT 11.6.1 — Frente B: encerramento EFETIVO dos workers de planilha.
 *
 * Antes: o desfecho era entregue e a vaga do semáforo liberada SEM aguardar o encerramento do worker
 * (`void worker.terminate()`), abrindo janela em que o worker anterior ainda vivia enquanto outro ocupava a
 * vaga (reproduzido localmente contando threads do SO). Agora a entrega espera o evento `exit` (com carência
 * limitada), o desfecho é único e eventos tardios são inofensivos.
 *
 * Worker SIMULADO (controle determinístico de mensagem/erro/exit/terminate). A contagem com threads reais está
 * em prompt11-6-spreadsheet-sandbox.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

type TerminateMode = "exit" | "hang" | "reject";
const ctl = { terminateMode: "exit" as TerminateMode, instances: [] as FakeWorker[] };

class FakeWorker extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  terminateCalls = 0;
  alive = true;
  constructor(..._args: unknown[]) { super(); ctl.instances.push(this); }
  terminate(): Promise<number> {
    this.terminateCalls++;
    if (ctl.terminateMode === "reject") return Promise.reject(new Error("falha ao encerrar"));
    if (ctl.terminateMode === "hang") return new Promise(() => {});
    setTimeout(() => this.exit(1), 5);
    return Promise.resolve(1);
  }
  exit(code = 0) { if (!this.alive) return; this.alive = false; this.emit("exit", code); }
}

vi.mock("node:worker_threads", () => ({ Worker: FakeWorker }));

const sandbox = await import("../../parsers/spreadsheetSandbox");
const { readWorkbookIsolated, spreadsheetSandboxStats, DEFAULT_SPREADSHEET_LIMITS: L, TERMINATE_GRACE_MS } = sandbox;

const XLS = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
const OK = { ok: true, sheetNames: ["S"], matrices: [[["a"]]] };
const last = () => ctl.instances[ctl.instances.length - 1];
const flush = () => new Promise((r) => setImmediate(r));

beforeEach(() => { ctl.terminateMode = "exit"; ctl.instances.length = 0; });
afterEach(() => { vi.useRealTimers(); for (const w of ctl.instances) w.exit(); });

describe("Frente B · ciclo de vida do worker", () => {
  it("sucesso: o resultado só é entregue DEPOIS do exit; vaga ocupada até lá", async () => {
    let settled = false;
    const p = readWorkbookIsolated(XLS).then((r) => { settled = true; return r; });
    await flush();
    last().emit("message", OK);
    await flush();
    expect(settled).toBe(false);                 // desfecho decidido, mas worker ainda vivo
    expect(spreadsheetSandboxStats()).toMatchObject({ active: 1, liveWorkers: 1 });
    await new Promise((r) => setTimeout(r, 20)); // terminate → exit
    const r = await p;
    expect(r.ok).toBe(true);
    expect(spreadsheetSandboxStats()).toMatchObject({ active: 0, liveWorkers: 0 });
  });

  it("erro do parser e erro TARDIO: um único desfecho; erro posterior não lança", async () => {
    const p = readWorkbookIsolated(XLS);
    await flush();
    const w = last();
    w.emit("error", Object.assign(new Error("x"), { code: "ERR_X" }));
    w.emit("message", OK);                        // tardio — ignorado
    expect(() => w.emit("error", new Error("tardio"))).not.toThrow();
    const r = await p;
    expect(r).toMatchObject({ ok: false, code: "CORRUPT_FILE" });
    expect(w.terminateCalls).toBe(1);
  });

  it("limite de memória do worker (ERR_WORKER_OUT_OF_MEMORY) ⇒ SPREADSHEET_RESOURCE_LIMIT", async () => {
    const p = readWorkbookIsolated(XLS);
    await flush();
    last().emit("error", Object.assign(new Error("oom"), { code: "ERR_WORKER_OUT_OF_MEMORY" }));
    expect(await p).toMatchObject({ ok: false, code: "SPREADSHEET_RESOURCE_LIMIT" });
  });

  it("timeout: mensagem que chega depois é ignorada; entrega após o exit", async () => {
    const p = readWorkbookIsolated(XLS, { ...L, timeoutMs: 10 });
    await flush();
    const w = last();
    await new Promise((r) => setTimeout(r, 12));
    w.emit("message", OK);
    const r = await p;
    expect(r).toMatchObject({ ok: false, code: "SPREADSHEET_TIMEOUT" });
    expect(w.alive).toBe(false);
  });

  it("encerramento inesperado antes de qualquer desfecho ⇒ SANDBOX_UNAVAILABLE (transitório)", async () => {
    const p = readWorkbookIsolated(XLS);
    await flush();
    last().exit(1);
    expect(await p).toMatchObject({ ok: false, code: "SANDBOX_UNAVAILABLE" });
    expect(spreadsheetSandboxStats().liveWorkers).toBe(0);
  });

  it("falha no terminate (rejeição) não trava: o exit posterior entrega o desfecho", async () => {
    ctl.terminateMode = "reject";
    const p = readWorkbookIsolated(XLS);
    await flush();
    const w = last();
    w.emit("message", OK);
    await flush();
    w.exit(0);
    expect((await p).ok).toBe(true);
  });

  it("terminate que NUNCA conclui: entrega após a carência (sem espera indefinida); o remanescente segue contado e bloqueia empilhamento", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    ctl.terminateMode = "hang";
    const p1 = readWorkbookIsolated(XLS, { ...L, timeoutMs: 1_000 });
    const p2 = readWorkbookIsolated(XLS, { ...L, timeoutMs: 1_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctl.instances).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_000 + TERMINATE_GRACE_MS);
    expect(await p1).toMatchObject({ code: "SPREADSHEET_TIMEOUT" });
    expect(await p2).toMatchObject({ code: "SPREADSHEET_TIMEOUT" });
    expect(spreadsheetSandboxStats()).toMatchObject({ active: 0, liveWorkers: 2 });
    // Com 2 workers ainda vivos, um novo parse NÃO cria terceiro worker: recusa transitória.
    const p3 = readWorkbookIsolated(XLS);
    await vi.advanceTimersByTimeAsync(0);
    expect(await p3).toMatchObject({ ok: false, code: "SANDBOX_UNAVAILABLE" });
    expect(ctl.instances).toHaveLength(2);
    for (const w of ctl.instances) w.exit(1);
    expect(spreadsheetSandboxStats().liveWorkers).toBe(0);
  });

  it("concorrência: nunca mais de MAX workers vivos, mesmo com encerramentos lentos dentro da carência", async () => {
    ctl.terminateMode = "hang";
    const ps = Array.from({ length: 5 }, () => readWorkbookIsolated(XLS));
    let maxLive = 0;
    for (let i = 0; i < 5; i++) {
      await flush(); await flush();
      maxLive = Math.max(maxLive, spreadsheetSandboxStats().liveWorkers);
      const w = ctl.instances.find((x) => x.alive && x.listenerCount("message") > 0 && x.terminateCalls === 0);
      if (!w) break;
      w.emit("message", OK);
      await flush();
      maxLive = Math.max(maxLive, spreadsheetSandboxStats().liveWorkers);
      w.exit(0); // encerramento efetivo só agora
    }
    const rs = await Promise.all(ps);
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(maxLive).toBeLessThanOrEqual(2);
    expect(ctl.instances).toHaveLength(5);
  });
});
