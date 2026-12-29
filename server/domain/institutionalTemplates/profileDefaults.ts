/**
 * MINUTA-REUSE-01 (D) — padrão do Perfil de Licitações × decisão DESTE processo. Puro.
 *
 * O padrão preenche a minuta como sugestão identificada. Só vira decisão do processo quando uma pessoa com alçada o confirma, uma vez, junto com
 * os demais padrões aplicáveis. O vínculo da confirmação (valor confirmado e versão do Perfil) fica no MESMO registro governado do processo, em
 * caminho que nenhum catálogo declara: os escritores o preservam e ele nunca entra nos dados do documento.
 */
import { templateHash } from "./semanticHash";

export const PROFILE_CONFIRMATION_PATH = "confirmacaoPadroes";

export interface ProfileConfirmationLink {
  /** Impressão do valor confirmado (ou do padrão rejeitado). */
  readonly value: string;
  /** Revisão e impressão do Perfil que a pessoa viu. */
  readonly profileRevision: number;
  readonly profileHash: string;
  /** O padrão foi recusado para este processo: a decisão continua pendente, sem sugestão, até o padrão mudar. */
  readonly rejected?: true;
}

export const valueFingerprint = (value: unknown): string => templateHash(value).slice(0, 16);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Leitura tolerante: vínculo malformado não vale como confirmação de padrão (o valor registrado segue valendo como decisão do processo). */
export function readProfileConfirmations(processSection: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, ProfileConfirmationLink>> {
  const raw = processSection?.[PROFILE_CONFIRMATION_PATH];
  if (!isObj(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, ProfileConfirmationLink & Record<string, unknown>] =>
    isObj(e[1]) && typeof e[1].value === "string" && typeof e[1].profileRevision === "number" && typeof e[1].profileHash === "string"));
}

export type ProfileDefaultState =
  /** Sem padrão aplicável: o que houver no processo é decisão dele. */
  | "NONE"
  /** Padrão disponível e nenhuma decisão no processo: sugestão. */
  | "SUGGESTED"
  /** O padrão confirmado mudou no Perfil depois da confirmação: só esta informação volta a ser sugestão, com o valor novo. */
  | "REOPENED"
  /** O processo já tem decisão própria ou padrão confirmado. */
  | "DECIDED"
  | "REJECTED";

const empty = (v: unknown): boolean => v === undefined || v === null || v === "";

export function profileDefaultState(p: { readonly stored: unknown; readonly defaultValue: unknown; readonly link: ProfileConfirmationLink | undefined }): ProfileDefaultState {
  if (empty(p.defaultValue)) return empty(p.stored) ? "NONE" : "DECIDED";
  const current = valueFingerprint(p.defaultValue);
  if (empty(p.stored)) return p.link?.rejected && p.link.value === current ? "REJECTED" : "SUGGESTED";
  // Valor próprio ou ajustado pela pessoa não depende do Perfil: não há vínculo e a mudança do padrão não o reabre.
  return p.link && !p.link.rejected && p.link.value === valueFingerprint(p.stored) && p.link.value !== current ? "REOPENED" : "DECIDED";
}
