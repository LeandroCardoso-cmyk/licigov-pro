/**
 * OPS-RELIABILITY-RELEASE-01 — medição LOCAL e repetível da partida do servidor (boot → `/readyz` 200), com atraso controlado no banco.
 *
 * Uso:  pnpm build && DATABASE_URL=mysql://…@127.0.0.1:3306/banco_descartavel_ja_migrado \
 *         pnpm exec tsx scripts/ops/boot-benchmark.ts [--runs 3] [--latency-ms 0,50] [--window-s 30,120]
 *
 * Sobe o servidor REAL (`dist/index.js`) num processo filho, em modo staging, e consulta `/readyz` de fora, como a plataforma faz. O atraso
 * entra num proxy TCP entre o servidor e o MySQL: cada resposta do banco demora `latency-ms` a mais. Nada no servidor muda para a medição.
 *
 * Use banco vazio, só migrado: a partida recupera tarefas presas e por isso ESCREVE no banco. Não aponte para um túnel local até banco remoto.
 *
 * Limites: só aceita banco em loopback; não mede build, imagem, rede nem contêiner da Railway e NÃO reproduz a lentidão observada lá. O
 * pré-deploy (migrations) roda antes do processo existir e por isso não consome a janela de saúde.
 */
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Só banco local descartável: a medição nunca alcança staging ou produção. A mensagem não traz a URL. */
export function assertLocalDatabase(raw: string | undefined): URL {
  let url: URL | null = null;
  try { url = raw ? new URL(raw) : null; } catch { /* tratado abaixo */ }
  if (!url || url.protocol !== "mysql:" || !LOOPBACK.has(url.hostname)) throw new Error("A medição de partida só aceita MySQL local (loopback) e descartável em DATABASE_URL.");
  return url;
}

export interface SlowProxy { readonly url: string; readonly responses: () => number; readonly close: () => Promise<void> }

/** Proxy TCP que atrasa cada bloco de resposta do MySQL, preservando a ordem. `responses` conta os blocos recebidos do banco. */
export async function startSlowProxy(databaseUrl: string, latencyMs: number): Promise<SlowProxy> {
  const target = assertLocalDatabase(databaseUrl);
  const sockets = new Set<net.Socket>();
  let responses = 0;
  const server = net.createServer((client) => {
    const db = net.connect(Number(target.port || 3306), target.hostname.replace(/[[\]]/g, ""));
    for (const s of [client, db]) { sockets.add(s); s.on("error", () => { client.destroy(); db.destroy(); }); s.on("close", () => sockets.delete(s)); }
    let queue = Promise.resolve();
    client.pipe(db);
    db.on("data", (chunk) => { responses += 1; queue = queue.then(() => sleep(latencyMs)).then(() => { if (!client.destroyed) client.write(chunk); }); });
    db.on("end", () => { queue = queue.then(() => { client.end(); }); });
  });
  await new Promise<void>((ok) => { server.listen(0, "127.0.0.1", ok); });
  const url = new URL(target);
  url.hostname = "127.0.0.1";
  url.port = String((server.address() as net.AddressInfo).port);
  return {
    url: url.toString(), responses: () => responses,
    close: async () => { const closed = new Promise<void>((ok) => { server.close(() => ok()); }); for (const s of sockets) s.destroy(); await closed; },
  };
}

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((ok) => { s.listen(0, "127.0.0.1", ok); });
  const { port } = s.address() as net.AddressInfo;
  await new Promise<void>((ok) => { s.close(() => ok()); });
  return port;
}

/**
 * Ambiente do filho: nada é herdado além do necessário para executar. O `.env` local não é lido (`DOTENV_CONFIG_PATH`) e as credenciais
 * ficam vazias; e-mail desligado e chave de IA fictícia: a partida não chama serviço externo.
 */
function childEnv(databaseUrl: string, port: number): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", APP_ENV: "staging", PORT: String(port), DATABASE_URL: databaseUrl,
    JWT_SECRET: "valor-ficticio-somente-para-medicao-local", AI_PROVIDER: "gemini", AI_MODEL: "", GEMINI_API_KEY: "ficticia", EMAIL_ENABLED: "false", BREVO_API_KEY: "",
    DOTENV_CONFIG_PATH: "/dev/null", AWS_ACCESS_KEY_ID: "", AWS_SECRET_ACCESS_KEY: "", AWS_S3_BUCKET: "", AWS_S3_BUCKET_STAGING: "", MIGRATION_DATABASE_URL: "",
  };
}

export interface BootResult {
  /** `ready`: `/readyz` respondeu 200. `exited`: o processo terminou sozinho. `timeout`: a janela acabou com o processo ainda sem servir. */
  readonly outcome: "ready" | "exited" | "timeout";
  readonly elapsedMs: number;
  readonly exitCode: number | null;
  /** Respostas HTTP de `/readyz` antes do resultado (sem conexão não conta). */
  readonly earlyStatuses: readonly number[];
  readonly output: string;
}
export interface BootHandle { readonly result: BootResult; readonly get: (path: string) => Promise<number>; readonly stop: () => Promise<void> }

/** Sobe o servidor e consulta `/readyz` até 200, fim do processo ou fim da janela. Quem chama precisa chamar `stop`. */
export async function bootUntilReady(p: { databaseUrl: string; windowMs: number; entry?: readonly string[] }): Promise<BootHandle> {
  assertLocalDatabase(p.databaseUrl);
  const port = await freePort();
  const startedAt = performance.now();
  const child: ChildProcess = spawn(process.execPath, [...(p.entry ?? ["dist/index.js"])], { env: childEnv(p.databaseUrl, port), stdio: ["ignore", "pipe", "pipe"] });
  const killOnExit = (): void => { child.kill("SIGKILL"); }; // quem chama pode morrer antes de receber o `stop`
  process.once("exit", killOnExit);
  let output = "";
  for (const s of [child.stdout, child.stderr]) s?.on("data", (d: Buffer) => { output += d.toString(); });
  let exited = false;
  const gone = new Promise<void>((ok) => { child.once("close", () => { exited = true; process.off("exit", killOnExit); ok(); }); });
  const get = async (path: string): Promise<number> => {
    try { const r = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(5_000) }); await r.arrayBuffer(); return r.status; } catch { return 0; }
  };
  const earlyStatuses: number[] = [];
  let outcome: BootResult["outcome"] = "timeout";
  while (performance.now() - startedAt < p.windowMs) {
    if (exited) { outcome = "exited"; break; }
    const status = await get("/readyz");
    if (status === 200) { outcome = "ready"; break; }
    if (status !== 0) earlyStatuses.push(status);
    await sleep(100);
  }
  const elapsedMs = Math.round(performance.now() - startedAt);
  return {
    result: { outcome, elapsedMs, exitCode: child.exitCode, earlyStatuses, output },
    get, stop: async () => { if (!exited) child.kill("SIGKILL"); await gone; },
  };
}

const option = (name: string, fallback: string): string => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] ?? fallback : fallback; };
const numbers = (raw: string): number[] => raw.split(",").map(Number).filter((n) => Number.isFinite(n) && n >= 0);

async function main(): Promise<void> {
  const databaseUrl = assertLocalDatabase(process.env.DATABASE_URL).toString();
  const runs = Math.max(1, Number(option("runs", "3")) || 1);
  const windows = numbers(option("window-s", "30,120"));
  const limit = Math.max(...windows, 1) * 1000;
  for (const latencyMs of numbers(option("latency-ms", "0,50"))) {
    for (let run = 1; run <= runs; run++) {
      const proxy = await startSlowProxy(databaseUrl, latencyMs);
      const boot = await bootUntilReady({ databaseUrl: proxy.url, windowMs: limit });
      const { outcome, elapsedMs, exitCode } = boot.result;
      const dbResponses = proxy.responses();
      await boot.stop();
      await proxy.close();
      const fits = Object.fromEntries(windows.map((w) => [`${w}s`, outcome === "ready" && elapsedMs <= w * 1000]));
      console.info(JSON.stringify({ latencyMs, run, outcome, elapsedMs, exitCode, dbResponses, cabeNaJanela: fits }));
    }
  }
}

if (typeof process.argv[1] === "string" && /boot-benchmark\.ts$/.test(process.argv[1])) {
  main().then(() => process.exit(0), (e: unknown) => { console.error(`[boot-benchmark] ${e instanceof Error ? e.message : "falha"}`); process.exit(1); });
}
