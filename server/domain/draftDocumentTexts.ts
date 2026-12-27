/**
 * LICIGOV-FAST MINUTA PRIMEIRO — texto escrito DENTRO de uma minuta anterior (DFD, ETP), localizado para o documento seguinte. Puro, sem I/O.
 *
 * Quem completa a lacuna no próprio documento, ou traz um DFD pronto, não digita o mesmo texto de novo na etapa seguinte. Só se lê o que está
 * inequivocamente identificado: o parágrafo com o rótulo do modelo ou, no DFD sem esses rótulos, a seção "Justificativa…". Trecho com pendência
 * em aberto, repetido ou grande demais não é aproveitado. O texto nunca vira registro aqui.
 */
export type DraftTextDocumentKind = "dfd" | "etp";

/** Rótulo do parágrafo no modelo → campo que o parágrafo expressa. */
const LABELLED: Readonly<Record<DraftTextDocumentKind, Readonly<Record<string, string>>>> = {
  dfd: {
    "Problema a ser resolvido": "dfd.justificativaNecessidade",
    "Consequências do não atendimento": "dfd.consequenciasNaoAtendimento",
    "Base da estimativa": "dfd.baseEstimativaQuantidade",
  },
  etp: {
    "Problema a ser resolvido, sob a perspectiva do interesse público": "etp.descricaoNecessidade",
    "Solução escolhida": "etp.descricaoSolucao",
    "Ciclo de vida do objeto": "etp.cicloVidaObjeto",
    "Normas técnicas e legais aplicáveis ao objeto": "etp.normasTecnicasAplicaveis",
    "Critérios de sustentabilidade": "etp.criteriosSustentabilidade",
    "Manutenção e assistência técnica": "etp.manutencaoAssistencia",
  },
};

const MAX_CHARS = 6000;
const NUMBER = /^\d+(?:\.\d+)*[.)]\s+/;
const LABEL = /^(?:\d+(?:\.\d+)*[.)]\s+)?\*\*([^*]+?)\.?\*\*\s*(.*)$/;
const JUSTIFICATION = /^justificativa(?:\s+(?:da|para a)\s+(?:necessidade|demanda|contrata[çc][ãa]o)\b.*)?$/i;
const PENDING = /\[(?:REVISAR|preencher|a definir)\b|\[\[SYSTEM_/i;

const usable = (text: string): string | null => {
  const t = text.trim();
  return t && t.length <= MAX_CHARS && !PENDING.test(t) ? t : null;
};

const isCapsLine = (line: string): boolean => /\p{Lu}{3}/u.test(line) && !/\p{Ll}/u.test(line);
const headingText = (line: string): string | null => {
  const hash = /^#{1,6}\s+(.*)$/.exec(line);
  const bare = (hash ? hash[1] : line).replace(NUMBER, "").replace(/\*\*/g, "").replace(/[:.]\s*$/, "").trim();
  return hash || isCapsLine(line) || (NUMBER.test(line) && JUSTIFICATION.test(bare)) ? bare : null;
};

/** Linhas de `start` até a primeira que abre outro trecho. */
function until(lines: readonly string[], start: number, stops: (line: string) => boolean): string {
  let end = start;
  while (end < lines.length && !stops(lines[end])) end++;
  return lines.slice(start, end).join("\n");
}

/** Seção "Justificativa…" de um DFD sem os rótulos do modelo (gerado antes ou trazido pronto). */
function justificationSection(lines: readonly string[]): string | null {
  const at = lines.flatMap((l, i) => (JUSTIFICATION.test(headingText(l) ?? "") ? [i] : []));
  if (at.length !== 1) return null;
  const marked = lines[at[0]].startsWith("#");
  const body = until(lines, at[0] + 1, (l) => /^#{1,6}\s/.test(l) || /^>/.test(l) || (!marked && (isCapsLine(l) || NUMBER.test(l))));
  return usable(body.split("\n").filter((l) => !/^_.*_$/.test(l)).join("\n"));
}

/** Campos cujo texto está identificado na minuta; `{}` quando nada é aproveitável. */
export function draftDocumentTexts(kind: DraftTextDocumentKind, content: string): Readonly<Record<string, string>> {
  const lines = content.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim());
  const found = new Map<string, string | null>();
  lines.forEach((line, i) => {
    const m = LABEL.exec(line);
    const path = m && Object.hasOwn(LABELLED[kind], m[1].trim()) ? LABELLED[kind][m[1].trim()] : undefined;
    if (!m || !path) return;
    const rest = until(lines, i + 1, (l) => /^(?:#{1,6}\s|\||>)/.test(l) || NUMBER.test(l) || LABEL.test(l));
    found.set(path, found.has(path) ? null : usable(`${m[2]}\n${rest}`));
  });
  if (kind === "dfd" && found.size === 0) found.set("dfd.justificativaNecessidade", justificationSection(lines));
  return Object.fromEntries([...found].flatMap(([path, text]) => (text === null ? [] : [[path, text]])));
}
