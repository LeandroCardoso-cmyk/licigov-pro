/**
 * MINUTA-REUSE-01 (E) — identidade SEMÂNTICA de cada marcador `[REVISAR: …]` da minuta. Puro.
 *
 * O compositor sabe, no momento em que escreve o marcador, de qual dado, decisão, trecho ou documento ele depende. Essa dependência é a chave: a
 * mesma chave em documentos diferentes é a MESMA informação, resolvida uma vez. O texto do marcador nunca agrupa: rótulos iguais podem tratar de
 * dados diferentes (nome e cargo da mesma pessoa, por exemplo) e a mesma informação pode aparecer com textos diferentes.
 */
export type DraftMarkerKind =
  | "LACUNA" | "DECISAO_PENDENTE" | "FATO_EXTRAIDO" | "SUGESTAO_REDACAO" | "SUGESTAO_TECNICA" | "PADRAO_DO_PERFIL"
  | "TRECHO_IA" | "REFERENCIA" | "AFIRMACAO_SEM_REGISTRO" | "REMISSAO" | "CADASTRO_INVALIDO";

export interface DraftMarkerRef {
  /** Variável do catálogo, `doc:<tipo>` (documento oficial citado) ou `texto:<assunto>` (sem campo no modelo). */
  readonly key: string;
  readonly kind: DraftMarkerKind;
  /** Demais decisões que condicionam o mesmo trecho. */
  readonly alsoDependsOn?: readonly string[];
}

/** Citação de documento oficial em linha (variável) e por referência estrutural são a mesma dependência. */
export const officialDocumentKey = (kind: string): string => `doc:${kind}`;
export const textOnlyKey = (topic: string): string => `texto:${topic}`;

/** Trechos de IA do Edital cujo conteúdo já existe como dado do TR: a informação é uma só. */
const SLOT_INFORMATION: Readonly<Record<string, string>> = Object.freeze({
  "obrigacoes-especificas-contratado": "contratacao.obrigacoesEspecificasContratado",
  "obrigacoes-especificas-contratante": "contratacao.obrigacoesEspecificasContratante",
});
export const slotInformationKey = (slotKey: string): string => SLOT_INFORMATION[slotKey] ?? textOnlyKey(slotKey);

const MARK_RE = /\[REVISAR:/g;
export const countReviewMarks = (text: string): number => text.match(MARK_RE)?.length ?? 0;
