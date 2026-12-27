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
const NUMBER = /^(\d+(?:\.\d+)*)[.)]?\s+/;
const LABEL = /^(?:(\d+(?:\.\d+)*)[.)]?\s+)?\*\*([^*]+?)\.?\*\*\s*(.*)$/;
const JUSTIFICATION = /^justificativa(?:\s+(?:da|para a)\s+(?:necessidade|demanda|contrata[çc][ãa]o)(?:\s+da\s+(?:contrata[çc][ãa]o|demanda|aquisi[çc][ãa]o))?)?$/i;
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

const levelsOf = (line: string): readonly number[] => (NUMBER.exec(line)?.[1].split(".") ?? []).map(Number);
/** `next` é o item seguinte da MESMA numeração? Lista digitada pela pessoa (1., 2., 3.) dentro do trecho não é. */
function follows(own: readonly number[], next: readonly number[]): boolean {
  return own.length > 0 && own.length === next.length && own.slice(0, -1).every((n, i) => n === next[i]) && next[next.length - 1] === own[own.length - 1] + 1;
}

/**
 * Texto de `start` até o fim comprovado do trecho. `null` quando aparece algo que tanto pode ser continuação quanto outro trecho (tabela,
 * subtítulo, numeração fora da sequência): meia justificativa é pior que a pendência.
 */
function readUntil(lines: readonly string[], start: number, ends: (line: string) => boolean, unsure: (line: string) => boolean): string | null {
  for (let i = start; i < lines.length; i++) {
    if (ends(lines[i])) return lines.slice(start, i).join("\n");
    if (unsure(lines[i])) return null;
  }
  return lines.slice(start).join("\n");
}

const hashLevel = (line: string): number => /^(#{1,6})\s/.exec(line)?.[1].length ?? 0;

/** Seção "Justificativa…" de um DFD sem os rótulos do modelo (gerado antes ou trazido pronto). */
function justificationSection(lines: readonly string[]): string | null {
  const at = lines.flatMap((l, i) => (JUSTIFICATION.test(headingText(l) ?? "") ? [i] : []));
  if (at.length !== 1) return null;
  const heading = lines[at[0]];
  const level = hashLevel(heading);
  const own = levelsOf(heading);
  const body = level
    ? readUntil(lines, at[0] + 1, (l) => (hashLevel(l) > 0 && hashLevel(l) <= level) || l.startsWith(">"), (l) => hashLevel(l) > level || l.startsWith("|"))
    : readUntil(lines, at[0] + 1, (l) => isCapsLine(l) || follows(own, levelsOf(l)), (l) => NUMBER.test(l) || hashLevel(l) > 0 || l.startsWith("|"));
  return body === null ? null : usable(body.split("\n").filter((l) => !/^_.*_$/.test(l)).join("\n"));
}

/** Campos cujo texto está identificado na minuta; `{}` quando nada é aproveitável. */
export function draftDocumentTexts(kind: DraftTextDocumentKind, content: string): Readonly<Record<string, string>> {
  const lines = content.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim());
  const pathOf = (line: string): string | undefined => {
    const label = LABEL.exec(line)?.[2].trim() ?? "";
    return Object.hasOwn(LABELLED[kind], label) ? LABELLED[kind][label] : undefined;
  };
  const found = new Map<string, string | null>();
  lines.forEach((line, i) => {
    const path = pathOf(line);
    if (!path) return;
    const own = levelsOf(line);
    const rest = readUntil(lines, i + 1, (l) => hashLevel(l) > 0 || !!pathOf(l) || follows(own, levelsOf(l)), (l) => l.startsWith("|") || levelsOf(l).length > 1);
    found.set(path, found.has(path) || rest === null ? null : usable(`${LABEL.exec(line)![3]}\n${rest}`));
  });
  if (kind === "dfd" && found.size === 0) found.set("dfd.justificativaNecessidade", justificationSection(lines));
  return Object.fromEntries([...found].flatMap(([path, text]) => (text === null ? [] : [[path, text]])));
}
