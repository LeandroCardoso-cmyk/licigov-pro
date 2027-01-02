/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — ATUALIDADE da minuta (derivada, só leitura): a minuta ainda corresponde às fontes de que nasceu?
 *
 * Nenhum detector novo: o estado vem da revalidação canônica do M1 (minuta composta por modelo) ou do digest de fontes da geração (minuta do
 * gerador anterior). Aqui ficam só os tipos, os rótulos em linguagem do servidor e os avisos impressos no arquivo de trabalho. Nada aqui muda
 * conteúdo, hash, versão ou regra de emissão. Puro.
 */
import { ACTS_FILE_NOTICE, type DraftReadingNote } from "./draftReadingNotes";
import type { ProcessDocument } from "./processReview";

export type DocumentCurrencyState =
  /** Não há minuta. */
  | "ABSENT"
  /** As fontes de que a minuta nasceu são as atuais. */
  | "CURRENT"
  /** Alguma fonte mudou depois da composição. */
  | "OUTDATED"
  /** O texto vigente é a própria versão emitida: não muda mais. */
  | "ISSUED"
  /** Minuta importada, digitada ou de leitura indisponível: a comparação automática não se aplica (nunca apresentada como atual). */
  | "NOT_VERIFIABLE";

export interface CurrencyChange { readonly key: string; readonly label: string; readonly detail?: string }

/** Minuta de outro documento usada como base (ex.: TR do Edital): versão usada × vigente. */
export interface CurrencyBase {
  readonly document: ProcessDocument; readonly label: string; readonly usedRevision: number; readonly currentRevision: number | null; readonly stale: boolean;
  /** Trechos da versão vigente que não estavam na versão usada (amostra curta, para a pessoa reconhecer a mudança). */
  readonly changedExcerpts: readonly string[];
}

export interface CurrencySuggestions {
  readonly executionId: string; readonly count: number;
  /** `false` ⇒ a próxima atualização sai sem as sugestões ainda não conferidas; o que já foi registrado no processo permanece. */
  readonly reusable: boolean; readonly reason: string | null;
}

export interface DocumentCurrency {
  readonly kind: ProcessDocument; readonly label: string;
  readonly state: DocumentCurrencyState;
  readonly revision: number | null; readonly contentHash: string | null; readonly updatedAt: string | null;
  readonly composedByTemplate: boolean;
  /** Há edição humana depois da composição: atualizar pede confirmação (o servidor é a autoridade). */
  readonly humanEdited: boolean;
  readonly changes: readonly CurrencyChange[];
  /** Dados registrados depois da composição que NÃO alteram o texto desta minuta (informação; a emissão reconfere tudo). */
  readonly unaffectedBy?: readonly CurrencyChange[];
  /** O que a atualização traz de novo para o texto (amostra curta). */
  readonly changedExcerpts: readonly string[];
  readonly base: CurrencyBase | null;
  readonly suggestions: CurrencySuggestions | null;
  /** Documento anterior que precisa ser atualizado primeiro. */
  readonly updateFirst: ProcessDocument | null;
  readonly reason: string | null;
  /** O que o texto do modelo diz e ainda não aconteceu ou não está demonstrado (informação de leitura, não pendência de emissão). */
  readonly notes: readonly DraftReadingNote[];
}

export const CURRENCY_DOCUMENT_LABEL: Readonly<Record<ProcessDocument, string>> = {
  dfd: "DFD", etp: "ETP", pesquisa_precos: "Relatório de Pesquisa de Preços", tr: "Termo de Referência", projeto_basico: "Projeto Básico", edital: "Edital",
};

/** Chaves de fonte do registro de composição (`ManifestSource`) em linguagem do servidor. */
const SOURCE_LABEL: Readonly<Record<string, string>> = {
  identity: "Cadastro do órgão", processo: "Dados registrados no processo", itens: "Itens da contratação", tr: "Dados da contratação registrados no TR",
  dfd: "DFD", etp: "ETP", orcamento: "Orçamento", certame: "Configuração do certame", politica: "Perfil de Licitações do órgão",
  normativo: "Base normativa", pesquisa: "Pesquisa de Preços", ciclo: "Situação do processo", resultado: "Resultado", contrato: "Dados do contrato", parecer: "Parecer jurídico",
};
const ROLE_LABEL: Readonly<Record<string, string>> = { TR: "Termo de Referência", ETP: "ETP", DFD: "DFD", PESQUISA: "Relatório de Pesquisa de Preços", PROJETO_BASICO: "Projeto Básico", "termo-referencia": "Termo de Referência", "projeto-basico": "Projeto Básico" };

/** Chave técnica da revalidação (`source:tr`, `official:TR`, `preliminary:TR`, `identity`) → rótulo para a tela. */
export function changeLabel(key: string): CurrencyChange {
  const [scope, ...rest] = key.split(":");
  const name = rest.join(":");
  if (scope === "identity") return { key, label: SOURCE_LABEL.identity };
  if (scope === "official") return { key, label: `${ROLE_LABEL[name] ?? "Documento citado"} (versão oficial)` };
  if (scope === "preliminary") return { key, label: `${ROLE_LABEL[name] ?? "Documento citado"} (minuta)` };
  return { key, label: SOURCE_LABEL[name] ?? "Dados do processo" };
}

/** Uma linha por rótulo (fontes técnicas distintas podem ter o mesmo nome para a pessoa). */
export function distinctChanges(changes: readonly CurrencyChange[]): CurrencyChange[] {
  return changes.filter((c, i) => changes.findIndex((o) => o.label === c.label) === i);
}

const clean = (line: string): string => line.replace(/<!--.*?-->/g, "").replace(/[#*_`>]+/g, "").replace(/\s*\|\s*/g, " | ").replace(/^[\s|-]+|[\s|]+$/g, "").replace(/\s+/g, " ").trim();
const MAX_EXCERPT = 180;

/** Linhas novas da versão vigente em relação à usada. Linha com marcador pendente não é mostrada como informação. */
export function changedExcerpts(used: string, current: string, limit = 3): string[] {
  const before = new Set(used.split("\n").map(clean));
  const out: string[] = [];
  for (const raw of current.split("\n")) {
    const line = clean(raw);
    if (line.length < 4 || before.has(line) || out.includes(line) || /\[REVISAR/.test(line)) continue;
    out.push(line.length > MAX_EXCERPT ? `${line.slice(0, MAX_EXCERPT - 1)}…` : line);
    if (out.length === limit) break;
  }
  return out;
}

/** O que mudou, em uma frase curta (tela e arquivo usam o mesmo texto). */
export function describeChanges(c: Pick<DocumentCurrency, "changes" | "base">): string {
  const base = c.base?.stale ? `${c.base.label} (esta minuta usou a versão ${c.base.usedRevision}${c.base.currentRevision ? `; a vigente é a ${c.base.currentRevision}` : ""})` : null;
  const rest = c.changes.filter((x) => !(c.base?.stale && /^(preliminary|official):/.test(x.key))).map((x) => x.label);
  return [...(base ? [base] : []), ...rest].join("; ") || "dados do processo";
}

/**
 * Avisos impressos no ARQUIVO DE TRABALHO (minuta não emitida). Só apresentação: o conteúdo registrado e o hash não mudam, e o documento
 * oficial emitido nunca passa por aqui.
 */
export function currencyFileNotices(c: DocumentCurrency | null, exported: { readonly revision: number; readonly currentRevision: number } | null = null): string[] {
  // Versão histórica: a comparação de fontes é a da minuta vigente, não a deste arquivo; basta dizer que há versão mais nova.
  const acts = c?.notes.some((n) => n.code === "ATO_NAO_PRATICADO") ? [ACTS_FILE_NOTICE] : [];
  if (exported && exported.revision < exported.currentRevision) {
    return [...acts, `VERSÃO ANTERIOR DA MINUTA: este arquivo traz a versão ${exported.revision}; a vigente é a ${exported.currentRevision}.`];
  }
  return c?.state !== "OUTDATED" ? acts : [...acts, `MINUTA DESATUALIZADA: houve alteração depois da elaboração em ${describeChanges(c)}. Atualize a minuta antes de usar.`];
}
