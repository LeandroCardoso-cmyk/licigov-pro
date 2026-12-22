/**
 * ADMIN-UX-02 (UX-06) — consulta de CNPJ para o cadastro do CLIENTE COMERCIAL (back-office do fornecedor).
 *
 * REUTILIZA a integração já existente no produto (`consultCNPJ`, BrasilAPI — dados públicos do CNPJ; não é integração
 * oficial da Receita Federal, e a tela diz isso). Sem credencial, sem custo, sem scraping.
 *
 * Minimização (LGPD): só se transmite o CNPJ e só se devolve o que o cadastro usa — razão social, nome fantasia,
 * situação cadastral, UF e município. Quadro societário, e-mail e telefone da resposta NÃO são lidos nem devolvidos.
 * Nada é gravado aqui: a tela preenche apenas campos vazios e o usuário revisa antes de salvar.
 *
 * Proteções: CNPJ validado antes de qualquer chamada; tempo máximo de espera (`CNPJ_LOOKUP_TIMEOUT_MS`); limite de
 * consultas por conta (janela deslizante em memória — o suficiente para uso humano num único processo).
 */
import { cleanCNPJ, consultCNPJ, validateCNPJ, type ConsultCnpjOptions } from "./cnpjValidator";
import { isBrazilianUf } from "@shared/geo/brazilianStates";
import { loadMunicipalitySnapshot, normalizeForSearch } from "@shared/geo/municipalities";

export const CNPJ_LOOKUP_SOURCE_LABEL = "BrasilAPI (dados públicos do CNPJ; não é consulta oficial da Receita Federal)";
export const CNPJ_LOOKUP_MAX_PER_WINDOW = 10;
export const CNPJ_LOOKUP_WINDOW_MS = 60_000;

export type CnpjLookupOutcome =
  | {
      readonly status: "found";
      readonly source: string;
      readonly data: {
        readonly legalName: string | null;
        readonly tradeName: string | null;
        readonly registrationStatus: string | null;
        readonly uf: string | null;
        readonly municipio: string | null;
        /** O município devolvido coincide com a lista oficial do IBGE da UF (nome normalizado para a grafia do IBGE). */
        readonly municipioMatchesIbge: boolean;
      };
    }
  | { readonly status: "invalid" | "not_found" | "unavailable" | "rate_limited"; readonly source: string; readonly message: string };

const recentByActor = new Map<number, number[]>();

/** Registra a tentativa e indica se ela está dentro do limite. Exportado para teste. */
export function takeCnpjLookupSlot(actorUserId: number, now: number = Date.now()): boolean {
  const since = now - CNPJ_LOOKUP_WINDOW_MS;
  const recent = (recentByActor.get(actorUserId) ?? []).filter((t) => t > since);
  if (recent.length >= CNPJ_LOOKUP_MAX_PER_WINDOW) {
    recentByActor.set(actorUserId, recent);
    return false;
  }
  recent.push(now);
  recentByActor.set(actorUserId, recent);
  return true;
}

export function resetCnpjLookupLimiterForTests(): void {
  recentByActor.clear();
}

function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const t = value.replace(/\s+/g, " ").trim();
  return t === "" ? null : t.slice(0, max);
}

async function officialMunicipality(uf: string | null, raw: string | null): Promise<{ name: string | null; matches: boolean }> {
  if (!raw) return { name: null, matches: false };
  if (!uf) return { name: raw, matches: false };
  try {
    const snapshot = await loadMunicipalitySnapshot();
    const target = normalizeForSearch(raw);
    const hit = (snapshot[uf] ?? []).find(([, name]) => normalizeForSearch(name) === target);
    return hit ? { name: hit[1], matches: true } : { name: raw, matches: false };
  } catch {
    return { name: raw, matches: false };
  }
}

export async function lookupCnpjForCommercialClient(
  rawCnpj: string,
  actorUserId: number,
  options: ConsultCnpjOptions & { readonly now?: number } = {},
): Promise<CnpjLookupOutcome> {
  const source = CNPJ_LOOKUP_SOURCE_LABEL;
  const cnpj = cleanCNPJ(rawCnpj ?? "");
  const validation = validateCNPJ(cnpj);
  if (!validation.isValid) return { status: "invalid", source, message: validation.error ?? "CNPJ inválido." };
  if (!takeCnpjLookupSlot(actorUserId, options.now)) {
    return { status: "rate_limited", source, message: "Muitas consultas em sequência. Aguarde um minuto e tente de novo." };
  }
  const result = await consultCNPJ(cnpj, options);
  if (!result.success || !result.data) {
    const notFound = (result.error ?? "").toLowerCase().includes("não encontrado");
    return notFound
      ? { status: "not_found", source, message: "CNPJ não encontrado na base pública consultada. Preencha os dados manualmente." }
      : { status: "unavailable", source, message: "Consulta indisponível no momento. Preencha os dados manualmente." };
  }
  const ufRaw = clean(result.data.uf, 2)?.toUpperCase() ?? null;
  const uf = ufRaw && isBrazilianUf(ufRaw) ? ufRaw : null;
  const municipio = await officialMunicipality(uf, clean(result.data.municipio, 100));
  return {
    status: "found",
    source,
    data: {
      legalName: clean(result.data.razaoSocial, 255),
      tradeName: clean(result.data.nomeFantasia, 255),
      registrationStatus: clean(result.data.situacao, 60),
      uf,
      municipio: municipio.name,
      municipioMatchesIbge: municipio.matches,
    },
  };
}
