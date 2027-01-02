/**
 * PB-DOC-JOURNEY-01 — peças técnicas do Projeto Básico feitas FORA do sistema (o próprio projeto, memoriais, planilhas, cronograma, desenhos,
 * especificações, ART ou RRT). O arquivo original é guardado como foi recebido; versão, origem e responsável técnico são DECLARADOS por quem
 * registra; o sistema confere só formato, tamanho e SHA-256. Nada aqui é cálculo, projeto ou aprovação de engenharia. Puro.
 *
 * Persistência: livro de decisões existente (`institutional_decisions`), um assunto por peça (`<processo>:<peça>`), só acréscimo.
 */
import { createHash, randomInt } from "node:crypto";
import { z } from "zod";

export const TECHNICAL_PIECE_SUBJECT = "procurement.technical_piece" as const;
export const TECHNICAL_PIECE_DECISION = "technical_piece_record" as const;
export const TECHNICAL_PIECE_SCHEMA = "technical-piece/1";
export const MAX_TECHNICAL_PIECES = 80;

export const TECHNICAL_PIECE_TYPES = [
  "PROJETO_BASICO", "MEMORIAL_DESCRITIVO", "ESPECIFICACOES", "PLANILHA_ORCAMENTARIA", "COMPOSICAO_BDI", "CRONOGRAMA", "DESENHOS", "LEVANTAMENTOS", "ART_RRT", "OUTRA",
] as const;
export type TechnicalPieceType = (typeof TECHNICAL_PIECE_TYPES)[number];
export const TECHNICAL_PIECE_LABEL: Readonly<Record<TechnicalPieceType, string>> = {
  PROJETO_BASICO: "Projeto básico (documento técnico)", MEMORIAL_DESCRITIVO: "Memorial descritivo", ESPECIFICACOES: "Especificações técnicas",
  PLANILHA_ORCAMENTARIA: "Planilha orçamentária", COMPOSICAO_BDI: "Composição do BDI", CRONOGRAMA: "Cronograma físico-financeiro", DESENHOS: "Desenhos e plantas",
  LEVANTAMENTOS: "Levantamentos e sondagens", ART_RRT: "ART ou RRT", OUTRA: "Outra peça técnica",
};

/** `PRELIMINAR`: ainda em elaboração fora do sistema. `OFICIAL`: declarada como versão final por gestor do órgão. Nenhuma das duas é verificação técnica. */
export const TECHNICAL_PIECE_SITUATIONS = ["PRELIMINAR", "OFICIAL"] as const;
export type TechnicalPieceSituation = (typeof TECHNICAL_PIECE_SITUATIONS)[number];

const text = (max: number) => z.string().trim().min(1).max(max).refine((s) => !/[\u0000-\u001f|]/.test(s), { message: "use uma linha de texto, sem barras verticais" });
/** O que a pessoa declara. Nenhum campo é completado pelo sistema. */
export const technicalPieceDeclaration = z.object({
  type: z.enum(TECHNICAL_PIECE_TYPES),
  title: text(160),
  externalVersion: text(40),
  situation: z.enum(TECHNICAL_PIECE_SITUATIONS),
  /** Quem elaborou (setor, empresa ou profissional). */
  origin: text(200),
  documentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  technicalResponsible: text(160).nullish(),
  technicalRegistry: text(60).nullish(),
  artRrt: text(60).nullish(),
}).strict();
export type TechnicalPieceDeclaration = z.infer<typeof technicalPieceDeclaration>;

const storedFile = z.object({ key: z.string().min(1).max(600), name: z.string().min(1).max(255), mimeType: z.string().min(1).max(120), sizeBytes: z.number().int().positive(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export const technicalPiecePayload = z.object({ declaration: technicalPieceDeclaration, file: storedFile }).strict();
export type TechnicalPiecePayload = z.infer<typeof technicalPiecePayload>;

export type TechnicalPieceOutcome = "registrada" | "retirada";

/** Id da peça derivado do pedido: o reenvio da mesma solicitação nunca cria outra peça. */
export const technicalPieceId = (organizationId: number, processId: string, idempotencyKey: string): string =>
  createHash("sha256").update(`technical-piece:${organizationId}:${processId}:${idempotencyKey.trim()}`).digest("hex").slice(0, 16);
export const technicalPieceSubject = (processId: string, pieceId: string): string => `${processId}:${pieceId}`;
export const TECHNICAL_PIECE_ID = /^[0-9a-f]{16}$/;

const KEY_PREFIX = "projeto_basico";
export const technicalPieceKey = (processId: string, safeName: string, now: number, nonce: number = randomInt(0, 1_000_000)): string =>
  `${KEY_PREFIX}/${processId}/${now}${String(nonce).padStart(6, "0")}-${safeName}`;
/** A referência foi emitida pelo servidor para ESTE processo. */
export const isTechnicalPieceKey = (key: string, processId: string): boolean => {
  const prefix = `${KEY_PREFIX}/${processId}/`;
  return key.startsWith(prefix) && key.length > prefix.length && !key.includes("..");
};

export interface TechnicalPieceVersion {
  readonly pieceId: string; readonly revision: number; readonly outcome: TechnicalPieceOutcome;
  readonly declaration: TechnicalPieceDeclaration; readonly file: Omit<TechnicalPiecePayload["file"], "key">;
  readonly recordedAt: string; readonly recordedBy: string; readonly reason: string;
}
/** Peça com a versão vigente e as anteriores (nunca apagadas). */
export interface TechnicalPiece { readonly pieceId: string; readonly current: TechnicalPieceVersion; readonly history: readonly TechnicalPieceVersion[] }

/** SHA-256 em grupos de oito: cabe na coluna do quadro e continua conferível caractere a caractere. */
export const groupedHash = (sha256: string): string => (sha256.match(/.{8}/g) ?? []).join(" ");
/** Nome do arquivo dentro do texto do documento: sem os sinais que o texto usa como formatação. O nome original fica no registro. */
const plainFileName = (name: string): string => name.replace(/[`*_[\]]/g, " ").replace(/\s+/g, " ").trim();
export const pieceIdentification = (v: Pick<TechnicalPieceVersion, "declaration" | "file">): string =>
  `${plainFileName(v.file.name)}, versão ${v.declaration.externalVersion}, SHA-256 ${groupedHash(v.file.sha256)}`;

const CITED = /SHA-256[\s*:]+((?:[0-9a-f]{8}\s*){8})/gi;
/** Arquivos citados no texto do Projeto Básico (relação de peças), pelo hash completo. */
export function citedPieceHashes(content: string): string[] {
  return [...new Set([...content.matchAll(CITED)].map((m) => m[1].replace(/\s+/g, "").toLowerCase()))].filter((h) => h.length === 64);
}

export interface PieceSuggestions {
  readonly rows: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly values: Readonly<Record<string, { readonly value: string; readonly from: string }>>;
}
const REFERENCES: ReadonlyArray<readonly [string, readonly TechnicalPieceType[]]> = [
  ["pb.referenciaMemorialDescritivo", ["MEMORIAL_DESCRITIVO"]], ["pb.referenciaPlanilhaOrcamentaria", ["PLANILHA_ORCAMENTARIA"]],
  ["pb.referenciaCronograma", ["CRONOGRAMA"]], ["pb.referenciaComposicaoBdi", ["COMPOSICAO_BDI"]],
];
export const PIECES_TABLE_VARIABLE = "pb.relacaoPecasTecnicas";

/** Uma informação, um preenchimento: o que já foi declarado nas peças é oferecido ao Projeto Básico; só vira dado quando a pessoa confere e registra. */
export function pieceSuggestions(pieces: readonly TechnicalPiece[]): PieceSuggestions {
  const active = pieces.filter((p) => p.current.outcome === "registrada").map((p) => p.current);
  const values: Record<string, { value: string; from: string }> = {};
  for (const [name, types] of REFERENCES) {
    const found = active.filter((v) => types.includes(v.declaration.type));
    if (found.length === 1) values[name] = { value: shortIdentification(found[0]), from: "peça técnica registrada" };
  }
  // Só quando todas as peças declaram o mesmo: divergência é da pessoa resolver.
  const single = (name: string, of: (d: TechnicalPieceDeclaration) => string | null | undefined, types?: readonly TechnicalPieceType[]) => {
    const all = [...new Set(active.filter((v) => !types || types.includes(v.declaration.type)).map((v) => of(v.declaration)).filter((v): v is string => !!v))];
    if (all.length === 1) values[name] = { value: all[0], from: "declarado na peça técnica registrada" };
  };
  single("processo.responsavelTecnicoNome", (d) => d.technicalResponsible);
  single("processo.responsavelTecnicoRegistro", (d) => d.technicalRegistry);
  single("pb.artRrtProjeto", (d) => d.artRrt, ["PROJETO_BASICO", "ART_RRT"]);
  return {
    rows: active.map((v, i) => ({
      numero: i + 1, peca: v.declaration.type === "OUTRA" ? v.declaration.title : `${TECHNICAL_PIECE_LABEL[v.declaration.type]}: ${v.declaration.title}`, identificacao: pieceIdentification(v),
      ...(v.declaration.technicalResponsible ? { responsavelTecnico: [v.declaration.technicalResponsible, v.declaration.technicalRegistry].filter(Boolean).join(", ") } : {}),
      ...(v.declaration.artRrt ? { artRrt: v.declaration.artRrt } : {}),
    })),
    values,
  };
}

/** Só letras e números, em palavras: formatação, quebra de coluna e pontuação não contam como diferença. */
const words = (s: string): string => ` ${s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
const mentions = (text: string, value: string | null | undefined): boolean => !value || words(text).includes(words(value));
const declaredData = (v: TechnicalPieceVersion): string[] => [v.declaration.technicalResponsible, v.declaration.technicalRegistry, v.declaration.artRrt].filter((x): x is string => !!x);
/**
 * A linha da relação repete o que esta versão da peça declara (versão, responsável técnico, registro, ART ou RRT)? O que ela não declara não é exigido,
 * mas a linha também não pode manter um dado que só OUTRA versão da mesma peça declarava (ART ou responsável retirado numa correção).
 */
const lineDescribes = (line: string, v: TechnicalPieceVersion, piece: TechnicalPiece): boolean => {
  const own = [...declaredData(v), v.declaration.title, v.declaration.externalVersion, v.file.name].join(" | ");
  return mentions(line, `versão ${v.declaration.externalVersion}, SHA-256`) && declaredData(v).every((x) => mentions(line, x))
    && versionsOf(piece).flatMap(declaredData).every((x) => mentions(own, x) || !mentions(line, x));
};
const versionsOf = (p: TechnicalPiece): TechnicalPieceVersion[] => [p.current, ...p.history];
const activePieces = (pieces: readonly TechnicalPiece[]): TechnicalPiece[] => pieces.filter((p) => p.current.outcome === "registrada");
const activeVersions = (pieces: readonly TechnicalPiece[]): TechnicalPieceVersion[] => activePieces(pieces).map((p) => p.current);
const shortIdentification = (v: TechnicalPieceVersion): string => `${plainFileName(v.file.name)}, versão ${v.declaration.externalVersion}`;

/** A relação gravada no processo já descreve exatamente as peças vigentes, com os dados que elas declaram hoje? */
export function relationMatchesPieces(table: unknown, pieces: readonly TechnicalPiece[]): boolean {
  const lines = Array.isArray(table) ? table.map((r) => Object.values((r ?? {}) as Record<string, unknown>).map(String).join(" | ")) : [];
  const active = activePieces(pieces);
  return citedPieceHashes(lines.join("\n")).length === new Set(active.map((p) => p.current.file.sha256)).size
    && active.every((p) => lines.some((l) => citedPieceHashes(l).includes(p.current.file.sha256) && lineDescribes(l, p.current, p)));
}

/**
 * Versões que não valem mais (substituídas ou retiradas) citadas pelo nome e pela versão, como nos campos que apontam uma peça no corpo do texto. Cada citação
 * conta uma vez, pela identificação mais longa: “versão 1” dentro de “versão 1.1”, ou um nome contido em outro, não é citação da outra peça.
 */
function staleMentions(text: string, pieces: readonly TechnicalPiece[]): TechnicalPieceVersion[] {
  const valid = new Set(activeVersions(pieces).map((v) => words(shortIdentification(v))));
  const all = pieces.flatMap(versionsOf);
  const ids = [...new Set([...valid, ...all.map((v) => words(shortIdentification(v)))])].sort((a, b) => b.length - a.length);
  const stale = new Set<string>();
  // Parágrafos e colunas separados não se juntam numa citação; uma quebra simples de linha dentro dela não a esconde.
  for (const part of text.split(/\n\s*\n|\|/)) {
    let rest = words(part);
    for (const id of ids) while (rest.includes(id)) { rest = rest.replace(id, " | "); if (!valid.has(id)) stale.add(id); }
  }
  return all.filter((v) => stale.has(words(shortIdentification(v))));
}
/** Campos gravados no processo que ainda apontam uma peça que mudou. */
export const outdatedPieceReferences = (registered: Readonly<Record<string, unknown>>, pieces: readonly TechnicalPiece[]): string[] =>
  REFERENCES.map(([name]) => name).filter((name) => typeof registered[name] === "string" && staleMentions(registered[name] as string, pieces).length > 0);

/** Registro exato de cada arquivo citado, fixado na versão oficial no ato da emissão (metadado do documento emitido, que não muda). */
export interface TechnicalPiecePin { readonly sha256: string; readonly pieceId: string; readonly revision: number }
export const TECHNICAL_PIECE_PINS = "technicalPieces";
export const technicalPiecePins = (content: string, pieces: readonly TechnicalPiece[]): TechnicalPiecePin[] =>
  citedPieceHashes(content).flatMap((sha256) => activeVersions(pieces).filter((v) => v.file.sha256 === sha256).map((v) => ({ sha256, pieceId: v.pieceId, revision: v.revision })));
export function readTechnicalPiecePins(metadata: unknown): TechnicalPiecePin[] {
  const list = (metadata as Record<string, unknown> | null | undefined)?.[TECHNICAL_PIECE_PINS];
  return Array.isArray(list) ? list.filter((x): x is TechnicalPiecePin => typeof x?.sha256 === "string" && typeof x?.pieceId === "string" && Number.isInteger(x?.revision)) : [];
}

/**
 * Versão da peça que o documento emitido cita: o registro fixado na emissão, que nenhum registro posterior troca. Documento oficial sem essa fixação (emitido
 * antes dela) usa o primeiro registro do mesmo arquivo que traz os dados do texto.
 */
export function pieceAsCited(content: string, pieces: readonly TechnicalPiece[], sha256: string, pins: readonly TechnicalPiecePin[] = []): { readonly version: TechnicalPieceVersion; readonly changed: "NENHUMA" | "SUBSTITUIDA" | "RETIRADA" } | null {
  const lines = content.split("\n").filter((l) => citedPieceHashes(l).includes(sha256));
  const all = pieces.flatMap((p) => versionsOf(p).filter((v) => v.outcome === "registrada" && v.file.sha256 === sha256).map((version) => ({ p, version }))).sort((a, b) => a.version.revision - b.version.revision);
  const pin = pins.find((x) => x.sha256 === sha256);
  const found = all.find((x) => x.p.pieceId === pin?.pieceId && x.version.revision === pin.revision) ?? all.find((x) => lines.some((l) => lineDescribes(l, x.version, x.p))) ?? all[0];
  if (!found) return null;
  const { version, p: { current } } = found;
  const equal = current.file.sha256 === sha256 && technicalPieceDeclaration.keyof().options.every((k) => (current.declaration[k] ?? null) === (version.declaration[k] ?? null));
  return { version, changed: current.outcome === "retirada" ? "RETIRADA" : equal ? "NENHUMA" : "SUBSTITUIDA" };
}

/**
 * Por que o texto ainda não pode virar versão oficial quanto às peças: a relação precisa trazer todas as peças registradas, oficiais e com os dados que
 * elas declaram hoje (versão, responsável técnico, registro e ART/RRT; tipo e título podem ser ajustados no texto). Vale em TODA emissão do Projeto Básico (uma versão nova nunca nasce com relação ou ART vencida). `onlyCited` confere só o que o
 * texto cita: é o caso do Edital, cujo Anexo I é um Projeto Básico já emitido e que não muda com uma peça acrescentada depois.
 */
export function pieceEmissionIssues(content: string, pieces: readonly TechnicalPiece[], opts: { readonly onlyCited?: boolean } = {}): string[] {
  const out: string[] = [];
  const cited = citedPieceHashes(content);
  const lines = content.split("\n");
  for (const hash of cited) {
    const piece = activePieces(pieces).find((p) => p.current.file.sha256 === hash);
    if (piece) {
      const { current } = piece;
      if (current.declaration.situation === "PRELIMINAR") out.push(`“${current.declaration.title}” está registrada como preliminar`);
      const own = lines.filter((l) => citedPieceHashes(l).includes(hash));
      if (!(own.length ? own : [content]).some((l) => lineDescribes(l, current, piece))) out.push(`a relação traz versão, responsável técnico ou ART/RRT diferente do que está registrado em “${current.declaration.title}”`);
      continue;
    }
    const old = pieces.find((p) => versionsOf(p).some((h) => h.file.sha256 === hash));
    if (old) out.push(`“${old.current.declaration.title}” foi ${old.current.outcome === "retirada" ? "retirada" : "substituída por outra versão"}`);
    else out.push("a relação cita um arquivo que não está registrado neste processo");
  }
  // No Edital só contam as peças que o Projeto Básico relaciona pelo código do arquivo: outra peça do processo não o contradiz.
  const related = opts.onlyCited ? pieces.filter((p) => versionsOf(p).some((v) => cited.includes(v.file.sha256))) : pieces;
  for (const v of staleMentions(content, [...related, ...activePieces(pieces).filter((p) => !related.includes(p)).map((p) => ({ ...p, history: [] }))])) out.push(`o texto ainda cita “${shortIdentification(v)}”, que foi substituída ou retirada`);
  if (!opts.onlyCited) for (const v of activeVersions(pieces)) if (!cited.includes(v.file.sha256)) out.push(`“${v.declaration.title}” está registrada, mas não consta da relação com o código do arquivo`);
  return [...new Set(out)];
}
