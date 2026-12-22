/**
 * ADMIN-UX-02 — reconciliação do formulário de dados do cliente com o servidor (pura, testada).
 *
 * Antes: qualquer recarga do cliente (situação comercial pela sugestão ou pelo seletor, vínculo de organização,
 * implantação) reidratava o formulário inteiro e descartava em silêncio o que estava sendo digitado.
 *
 * Regra:
 * - sem alterações pendentes ⇒ o formulário acompanha o servidor (comportamento de antes, nenhuma confirmação);
 * - com alterações pendentes e os CAMPOS DO FORMULÁRIO inalterados no servidor (mudou só a situação, o vínculo…)
 *   ⇒ as alterações são preservadas e a versão-base avança: salvar depois não sobrescreve nada de ninguém;
 * - com alterações pendentes e os campos do formulário alterados no servidor (outra sessão editou) ⇒ as alterações
 *   são preservadas COM a versão antiga: o CAS do servidor recusa o salvamento (nada é sobrescrito) e a tela oferece
 *   descartar explicitamente para carregar a versão atual. Nada é salvo automaticamente.
 */
export const CLIENT_EDIT_KEYS = [
  "legalName", "cnpj", "uf", "municipio", "contactName", "contactRole", "contactEmail", "contactPhone", "notes",
] as const;
export type ClientEditKey = (typeof CLIENT_EDIT_KEYS)[number];
export type ClientEditFields = Record<ClientEditKey, string>;

export interface ClientEditSource {
  readonly rowVersion: number;
  readonly legalName: string;
  readonly cnpj: string | null;
  readonly uf: string | null;
  readonly municipio: string | null;
  readonly contactName: string | null;
  readonly contactRole: string | null;
  readonly contactEmail: string | null;
  readonly contactPhone: string | null;
  readonly notes: string | null;
}

export interface ClientEditState {
  /** O que está na tela. */
  readonly edit: ClientEditFields;
  /** Valores do servidor sobre os quais a edição foi feita. */
  readonly base: ClientEditFields;
  /** Versão (CAS) correspondente a `base` — é a enviada ao salvar. */
  readonly baseVersion: number;
  /** Os campos do formulário mudaram no servidor depois do início da edição. */
  readonly stale: boolean;
}

export function clientEditFields(c: ClientEditSource): ClientEditFields {
  return {
    legalName: c.legalName, cnpj: c.cnpj ?? "", uf: c.uf ?? "", municipio: c.municipio ?? "",
    contactName: c.contactName ?? "", contactRole: c.contactRole ?? "", contactEmail: c.contactEmail ?? "",
    contactPhone: c.contactPhone ?? "", notes: c.notes ?? "",
  };
}

function sameFields(a: ClientEditFields, b: ClientEditFields): boolean {
  return CLIENT_EDIT_KEYS.every((k) => a[k] === b[k]);
}

export function hasPendingClientEdits(state: ClientEditState | null): boolean {
  return state !== null && !sameFields(state.edit, state.base);
}

/** `force`: aceitar a versão do servidor (após salvar com sucesso ou descarte explícito). */
export function reconcileClientEdit(
  state: ClientEditState | null,
  server: ClientEditSource,
  options: { force?: boolean } = {},
): ClientEditState {
  const fields = clientEditFields(server);
  if (!state || options.force || !hasPendingClientEdits(state)) {
    return { edit: fields, base: fields, baseVersion: server.rowVersion, stale: false };
  }
  if (sameFields(fields, state.base)) {
    // Só atributos fora do formulário mudaram (situação, vínculo…): preserva a edição e avança a base com segurança.
    return { edit: state.edit, base: fields, baseVersion: server.rowVersion, stale: false };
  }
  // Outra sessão alterou os campos: preserva a edição sobre a versão ANTIGA — o servidor recusará o salvamento.
  return { ...state, stale: true };
}
