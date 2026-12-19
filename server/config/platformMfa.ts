/**
 * ADMIN-6 — chave DEDICADA de proteção do MFA da equipe da plataforma (opcional, desacoplada do JWT_SECRET).
 *
 *  - `PLATFORM_MFA_ENCRYPTION_KEY` (opcional): segredo aleatório com pelo menos 32 caracteres. Configurada ⇒ os segredos
 *    TOTP e os códigos de recuperação NOVOS passam a ser protegidos por ela (rotacionar o JWT_SECRET deixa de afetar o MFA).
 *    Ausente ⇒ comportamento atual: chave derivada do JWT_SECRET (nenhum administrador é bloqueado por falta de configuração).
 *  - `PLATFORM_MFA_ENCRYPTION_KEY_PREVIOUS` (opcional, só durante uma rotação): a chave anterior, usada apenas para LER
 *    registros ainda não recifrados (a recifragem acontece no próximo uso bem-sucedido de cada conta).
 *  - Valor configurado porém INVÁLIDO (curto demais) ⇒ estado `invalid`: o app NÃO cai; o cadastro de MFA novo é recusado
 *    com mensagem explícita (nunca cai silenciosamente para a chave derivada) e a leitura usa só as chaves válidas.
 * Não existe valor padrão: nenhuma chave "de exemplo" é aceita como segredo.
 */
export const PLATFORM_MFA_KEY_MIN_LENGTH = 32;

export type MfaKeySetting =
  | { readonly state: "absent" }
  | { readonly state: "invalid"; readonly reason: string }
  | { readonly state: "valid"; readonly value: string };

export interface PlatformMfaKeyConfig {
  readonly current: MfaKeySetting;
  readonly previous: MfaKeySetting;
}

function parseKey(raw: string | undefined): MfaKeySetting {
  const value = (raw ?? "").trim();
  if (!value) return { state: "absent" };
  if (value.length < PLATFORM_MFA_KEY_MIN_LENGTH) {
    return { state: "invalid", reason: `menos de ${PLATFORM_MFA_KEY_MIN_LENGTH} caracteres` };
  }
  if (new Set(value).size < 8) return { state: "invalid", reason: "pouca variedade de caracteres" };
  return { state: "valid", value };
}

export function getPlatformMfaKeyConfig(env: NodeJS.ProcessEnv = process.env): PlatformMfaKeyConfig {
  return {
    current: parseKey(env.PLATFORM_MFA_ENCRYPTION_KEY),
    previous: parseKey(env.PLATFORM_MFA_ENCRYPTION_KEY_PREVIOUS),
  };
}
