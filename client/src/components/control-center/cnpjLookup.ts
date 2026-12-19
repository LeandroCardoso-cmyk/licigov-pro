/**
 * ADMIN-UX-02 (UX-06) — aplicação do resultado da consulta de CNPJ ao formulário do cliente comercial. Puro (testado).
 *
 * Regra: preenche SOMENTE campos vazios; o que o usuário já digitou é mantido e apontado como divergência para
 * revisão. Nada é gravado — o usuário revisa e salva.
 */
export interface CnpjLookupData {
  legalName: string | null;
  tradeName: string | null;
  registrationStatus: string | null;
  uf: string | null;
  municipio: string | null;
  municipioMatchesIbge: boolean;
}

export interface LookupTargetForm {
  legalName: string;
  uf: string;
  municipio: string;
}

export interface LookupMergeResult<T extends LookupTargetForm> {
  next: T;
  filled: Array<{ field: keyof LookupTargetForm; label: string; value: string }>;
  kept: Array<{ field: keyof LookupTargetForm; label: string; current: string; found: string }>;
}

const LABELS: Record<keyof LookupTargetForm, string> = { legalName: "Razão social", uf: "UF", municipio: "Município" };

export function applyCnpjLookup<T extends LookupTargetForm>(form: T, data: CnpjLookupData): LookupMergeResult<T> {
  const next = { ...form };
  const filled: LookupMergeResult<T>["filled"] = [];
  const kept: LookupMergeResult<T>["kept"] = [];
  const consider = (field: keyof LookupTargetForm, found: string | null, canFill = true) => {
    if (!found) return;
    const current = form[field].trim();
    if (current === "") {
      if (!canFill) return;
      next[field] = found as T[typeof field];
      filled.push({ field, label: LABELS[field], value: found });
    } else if (current.toLocaleLowerCase("pt-BR") !== found.toLocaleLowerCase("pt-BR")) {
      kept.push({ field, label: LABELS[field], current, found });
    }
  };
  consider("legalName", data.legalName);
  consider("uf", data.uf);
  // Município só é preenchido se pertence à UF que ficará no formulário (evita município de outra UF).
  const finalUf = (next.uf || "").trim().toUpperCase();
  consider("municipio", data.municipio, !data.uf || finalUf === data.uf);
  return { next, filled, kept };
}
