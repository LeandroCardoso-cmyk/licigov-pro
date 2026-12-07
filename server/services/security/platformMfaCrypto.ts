/**
 * Proteção em repouso do MFA da equipe da plataforma (ADMIN-4, revisada no ADMIN-6).
 *
 * ADMIN-6 — chave desacoplada, versionada e com AAD:
 *  - Chave ATIVA (cifra registros novos e recifra os antigos no próximo uso bem-sucedido):
 *      · `PLATFORM_MFA_ENCRYPTION_KEY` configurada e válida ⇒ chave dedicada (rotacionar o JWT_SECRET não afeta o MFA);
 *      · ausente ⇒ chave derivada do segredo de sessão com rótulo v2 (comportamento compatível; nenhum admin bloqueado);
 *      · configurada porém INVÁLIDA ⇒ não há chave ativa: cadastrar MFA novo é recusado com mensagem explícita — nunca
 *        cai silenciosamente para a chave derivada. Leituras seguem possíveis com as chaves válidas.
 *  - Chaves de LEITURA: a ativa, `PLATFORM_MFA_ENCRYPTION_KEY_PREVIOUS` (rotação) e a derivada do segredo de sessão.
 *  - Separação de domínio: HKDF com rótulos distintos para cifragem do segredo TOTP e para o HMAC dos códigos de
 *    recuperação; o `kid` é uma impressão digital da chave (não revela a chave).
 *  - Formato v2: `v2.<kid>.<iv>.<tag>.<ct>` (AES-256-GCM) com AAD `licigov:platform-mfa:user:<id>` — um segredo copiado
 *    para outra conta não decifra. O formato v1 (ADMIN-4, sem AAD, chave derivada do segredo de sessão) é SOMENTE lido.
 *  - Códigos de recuperação: HMAC-SHA256 com chave própria (`alg`/`kid` por código). Hashes SHA-256 do ADMIN-4 seguem
 *    verificáveis até a próxima geração de códigos.
 * Nenhuma falha de decifragem aceita código: o chamador recusa (fail-closed).
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { AUTH_CONFIG } from "../../config/auth";
import { getPlatformMfaKeyConfig, type PlatformMfaKeyConfig } from "../../config/platformMfa";
import { hashRecoveryCode, normalizeRecoveryCode, type StoredRecoveryCode } from "../../domain/platformMfa";

/** Versão do formato gravado em `platform_user_mfa.key_version` para registros novos. */
export const MFA_KEY_VERSION = 2;
export const MFA_LEGACY_KEY_VERSION = 1;

const V1_INFO = "licigov:platform-mfa:totp-secret:v1";
const V1_SALT = "licigov-platform-mfa";
const V2_SALT = "licigov-platform-mfa:v2";
const V2_ENC_INFO = "licigov:platform-mfa:totp-secret:v2";
const V2_MAC_INFO = "licigov:platform-mfa:recovery-code:v2";
const KID_INFO = "licigov:platform-mfa:kid:v2";

export type MfaKeySource = "dedicated" | "dedicated_previous" | "session_derived";

export interface MfaKey {
  readonly kid: string;
  readonly source: MfaKeySource;
  readonly enc: Buffer;
  readonly mac: Buffer;
}

export interface MfaKeyring {
  /** Chave usada para cifrar/gerar; null quando a chave dedicada configurada é inválida. */
  readonly active: MfaKey | null;
  readonly activeProblem: string | null;
  /** Chaves aceitas na leitura (inclui a ativa), por kid. */
  readonly readable: ReadonlyMap<string, MfaKey>;
  /** Chave do formato v1 (ADMIN-4), somente leitura. */
  readonly legacyV1: Buffer | null;
}

export class MfaKeyUnavailableError extends Error {
  constructor(readonly problem: string) {
    super(`Proteção do MFA indisponível: ${problem}. Corrija PLATFORM_MFA_ENCRYPTION_KEY antes de cadastrar o MFA.`);
    this.name = "MfaKeyUnavailableError";
  }
}

/** Chave v1 (ADMIN-4) — mantida só para ler registros antigos e para os testes de compatibilidade. */
export function deriveMfaKey(rootSecret: string): Buffer {
  if (!rootSecret) throw new Error("Segredo raiz ausente para a chave de MFA.");
  return Buffer.from(hkdfSync("sha256", rootSecret, V1_SALT, V1_INFO, 32));
}

function deriveV2Key(rootSecret: string, source: MfaKeySource): MfaKey {
  const enc = Buffer.from(hkdfSync("sha256", rootSecret, V2_SALT, V2_ENC_INFO, 32));
  const mac = Buffer.from(hkdfSync("sha256", rootSecret, V2_SALT, V2_MAC_INFO, 32));
  const fp = Buffer.from(hkdfSync("sha256", rootSecret, V2_SALT, KID_INFO, 8)).toString("base64url");
  return { kid: `${source === "session_derived" ? "s" : "d"}${fp}`, source, enc, mac };
}

/** Monta o chaveiro a partir do segredo de sessão e da configuração dedicada (puro; testável sem env). */
export function buildMfaKeyring(input: { sessionSecret: string; config: PlatformMfaKeyConfig }): MfaKeyring {
  const readable = new Map<string, MfaKey>();
  const session = input.sessionSecret ? deriveV2Key(input.sessionSecret, "session_derived") : null;
  let active: MfaKey | null = null;
  let activeProblem: string | null = null;

  if (input.config.current.state === "valid") {
    active = deriveV2Key(input.config.current.value, "dedicated");
  } else if (input.config.current.state === "invalid") {
    activeProblem = `PLATFORM_MFA_ENCRYPTION_KEY inválida (${input.config.current.reason})`;
  } else {
    active = session;
    if (!active) activeProblem = "segredo de sessão ausente";
  }
  if (active) readable.set(active.kid, active);
  if (input.config.previous.state === "valid") {
    const prev = deriveV2Key(input.config.previous.value, "dedicated_previous");
    if (!readable.has(prev.kid)) readable.set(prev.kid, prev);
  }
  if (session && !readable.has(session.kid)) readable.set(session.kid, session);
  return {
    active, activeProblem, readable,
    legacyV1: input.sessionSecret ? deriveMfaKey(input.sessionSecret) : null,
  };
}

let cachedRing: MfaKeyring | null = null;
/** Chaveiro do processo (configuração lida via `server/config`, uma vez). */
export function activeMfaKeyring(): MfaKeyring {
  if (!cachedRing) cachedRing = buildMfaKeyring({ sessionSecret: AUTH_CONFIG.cookieSecret, config: getPlatformMfaKeyConfig() });
  return cachedRing;
}

function aadFor(userId: number): Buffer {
  return Buffer.from(`licigov:platform-mfa:user:${userId}`, "utf8");
}

/** Cifra o segredo TOTP para `userId` com a chave ativa. Sem chave ativa ⇒ MfaKeyUnavailableError (nunca degrada). */
export function encryptMfaSecret(plain: Uint8Array, userId: number, ring: MfaKeyring = activeMfaKeyring()): string {
  if (!ring.active) throw new MfaKeyUnavailableError(ring.activeProblem ?? "chave ausente");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ring.active.enc, iv);
  cipher.setAAD(aadFor(userId));
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v2", ring.active.kid, iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export type DecryptedMfaSecret = {
  readonly secret: Buffer;
  /** true ⇒ o registro já está no formato e na chave ativos; false ⇒ recifrar no próximo uso bem-sucedido. */
  readonly current: boolean;
};

function gcmOpen(key: Buffer, iv: string, tag: string, ct: string, aad: Buffer | null): Buffer | null {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]);
  } catch {
    return null;
  }
}

/** Decifra; adulteração, chave desconhecida, conta errada (AAD) ou formato inválido ⇒ null (o chamador recusa). */
export function decryptMfaSecret(stored: string, userId: number, ring: MfaKeyring = activeMfaKeyring()): DecryptedMfaSecret | null {
  const parts = stored.split(".");
  if (parts.length === 5 && parts[0] === "v2") {
    const key = ring.readable.get(parts[1]);
    if (!key) return null;
    const secret = gcmOpen(key.enc, parts[2], parts[3], parts[4], aadFor(userId));
    return secret ? { secret, current: ring.active?.kid === key.kid } : null;
  }
  if (parts.length === 4 && parts[0] === "v1" && ring.legacyV1) {
    const secret = gcmOpen(ring.legacyV1, parts[1], parts[2], parts[3], null);
    return secret ? { secret, current: false } : null;
  }
  return null;
}

/** Código de recuperação novo pronto para persistir: HMAC com a chave ativa (nunca o código em claro). */
export function protectRecoveryCode(code: string, ring: MfaKeyring = activeMfaKeyring()): StoredRecoveryCode {
  if (!ring.active) throw new MfaKeyUnavailableError(ring.activeProblem ?? "chave ausente");
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) throw new Error("Código de recuperação gerado em formato inválido.");
  return { hash: macHex(ring.active.mac, normalized), usedAt: null, alg: "hmac-sha256", kid: ring.active.kid };
}

function macHex(key: Buffer, normalized: string): string {
  return createHmac("sha256", key).update(`licigov-mfa-recovery:${normalized}`).digest("hex");
}

function safeHexEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ba.length === bb.length && ba.length > 0 && timingSafeEqual(ba, bb);
}

/** Índice do código de recuperação NÃO usado que corresponde à entrada (HMAC v2 ou SHA-256 legado); -1 se nenhum. */
export function matchStoredRecoveryCode(
  stored: readonly StoredRecoveryCode[], input: string, ring: MfaKeyring = activeMfaKeyring(),
): number {
  const normalized = normalizeRecoveryCode(input);
  if (!normalized) return -1;
  let legacy: string | null = null;
  const macByKid = new Map<string, string>();
  return stored.findIndex((c) => {
    if (c.usedAt !== null) return false;
    if (c.alg === "hmac-sha256") {
      if (!c.kid) return false;
      const key = ring.readable.get(c.kid);
      if (!key) return false;
      let mac = macByKid.get(c.kid);
      if (!mac) { mac = macHex(key.mac, normalized); macByKid.set(c.kid, mac); }
      return safeHexEqual(c.hash, mac);
    }
    legacy ??= hashRecoveryCode(normalized);
    return safeHexEqual(c.hash, legacy);
  });
}

/**
 * ADMIN-6 (auditoria) — há código de recuperação AINDA NÃO usado protegido por uma chave que não é a ativa? Esses códigos
 * não podem ser refeitos pelo servidor (ele nunca guarda o código em claro): valem só enquanto aquela chave continuar no
 * chaveiro. O dono da conta precisa GERAR NOVOS CÓDIGOS antes de a chave sair (remover `_PREVIOUS` ou rotacionar o
 * JWT_SECRET). Códigos SHA-256 legados não dependem de chave (falso). Sem chave ativa válida (configuração inválida),
 * gerar novos códigos é impossível — o problema já aparece no painel, então também falso.
 */
export function recoveryCodesOnInactiveKey(stored: readonly StoredRecoveryCode[], ring: MfaKeyring = activeMfaKeyring()): boolean {
  const activeKid = ring.active?.kid;
  if (!activeKid) return false;
  return stored.some((c) => c.usedAt === null && c.alg === "hmac-sha256" && c.kid !== activeKid);
}

export type MfaKeyStatus = {
  /** dedicated = chave própria; session_derived = derivada do segredo de sessão (padrão compatível); invalid = configurada errada. */
  readonly protection: "dedicated" | "session_derived" | "invalid";
  readonly previousKeyConfigured: boolean;
  readonly activeKeyId: string | null;
  readonly problem: string | null;
};

/** Situação da proteção (sem revelar chave): exibida ao Owner e usada pelo roteiro de ativação. */
export function mfaKeyStatus(ring: MfaKeyring = activeMfaKeyring(), config: PlatformMfaKeyConfig = getPlatformMfaKeyConfig()): MfaKeyStatus {
  return {
    protection: !ring.active ? "invalid" : ring.active.source === "dedicated" ? "dedicated" : "session_derived",
    previousKeyConfigured: config.previous.state === "valid",
    activeKeyId: ring.active?.kid ?? null,
    problem: ring.activeProblem ?? (config.previous.state === "invalid" ? `PLATFORM_MFA_ENCRYPTION_KEY_PREVIOUS ignorada (${config.previous.reason})` : null),
  };
}

/** Para a recifragem preguiçosa: a chave/forma de cada registro de MFA (sem decifrar). */
export function describeStoredSecret(stored: string): { format: "v1" | "v2" | "unknown"; kid: string | null } {
  const parts = stored.split(".");
  if (parts.length === 5 && parts[0] === "v2") return { format: "v2", kid: parts[1] };
  if (parts.length === 4 && parts[0] === "v1") return { format: "v1", kid: null };
  return { format: "unknown", kid: null };
}
