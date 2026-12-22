/**
 * Municípios brasileiros por UF — snapshot local do IBGE (ADMIN-UX-02, UX-05).
 *
 * Proveniência do snapshot (`ibgeMunicipios.json`):
 * - Origem: IBGE, API de Localidades (`/api/v1/localidades/municipios`), coleta de 11/09/2026,
 *   redistribuída com atribuição no pacote npm `@br-geo-kit/ibge@1.0.0` (MIT; dado público do IBGE).
 * - Conferência cruzada na geração: os 5.571 códigos IBGE coincidem 1:1 com a base independente
 *   `kelvins/municipios-brasileiros` (MIT); 31 nomes divergem só por grafia atualizada pelo IBGE
 *   (ex.: "Assú", "Tabocão") e prevalece o nome da API do IBGE.
 * - Formato: `{ UF: [[códigoIBGE, nome], ...] }`, ordenado por nome sem acentos.
 *
 * O snapshot é carregado sob demanda (import dinâmico → chunk separado no build) e não depende de
 * serviço remoto em tempo de execução. Município é dado auxiliar de prospecção: o cadastro continua
 * aceitando entrada manual identificada e registros legados (ex.: o sintético "Vila Horizonte").
 */
export type Municipality = { readonly code: string; readonly name: string };

export type MunicipalitySnapshot = Readonly<Record<string, ReadonlyArray<readonly [string, string]>>>;

export const MUNICIPALITY_SNAPSHOT_SOURCE =
  "IBGE — API de Localidades (snapshot local de 11/09/2026)";

let cache: Promise<MunicipalitySnapshot> | null = null;

/** Carrega (uma vez) o snapshot completo. Em falha, a próxima chamada tenta de novo. */
export function loadMunicipalitySnapshot(): Promise<MunicipalitySnapshot> {
  if (!cache) {
    cache = import("./ibgeMunicipios.json")
      .then((mod) => (mod.default ?? mod) as unknown as MunicipalitySnapshot)
      .catch((err: unknown) => {
        cache = null;
        throw err;
      });
  }
  return cache;
}

export function municipalitiesOf(
  snapshot: MunicipalitySnapshot,
  uf: string | null | undefined,
): Municipality[] {
  if (!uf) return [];
  const rows = snapshot[uf.toUpperCase()] ?? [];
  return rows.map(([code, name]) => ({ code, name }));
}

/** Normalização para busca: sem acentos, minúsculas, espaços colapsados. */
export function normalizeForSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Indica se o nome informado corresponde (sem acentos/caixa) a um município oficial da UF. */
export function isOfficialMunicipality(
  snapshot: MunicipalitySnapshot,
  uf: string | null | undefined,
  name: string | null | undefined,
): boolean {
  if (!uf || !name) return false;
  const target = normalizeForSearch(name);
  return (snapshot[uf.toUpperCase()] ?? []).some(([, n]) => normalizeForSearch(n) === target);
}
