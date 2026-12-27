/**
 * Módulo de Rate Limiting
 * 
 * Correção da Auditoria Técnica - Item 3.2 (Prioridade 85/100)
 * Problema: Ausência de rate limiting em procedures críticas
 * Solução: Implementar rate limiting para proteger contra DoS e abuso de IA
 */

import { TRPCError } from '@trpc/server';
import { middleware } from '../_core/trpc';
import type { TrpcContext } from '../_core/context';

/**
 * Armazenamento em memória para rate limiting.
 *
 * RC-SEC-PR-A (SEC-034): este store é um FALLBACK explicitamente in-memory —
 * NÃO é distribuído. Reinicia a cada deploy e não coordena entre instâncias.
 * Para rate limit distribuído/produção multi-instância, integrar Redis (fora do
 * escopo desta PR). A resolução de identificador foi endurecida abaixo para não
 * confiar cegamente em `x-forwarded-for` arbitrário (spoofável).
 */
interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

/**
 * Resolve o identificador de rate limit de forma resistente a spoofing.
 * Preferência: usuário autenticado (não forjável) → IP resolvido pelo Express
 * (`req.ip`, que respeita a configuração `trust proxy` do app) → 'anonymous'.
 * NUNCA usa o header `x-forwarded-for` cru como fonte primária.
 */
function resolveRateLimitIdentifier(ctx: Partial<TrpcContext>): string {
  const userId = ctx?.user?.id;
  if (userId != null) return `user:${userId}`;
  const ip = ctx?.req?.ip;
  if (typeof ip === "string" && ip.length > 0) return `ip:${ip}`;
  return "anonymous";
}

/**
 * Configuração de limites por tipo de operação
 */
export const RATE_LIMITS = {
  // Assinaturas digitais: 10 por 15 minutos
  signature: {
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Muitas tentativas de assinatura. Tente novamente em 15 minutos.',
  },

  // Geração de documentos com IA: 50 por hora
  documentGeneration: {
    windowMs: 60 * 60 * 1000,
    max: 50,
    message: 'Limite de gerações de documentos atingido. Tente novamente em 1 hora.',
  },

  // EXP-V21 (E) — mensagens do Tira Dúvidas: 60 por hora por pessoa (cada uma pode chamar a IA).
  assistantMessage: {
    windowMs: 60 * 60 * 1000,
    max: 60,
    message: 'Limite de mensagens do Tira Dúvidas atingido.',
  },
  assistantAttachment: {
    windowMs: 60 * 60 * 1000,
    max: 30,
    message: 'Limite de anexos do Tira Dúvidas atingido.',
  },

  // EXP-V21 (A) — Central de Julgamento: pedidos à IA e lotes de leitura (cada lote pode usar OCR), por pessoa.
  judgmentAssist: {
    windowMs: 60 * 60 * 1000,
    max: 40,
    message: 'Limite de pedidos à IA na Central de Julgamento atingido.',
  },
  judgmentReading: {
    windowMs: 60 * 60 * 1000,
    max: 1500,
    message: 'Limite de leitura de documentos atingido.',
  },

  // EXP-V21 (B) — recusas do MCP Gateway gravadas na trilha: 10 por minuto por pessoa no órgão.
  mcpDenialLog: {
    windowMs: 60 * 1000,
    max: 10,
    message: 'Muitas recusas em pouco tempo.',
  },

  // API geral: 100 requisições por minuto
  api: {
    windowMs: 60 * 1000,
    max: 100,
    message: 'Muitas requisições. Tente novamente em 1 minuto.',
  },

  // Login: 5 tentativas por 15 minutos
  login: {
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: 'Muitas tentativas de login. Tente novamente em 15 minutos.',
  },

  // Exportação de documentos: 30 por hora
  export: {
    windowMs: 60 * 60 * 1000,
    max: 30,
    message: 'Limite de exportações atingido. Tente novamente em 1 hora.',
  },

  // Consultas ao catálogo CATMAT/CATSER (proxy à API pública): 30 por minuto.
  catmat: {
    windowMs: 60 * 1000,
    max: 30,
    message: 'Muitas consultas ao catálogo. Tente novamente em 1 minuto.',
  },

  // PR A.1 — Recuperação de senha: 3 por 15 minutos (por identifier via middleware, E por
  // e-mail-alvo — checagem secundária manual em passwordResetService, ver checkRateLimit direto).
  passwordReset: {
    windowMs: 15 * 60 * 1000,
    max: 3,
    message: 'Muitas tentativas. Tente novamente em 15 minutos.',
  },

  // PR A.1 — Aceite de convite institucional (validateToken/accept/acceptExisting).
  invitationAccept: {
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Muitas tentativas. Tente novamente em 15 minutos.',
  },

  // PR A.1 — Gestão de convites (criar/reenviar/cancelar) por um admin/manager da organização.
  invitationManage: {
    windowMs: 60 * 60 * 1000,
    max: 30,
    message: 'Limite de operações de convite atingido. Tente novamente em 1 hora.',
  },

  // PR 0 (Security Emergency Closure) — captação comercial pública (landing → solicitar
  // proposta): 5 solicitações por 15 minutos, por IP (rota anônima, sem ctx.user).
  commercial: {
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: 'Muitas solicitações de proposta. Tente novamente em 15 minutos.',
  },

  // ADMIN-4 — segundo fator (TOTP/recuperação) no login e em ações da própria conta: 10 por 15 minutos, por
  // identificador (middleware) E por usuário-alvo (checagem secundária em `auth.verifyMfa`).
  mfaVerify: {
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Muitas tentativas de código. Tente novamente em 15 minutos.',
  },
};

/**
 * Verifica e aplica rate limiting
 */
export function checkRateLimit(
  identifier: string,
  limitType: keyof typeof RATE_LIMITS
): { allowed: boolean; remaining: number; resetAt: number } {
  const config = RATE_LIMITS[limitType];
  const key = `${limitType}:${identifier}`;
  const now = Date.now();

  // Buscar entrada existente
  let entry = rateLimitStore.get(key);

  // Se não existe ou expirou, criar nova
  if (!entry || now > entry.resetAt) {
    entry = {
      count: 0,
      resetAt: now + config.windowMs,
    };
    rateLimitStore.set(key, entry);
  }

  // Incrementar contador
  entry.count++;

  // Verificar se excedeu limite
  const allowed = entry.count <= config.max;
  const remaining = Math.max(0, config.max - entry.count);

  return {
    allowed,
    remaining,
    resetAt: entry.resetAt,
  };
}

/**
 * Middleware para tRPC procedures
 */
export function rateLimitMiddleware(limitType: keyof typeof RATE_LIMITS) {
  return middleware(async ({ ctx, next }) => {
    const limitConfig = RATE_LIMITS[limitType];

    const identifier = resolveRateLimitIdentifier(ctx);

    const result = checkRateLimit(identifier, limitType);

    if (!result.allowed) {
      const resetIn = Math.ceil((result.resetAt - Date.now()) / 1000 / 60);
      throw new TRPCError({
        code: 'TOO_MANY_REQUESTS',
        message: `${limitConfig.message} (Tente novamente em ${resetIn} minutos)`,
      });
    }

    ctx.res?.setHeader?.('X-RateLimit-Limit', limitConfig.max.toString());
    ctx.res?.setHeader?.('X-RateLimit-Remaining', result.remaining.toString());
    ctx.res?.setHeader?.('X-RateLimit-Reset', result.resetAt.toString());

    return next();
  });
}

/**
 * Limpar entradas expiradas periodicamente
 */
export function cleanupExpiredEntries() {
  const now = Date.now();
  let cleaned = 0;

  const entries = Array.from(rateLimitStore.entries());
  for (const [key, entry] of entries) {
    if (now > entry.resetAt) {
      rateLimitStore.delete(key);
      cleaned++;
    }
  }

  if (cleaned > 0) {
    console.info(`[Rate Limiter] Limpou ${cleaned} entradas expiradas`);
  }
}

// Executar limpeza a cada 5 minutos
setInterval(cleanupExpiredEntries, 5 * 60 * 1000);

/**
 * Resetar rate limit para um identificador específico
 * Útil para testes ou casos excepcionais
 */
export function resetRateLimit(
  identifier: string,
  limitType: keyof typeof RATE_LIMITS
) {
  const key = `${limitType}:${identifier}`;
  rateLimitStore.delete(key);
}

/**
 * Obter estatísticas de rate limiting
 */
export function getRateLimitStats(
  identifier: string,
  limitType: keyof typeof RATE_LIMITS
): { count: number; limit: number; remaining: number; resetAt: number } | null {
  const limitConfig = RATE_LIMITS[limitType];
  const key = `${limitType}:${identifier}`;
  const entry = rateLimitStore.get(key);

  if (!entry) {
    return null;
  }

  return {
    count: entry.count,
    limit: limitConfig.max,
    remaining: Math.max(0, limitConfig.max - entry.count),
    resetAt: entry.resetAt,
  };
}
