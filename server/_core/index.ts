import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import helmet from "helmet";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { bootstrap } from "../bootstrap";
import { APP_CONFIG } from "../config/app";
import { buildHelmetContentSecurityPolicy } from "../config/csp";
import { IS_DEVELOPMENT } from "../config/env";
import { correlationMiddleware } from "../middleware/correlationMiddleware";
import { registerHealthRoutes } from "./health";
import { expressErrorHandler, logTrpcInternalError } from "./errorLogging";
import { registerIngestionUploadRoute } from "../routes/ingestionUploadRoute";
import { registerAssistantAttachmentRoute } from "../routes/assistantAttachmentRoute";
import { registerMcpGateway } from "../mcp/gateway";
import { recoverStuckImportSessions } from "../services/importQueueService";
import { recoverStaleEnrichment } from "../services/itemMaterializationService";
import { EMAIL_CONFIG } from "../config/email";
import { wireInstitutionalTemplates } from "../services/institutionalTemplates/integration";
import { start as startEmailDispatcher, stop as stopEmailDispatcher } from "../services/email/emailDispatcher";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  const server = createServer(app);

  // PR A.1 — Railway roda a aplicação atrás de um proxy reverso; sem isto, `req.ip` é sempre o IP
  // do proxy (não o do cliente), o que quebraria o rate limiting por IP (ex.: passwordReset) e a
  // auditoria de `ipAddress`. `1` = confia em um único hop de proxy (o do Railway).
  app.set("trust proxy", 1);

  // SEC-036 — secure-by-default: em produção/staging a CSP fica LIGADA por padrão (desliga só com
  // HELMET_CSP_ENABLED=false); em dev fica desligada (o Vite injeta scripts inline no HMR). A
  // política é explícita e centralizada em server/config/csp.ts (restritiva, sem 'unsafe-inline'
  // em script-src; libera domínios de analítica só quando CSP_ALLOW_ANALYTICS=true).
  app.use(helmet({
    contentSecurityPolicy: buildHelmetContentSecurityPolicy(),
    crossOriginEmbedderPolicy: false,
  }));

  // Correlação ANTES do body-parser: um corpo inválido também é respondido/logado com o correlationId (Frente B).
  app.use(correlationMiddleware);
  // EXP-V21 (B) — MCP Gateway: antes dos leitores globais de corpo, para valerem os limites próprios. Desligado por flag e política do órgão.
  registerMcpGateway(app);
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ limit: "10mb", extended: true }));

  // PR D — health check HTTP (liveness/readiness). ANTES do tRPC e do catch-all do SPA,
  // rota pública e leve para o Railway/load balancer.
  registerHealthRoutes(app);

  // PR B.2.1 — byte-upload da ingestão canônica (Express, binário cru, fora do tRPC).
  // Montado ANTES do tRPC; gated por feature flag tenant-aware (fail-closed).
  registerIngestionUploadRoute(app);
  // EXP-V21 (E) — anexo pontual do Tira Dúvidas (texto extraído; o arquivo não é armazenado).
  registerAssistantAttachmentRoute(app);

  // Modelos Institucionais — liga os ports reais (persistência/composição). NÃO habilita nenhum tenant: a flag
  // FF_INSTITUTIONAL_TEMPLATES_V1 é tenant-scoped e default OFF; sem flag, nada muta e nada é gerado/emitido por modelo.
  wireInstitutionalTemplates();

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      // Pós-homologação (Frente B) — o detalhe técnico de erro interno fica no LOG (com correlationId), não na resposta.
      onError: ({ error, path, ctx }) => logTrpcInternalError(error, path, ctx?.correlationId),
    })
  );
  // development mode uses Vite, production mode uses static files
  if (IS_DEVELOPMENT) {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  // Pós-homologação (Frente B) — último tratador: erro fora do tRPC não devolve stack/caminhos fora de development.
  app.use(expressErrorHandler(IS_DEVELOPMENT));

  // PR D — binding de porta: em produção/staging a plataforma (Railway) injeta a PORT e o
  // healthcheck aponta para ela; subir em porta diferente deixaria o serviço inalcançável.
  // Por isso só varremos por porta livre em desenvolvimento; fora dele, usamos a porta exata.
  const preferredPort = APP_CONFIG.port;
  let port = preferredPort;
  if (IS_DEVELOPMENT) {
    port = await findAvailablePort(preferredPort);
    if (port !== preferredPort) {
      console.info(`[BOOT] Porta ${preferredPort} ocupada, usando porta ${port}`);
    }
  }

  server.listen(port, () => {
    console.info(`[BOOT][${APP_CONFIG.env}] ${APP_CONFIG.name} rodando em http://localhost:${port}/`);
  });

  // PR A.1 — o dispatcher NUNCA roda automaticamente ao importar o módulo (ver comentário em
  // emailDispatcher.ts); precisa deste start() explícito, e só quando há algo para enviar
  // (EMAIL_ENABLED) e fora da suíte de testes (VITEST nunca inicia timers de produção).
  if (EMAIL_CONFIG.enabled && process.env.VITEST !== "true") {
    startEmailDispatcher();

    // Shutdown gracioso: no Railway, um deploy/restart envia SIGTERM. Paramos o intervalo do
    // dispatcher (não deixa um ciclo novo começar) e fechamos o servidor HTTP. Uma mensagem que
    // já estava em `processing` no momento do sinal é recuperada no próximo boot pelo
    // reclaimStaleProcessing (ver emailOutboxService) — nunca fica órfã.
    const shutdown = (signal: string) => {
      console.info(`[SHUTDOWN] Sinal ${signal} recebido — encerrando graciosamente.`);
      stopEmailDispatcher();
      server.close(() => process.exit(0));
      // Failsafe: se o server não fechar em 10s (conexões presas), força a saída.
      setTimeout(() => process.exit(0), 10_000).unref();
    };
    process.once("SIGTERM", () => shutdown("SIGTERM"));
    process.once("SIGINT", () => shutdown("SIGINT"));
  }
}

async function main() {
  await bootstrap();
  await startServer();
  // PR B.2.1 — recuperação determinística de imports presos (queued/parsing) após restart.
  // Best-effort e fail-closed por tenant (só reprocessa orgs com a flag ligada). Nunca
  // bloqueia o boot nem derruba o servidor em caso de falha.
  void recoverStuckImportSessions().then(
    r => { if (r.recovered || r.dlq) console.info(`[BOOT] ingestion recovery: ${JSON.stringify(r)}`); },
    err => console.warn("[BOOT] ingestion recovery falhou:", err instanceof Error ? err.message : err),
  );
  // Hardening P0 — recuperação DURÁVEL do enriquecimento de Itens Inteligentes (pending antigo ou
  // processing travado quando o processo morreu). Claim atômico por item; nunca bloqueia o boot.
  void recoverStaleEnrichment().then(
    r => { if (r.scanned) console.info(`[BOOT] enrichment recovery: ${JSON.stringify(r)}`); },
    err => console.warn("[BOOT] enrichment recovery falhou:", err instanceof Error ? err.message : err),
  );
}

main().catch((err) => {
  console.error("[bootstrap] Fatal error during startup:", err);
  process.exit(1);
});
