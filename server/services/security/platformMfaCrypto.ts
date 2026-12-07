/**
 * ADMIN-4 — cifragem do segredo TOTP em repouso (AES-256-GCM).
 *
 * Chave: HKDF-SHA256 derivada do segredo de sessão já existente (`AUTH_CONFIG.cookieSecret`/JWT_SECRET) com rótulo
 * próprio — nenhum segredo novo precisa ser criado no ambiente. Consequência documentada: rotacionar o JWT_SECRET
 * encerra todas as sessões (já era assim) E exige recadastrar o MFA (o segredo antigo deixa de ser decifrável; a
 * verificação falha FECHADA — nunca aceita código sem conseguir decifrar).
 *
 * Formato persistido: `v1.<iv b64url>.<tag b64url>.<ciphertext b64url>`; `key_version` = 1.
 * A chamada de derivação recebe o segredo por parâmetro (testável sem env).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { AUTH_CONFIG } from "../../config/auth";

export const MFA_KEY_VERSION = 1;
const HKDF_INFO = "licigov:platform-mfa:totp-secret:v1";
const HKDF_SALT = "licigov-platform-mfa";

export function deriveMfaKey(rootSecret: string): Buffer {
  if (!rootSecret) throw new Error("Segredo raiz ausente para a chave de MFA.");
  return Buffer.from(hkdfSync("sha256", rootSecret, HKDF_SALT, HKDF_INFO, 32));
}

let cachedKey: Buffer | null = null;
function activeKey(): Buffer {
  if (!cachedKey) cachedKey = deriveMfaKey(AUTH_CONFIG.cookieSecret);
  return cachedKey;
}

export function encryptMfaSecret(plain: Uint8Array, key: Buffer = activeKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

/** Decifra; qualquer adulteração, chave errada ou formato inválido ⇒ null (o chamador recusa o código). */
export function decryptMfaSecret(stored: string, key: Buffer = activeKey()): Buffer | null {
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]);
  } catch {
    return null;
  }
}
