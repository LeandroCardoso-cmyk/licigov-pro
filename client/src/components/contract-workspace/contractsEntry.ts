/**
 * Entrada no módulo Contratos por link interno: `?contrato=<id>` abre o contrato; `?direta=<id>` abre o assistente com a Contratação Direta
 * já escolhida. Só navegação: o servidor continua conferindo órgão, papel e licença em cada leitura.
 */
export interface ContractsEntry { readonly contractId: string; readonly directWorkspaceId: string }

const ID = /^[a-z0-9_-]{1,40}$/i;

export function contractsEntryFromSearch(search: string): ContractsEntry {
  const params = new URLSearchParams(search);
  const read = (key: string) => { const v = (params.get(key) ?? "").trim(); return ID.test(v) ? v : ""; };
  const contractId = read("contrato");
  return { contractId, directWorkspaceId: contractId ? "" : read("direta") };
}

export const contractHref = (contractId: string): string => `/contratos?contrato=${encodeURIComponent(contractId)}`;
export const newContractFromDirectHref = (workspaceId: string): string => `/contratos?direta=${encodeURIComponent(workspaceId)}`;
