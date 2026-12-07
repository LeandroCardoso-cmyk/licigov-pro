import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "../_core/cookies";
import { sdk } from "../_core/sdk";
import { publicProcedure, protectedProcedure, router } from "../_core/trpc";
import { hashPassword, verifyPassword } from "../services/passwordSecurity";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as db from "../db";
import { checkRateLimit, rateLimitMiddleware } from "../services/rateLimiter";
import { hasActiveMfa, issueMfaLoginChallenge, verifyMfaLoginChallenge } from "../db/platformSecurity";
import { clientIp } from "../_core/platformProcedures";
import { SESSION_TTL_MS, ALLOW_PUBLIC_REGISTRATION } from "../config/auth";
import { sanitizeUser } from "../services/userProjection";

export const authRouter = router({
  // PR A.1 — nunca mais a linha completa de `users` (passwordHash/signaturePassword) ao cliente.
  me: publicProcedure.query(opts => (opts.ctx.user ? sanitizeUser(opts.ctx.user) : null)),

  // LICIGOV-LAUNCH-READY PRD-04 — a tela de login só oferece "Criar conta" quando o cadastro público está de fato
  // habilitado (fail-closed: default false). Expõe apenas o booleano já implícito na recusa de `register`.
  registrationStatus: publicProcedure.query(() => ({ publicRegistrationEnabled: ALLOW_PUBLIC_REGISTRATION })),

  register: publicProcedure
    .use(rateLimitMiddleware("login"))
    .input(
      z.object({
        name: z.string().min(2, "Nome deve ter pelo menos 2 caracteres").max(120),
        email: z.string().email("E-mail inválido").max(254),
        password: z.string().min(8, "Senha deve ter pelo menos 8 caracteres").max(128),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // RC-SEC-PR-A (SEC-017): registro público fail-closed. Desabilitado por
      // padrão; só permitido com ALLOW_PUBLIC_REGISTRATION=true. Mesmo permitido,
      // o novo usuário NÃO recebe membership automático em organização alguma
      // (o fallback org=1 foi removido do tenantService) — precisa de convite/
      // vinculação administrativa para acessar recursos institucionais.
      if (!ALLOW_PUBLIC_REGISTRATION) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "Cadastro público desabilitado. O acesso depende de convite ou vinculação administrativa.",
        });
      }

      const existing = await db.getUserByEmail(input.email);
      if (existing) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "E-mail já cadastrado",
        });
      }

      const passwordHash = await hashPassword(input.password);
      const openId = nanoid();

      const user = await db.createUser({
        openId,
        email: input.email,
        name: input.name,
        passwordHash,
      });

      const token = await sdk.signSession({
        openId: user.openId,
        appId: "licigov-pro",
        name: user.name ?? "",
        tv: user.tokenVersion,
      });

      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: SESSION_TTL_MS });

      return { success: true, user: { id: user.id, name: user.name, email: user.email } };
    }),

  login: publicProcedure
    .use(rateLimitMiddleware("login"))
    .input(
      z.object({
        email: z.string().email("E-mail inválido").max(254),
        password: z.string().min(1, "Informe a senha").max(128),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const user = await db.getUserByEmail(input.email);

      if (!user || !user.passwordHash) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "E-mail ou senha incorretos",
        });
      }

      const valid = await verifyPassword(input.password, user.passwordHash);
      if (!valid) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "E-mail ou senha incorretos",
        });
      }

      // ADMIN-4 — conta com MFA ativo: a senha só abre a SEGUNDA etapa (desafio de 5 min, assinado com chave própria —
      // nunca vale como sessão). Nenhum cookie de sessão é emitido aqui. Sem MFA cadastrado: fluxo exatamente como antes.
      if (await hasActiveMfa(user.id)) {
        // ADMIN-6 — o desafio é de USO ÚNICO: registrado no banco (só o hash), vinculado à conta e à tokenVersion.
        const tv = user.tokenVersion ?? 0;
        const { challengeId } = await issueMfaLoginChallenge(user.id, tv, ctx.correlationId, Date.now());
        const challenge = await sdk.signMfaChallenge({ openId: user.openId, tv, jti: challengeId });
        return { success: true as const, mfaRequired: true as const, challenge };
      }

      const token = await sdk.signSession({
        openId: user.openId,
        appId: "licigov-pro",
        name: user.name ?? "",
        tv: user.tokenVersion,
      });

      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: SESSION_TTL_MS });

      // PR A.1 — "último acesso" na tela de gestão de membros. touchLastSignedIn nunca lança
      // (best-effort internamente) — seguro dar `await` sem risco de derrubar um login válido.
      await db.touchLastSignedIn(user.id);

      return { success: true, user: { id: user.id, name: user.name, email: user.email } };
    }),

  /**
   * ADMIN-4/ADMIN-6 — segunda etapa do login (conta com MFA ativo): desafio assinado E registrado (uso único, 5 min,
   * mesma tokenVersion da emissão) + código TOTP sem replay ou código de recuperação de uso único ⇒ sessão `amr = mfa`.
   * O desafio é consumido atomicamente no sucesso; 5 erros revogam o desafio; 10 falhas da conta em 15 min bloqueiam a
   * conta no banco (vale entre instâncias). Limite por IP no middleware. Erros não revelam se a falha foi do desafio ou
   * do código.
   */
  verifyMfa: publicProcedure
    .use(rateLimitMiddleware("mfaVerify"))
    .input(z.object({ challenge: z.string().min(20).max(2000), code: z.string().min(6).max(20) }))
    .mutation(async ({ ctx, input }) => {
      const expired = () => new TRPCError({ code: "UNAUTHORIZED", message: "A etapa de verificação expirou. Entre novamente com e-mail e senha." });
      const challenge = await sdk.verifyMfaChallenge(input.challenge);
      if (!challenge) throw expired();
      const user = await db.getUserByOpenId(challenge.openId);
      if (!user || (user.tokenVersion ?? 0) !== challenge.tv) throw expired();
      if (!checkRateLimit(`account:${user.id}`, "mfaVerify").allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Muitas tentativas de código para esta conta. Tente novamente em 15 minutos." });
      }
      const outcome = await verifyMfaLoginChallenge(
        { userId: user.id, tokenVersion: challenge.tv, challengeId: challenge.jti, correlationId: ctx.correlationId, ipAddress: clientIp(ctx) },
        input.code, Date.now(),
      );
      if (!outcome.ok) {
        if (outcome.reason === "locked") {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Muitas tentativas de código para esta conta. Tente novamente em 15 minutos." });
        }
        if (outcome.reason === "challenge") throw expired();
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Código inválido. Use o código atual do aplicativo ou um código de recuperação." });
      }
      const token = await sdk.signSession({ openId: user.openId, appId: "licigov-pro", name: user.name ?? "", tv: user.tokenVersion, amr: "mfa" });
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: SESSION_TTL_MS });
      await db.touchLastSignedIn(user.id);
      return { success: true as const, user: { id: user.id, name: user.name, email: user.email }, recoveryCodesRemaining: outcome.recoveryCodesRemaining };
    }),

  logout: publicProcedure.mutation(({ ctx }) => {
    const cookieOptions = getSessionCookieOptions(ctx.req);
    // Mesmas opções do set (path/domain/sameSite/secure/httpOnly): o cookie expira. `maxAge` em clearCookie é obsoleto no Express 4.x
    // (aviso em stderr, lido como erro nos logs) e ignorado no 5.x — o resultado é o mesmo sem ele.
    ctx.res.clearCookie(COOKIE_NAME, cookieOptions);
    return { success: true } as const;
  }),

  updateTheme: protectedProcedure
    .input(z.object({ theme: z.enum(["light", "dark", "system"]) }))
    .mutation(async ({ ctx, input }) => {
      await db.updateUserTheme(ctx.user.id, input.theme);
      return { success: true };
    }),
});
