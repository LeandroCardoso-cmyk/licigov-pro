import { describe, expect, it } from "vitest";
import { definitionDecisionOf, documentsInJourney, type DefinitionDocumentState } from "../../domain/definitionDocument";
import { emissionBlockers } from "../../domain/emissionPreconditions";
import { missingOfficialKinds, processIssueRefusalMessage } from "../../domain/processIssuance";
import {
  citedPieceHashes, groupedHash, isTechnicalPieceKey, outdatedPieceReferences, pieceAsCited, pieceEmissionIssues, pieceSuggestions, readTechnicalPiecePins, relationMatchesPieces, technicalPieceDeclaration, technicalPieceId, technicalPieceKey, technicalPiecePins,
  type TechnicalPiece, type TechnicalPieceDeclaration, type TechnicalPieceVersion,
} from "../../domain/technicalPieces";

const none = { draft: false, official: false };
const state = (over: Partial<DefinitionDocumentState> = {}): DefinitionDocumentState => ({ decision: null, unreadable: false, projetoBasico: none, termoReferencia: none, ...over });
const H1 = "a1".repeat(32), H2 = "b2".repeat(32);
const declaration: TechnicalPieceDeclaration = { type: "MEMORIAL_DESCRITIVO", title: "Memorial", externalVersion: "R01", situation: "OFICIAL", origin: "Setor sintético" };
const version = (sha256: string, over: Partial<TechnicalPieceVersion> = {}, decl: Partial<TechnicalPieceDeclaration> = {}): TechnicalPieceVersion => ({
  pieceId: "0".repeat(16), revision: 1, outcome: "registrada", declaration: { ...declaration, ...decl }, file: { name: "memorial.pdf", mimeType: "application/pdf", sizeBytes: 10, sha256 },
  recordedAt: "2027-01-01", recordedBy: "Pessoa", reason: "Registro", ...over,
});
const piece = (current: TechnicalPieceVersion, history: TechnicalPieceVersion[] = []): TechnicalPiece => ({ pieceId: current.pieceId, current, history });
const IN_EDITAL = { onlyCited: true };
const cite = (h: string) => `| 1 | Memorial | memorial.pdf, versão R01, SHA-256 ${groupedHash(h)} |`;

describe("documento de definição na jornada", () => {
  it("sem decisão a jornada é a de sempre; o Projeto Básico só entra por decisão ou por documento existente", () => {
    expect(documentsInJourney(state())).toEqual(["dfd", "etp", "pesquisa_precos", "tr", "edital"]);
    expect(documentsInJourney(state({ decision: "TR" }))).not.toContain("projeto_basico");
    expect(documentsInJourney(state({ decision: "PROJETO_BASICO" }))).toEqual(["dfd", "etp", "pesquisa_precos", "projeto_basico", "edital"]);
    expect(documentsInJourney(state({ projetoBasico: { draft: true, official: false } }))).toEqual(expect.arrayContaining(["tr", "projeto_basico"]));
    expect(documentsInJourney(state({ decision: "PROJETO_BASICO", termoReferencia: { draft: false, official: true } }))).toContain("tr");
  });
  it("só os dois valores do catálogo são decisão", () => {
    expect(definitionDecisionOf("Projeto Básico")).toBe("PROJETO_BASICO");
    for (const v of ["projeto básico", "", null, true, "toString"]) expect(definitionDecisionOf(v)).toBeNull();
  });
  it("emissão do processo exige o documento adotado, nunca o outro no lugar dele", () => {
    expect(missingOfficialKinds({ etp: {}, tr: {}, edital: {} }, "PROJETO_BASICO")).toEqual(["projeto_basico"]);
    expect(missingOfficialKinds({ etp: {}, projeto_basico: {}, edital: {} }, "PROJETO_BASICO")).toEqual([]);
    expect(missingOfficialKinds({ etp: {}, projeto_basico: {}, edital: {} })).toEqual(["tr"]);
    expect(processIssueRefusalMessage(["projeto_basico"])).toContain("Projeto Básico sem versão OFICIAL emitida");
  });
});

describe("peças técnicas", () => {
  it("o hash agrupado no texto volta ao hash completo, inclusive quebrado em linhas", () => {
    expect(citedPieceHashes(cite(H1))).toEqual([H1]);
    expect(citedPieceHashes(cite(H1).replace(/ (?=a1a1a1a1 a1a1a1a1 \|)/, "\n"))).toEqual([H1]);
    expect(citedPieceHashes("SHA-256 a1a1a1a1 a1a1")).toEqual([]);
  });
  it("relação bate só com exatamente as peças vigentes", () => {
    const row = (h: string) => ({ identificacao: `memorial.pdf, versão R01, SHA-256 ${groupedHash(h)}` });
    expect(relationMatchesPieces([row(H1)], [piece(version(H1))])).toBe(true);
    expect(relationMatchesPieces([row(H1)], [piece(version(H2), [version(H1)])])).toBe(false);
    expect(relationMatchesPieces([row(H1), row(H2)], [piece(version(H1))])).toBe(false);
    expect(relationMatchesPieces(undefined, [piece(version(H1))])).toBe(false);
  });
  it("preliminar, trocada, retirada ou desconhecida impede a emissão; oficial vigente não", () => {
    expect(pieceEmissionIssues(cite(H1), [piece(version(H1))])).toEqual([]);
    expect(pieceEmissionIssues(cite(H1), [piece(version(H1, {}, { situation: "PRELIMINAR" }))])[0]).toContain("preliminar");
    expect(pieceEmissionIssues(cite(H1), [piece(version(H2), [version(H1)])])[0]).toContain("substituída");
    expect(pieceEmissionIssues(cite(H1), [piece(version(H1, { outcome: "retirada" }))])[0]).toContain("retirada");
    expect(pieceEmissionIssues(cite(H2), [piece(version(H1))])[0]).toContain("não está registrado");
    const base = { kind: "projeto_basico", content: "texto", contentHash: "c", lastEmittedContentHash: null, lastEmittedVersion: null } as never as Parameters<typeof emissionBlockers>[0];
    expect(emissionBlockers({ ...base, technicalPieceIssues: ["x"] }).map((b) => b.code)).toContain("EMISSION_TECHNICAL_PIECES_PENDING");
    expect(emissionBlockers({ ...base, kind: "edital", technicalPieceIssues: ["x"] }).find((b) => b.code === "EMISSION_TECHNICAL_PIECES_PENDING")?.message).toContain("Anexo I");
    for (const kind of ["dfd", "etp", "tr", "pesquisa_precos"] as const) expect(emissionBlockers({ ...base, kind, technicalPieceIssues: ["x"] }).map((b) => b.code), kind).not.toContain("EMISSION_TECHNICAL_PIECES_PENDING");
  });
  it("relação com dados antigos, peça fora da relação e campo que aponta versão trocada impedem toda emissão do Projeto Básico", () => {
    const now = piece(version(H1, { revision: 2 }, { externalVersion: "R02", artRrt: "ART-2" }), [version(H1)]);
    expect(relationMatchesPieces([{ identificacao: cite(H1) }], [now])).toBe(false);
    expect(pieceEmissionIssues(cite(H1), [now]).join()).toMatch(/diferente do que está registrado/);
    expect(pieceEmissionIssues(cite(H1), [now], IN_EDITAL).join()).toMatch(/diferente do que está registrado/);   // o Edital novo também não leva ART vencida
    expect(pieceEmissionIssues(cite(H1), [piece(version(H1)), piece(version(H2, { pieceId: "1".repeat(16) }))], IN_EDITAL)).toEqual([]);   // peça nova não contradiz o Anexo I
    expect(pieceEmissionIssues(cite(H1), [piece(version(H1)), piece(version(H2, { pieceId: "1".repeat(16) }))])[0]).toContain("não consta da relação");
    expect(pieceEmissionIssues(cite(H1).replace("a1a1a1a1 |", "a1a1a1aX |"), [piece(version(H1))])[0]).toContain("não consta da relação");
    const swapped = piece(version(H2, { revision: 2, file: { ...version(H2).file, name: "memorial_novo.pdf" } }), [version(H1)]);
    const body = `Conforme memorial.pdf, versão R01.\n${cite(H2).replace("memorial.pdf", "memorial novo.pdf")}`;
    expect(pieceEmissionIssues(body, [swapped])).toEqual([expect.stringContaining("ainda cita “memorial.pdf, versão R01”")]);
    expect(outdatedPieceReferences({ "pb.referenciaMemorialDescritivo": "memorial.pdf, versão R01", "pb.referenciaCronograma": "cronograma.pdf, versão R01" }, [swapped])).toEqual(["pb.referenciaMemorialDescritivo"]);
  });
  it("nome ou versão contido em outro não é citação da peça antiga", () => {
    for (const [from, to] of [["1", "1.1"], ["1.0", "1.0.1"], ["R01", "R01-A"], ["1.1", "1"], ["R01-A", "R01"]]) {
      const p = piece(version(H2, { revision: 2 }, { externalVersion: to }), [version(H1, {}, { externalVersion: from })]);
      const body = `Conforme memorial.pdf, versão ${to}.\n${cite(H2).replace("R01", to)}`;
      expect(pieceEmissionIssues(body, [p]), to).toEqual([]);
      expect(outdatedPieceReferences({ "pb.referenciaMemorialDescritivo": `memorial.pdf, versão ${to}` }, [p]), to).toEqual([]);
      expect(pieceEmissionIssues(`Conforme memorial.pdf, versão ${from}.\n${cite(H2).replace("R01", to)}`, [p]).join(), from).toContain("ainda cita");
    }
    // Peça sem relação com o Anexo I, com nome contido no dela, trocada ou retirada depois: o Edital segue livre.
    const other = version("c3".repeat(32), { pieceId: "1".repeat(16), file: { ...version(H2).file, name: "descritivo.pdf", sha256: "c3".repeat(32) } });
    const main = version(H1, { file: { ...version(H1).file, name: "memorial descritivo.pdf" } });
    const body = `Conforme memorial descritivo.pdf, versão R01.\n${cite(H1).replace("memorial.pdf", "memorial descritivo.pdf")}`;
    for (const now of [{ ...other, revision: 2, declaration: { ...other.declaration, externalVersion: "R02" } }, { ...other, revision: 2, outcome: "retirada" as const }]) {
      expect(pieceEmissionIssues(body, [piece(main), piece(now, [other])], IN_EDITAL)).toEqual([]);
    }
  });
  it("o registro fixado na emissão prevalece sobre qualquer registro posterior do mesmo arquivo", () => {
    const first = version(H1), gone = version(H1, { revision: 2, outcome: "retirada" });
    const pins = technicalPiecePins(cite(H1), [piece(first)]);
    expect(pins).toEqual([{ sha256: H1, pieceId: first.pieceId, revision: 1 }]);
    const again = piece(version(H1, { pieceId: "1".repeat(16) }, { title: "Outra", situation: "PRELIMINAR" }));
    expect(pieceAsCited(cite(H1), [again, piece(gone, [first])], H1, readTechnicalPiecePins({ technicalPieces: pins }))).toMatchObject({ changed: "RETIRADA", version: { pieceId: first.pieceId, revision: 1 } });
    expect(readTechnicalPiecePins({ technicalPieces: [{ sha256: 1 }, null] })).toEqual([]);
    expect(readTechnicalPiecePins(null)).toEqual([]);
  });
  it("ART ou responsável retirado numa correção não continua valendo na relação", () => {
    const old = version(H1, {}, { artRrt: "ART 10", technicalResponsible: "Ana Souza" });
    const line = cite(H1).replace("| Memorial |", "| Memorial | Ana Souza | ART 10 |");
    expect(pieceEmissionIssues(line, [piece(old)])).toEqual([]);
    const noArt = version(H1, { revision: 2 }, { technicalResponsible: "Ana Souza" });
    expect(pieceEmissionIssues(line, [piece(noArt, [old])]).join()).toMatch(/diferente do que está registrado/);
    expect(pieceAsCited(line, [piece(noArt, [old])], H1)).toMatchObject({ changed: "SUBSTITUIDA", version: { revision: 1 } });
    // Nome completado depois contém o antigo: não é contradição quando a linha já traz o novo.
    const fuller = version(H1, { revision: 2 }, { artRrt: "ART 10", technicalResponsible: "Ana Souza Lima" });
    expect(pieceEmissionIssues(line.replace("Ana Souza", "Ana Souza Lima"), [piece(fuller, [old])])).toEqual([]);
  });
  it("o pacote mostra a versão da peça que o texto emitido descreve, não a declaração corrigida depois", () => {
    const now = piece(version(H1, { revision: 2 }, { externalVersion: "R02" }), [version(H1)]);
    expect(pieceAsCited(cite(H1), [now], H1)).toMatchObject({ changed: "SUBSTITUIDA", version: { revision: 1 } });
    expect(pieceAsCited(cite(H1), [piece(version(H1))], H1)).toMatchObject({ changed: "NENHUMA" });
    expect(pieceAsCited(cite(H1), [piece(version(H1, { revision: 2, outcome: "retirada" }), [version(H1)])], H1)).toMatchObject({ changed: "RETIRADA", version: { revision: 1 } });
    expect(pieceAsCited(cite(H1), [], H1)).toBeNull();
    // Mesmos dados registrados de novo depois: a versão mostrada continua a primeira, e nada mudou.
    expect(pieceAsCited(cite(H1), [piece(version(H1, { revision: 3 }), [version(H1, { revision: 2 }, { artRrt: "ART-9" }), version(H1)])], H1)).toMatchObject({ changed: "NENHUMA", version: { revision: 1 } });
  });
  it("sem a decisão pelo Projeto Básico ele não vira oficial; os demais documentos não mudam", () => {
    const base = { kind: "projeto_basico", content: "texto", contentHash: "c", lastEmittedContentHash: null, lastEmittedVersion: null, projetoBasicoNotAdopted: true } as never as Parameters<typeof emissionBlockers>[0];
    expect(emissionBlockers(base).map((b) => b.code)).toContain("EMISSION_DEFINITION_DOCUMENT_PENDING");
    expect(emissionBlockers({ ...base, kind: "tr" }).map((b) => b.code)).not.toContain("EMISSION_DEFINITION_DOCUMENT_PENDING");
  });
  it("sugestão só repete o que foi declarado; divergência e ausência ficam para a pessoa", () => {
    const a = pieceSuggestions([piece(version(H1, {}, { technicalResponsible: "Pessoa A" }))]);
    expect(a.values["processo.responsavelTecnicoNome"].value).toBe("Pessoa A");
    expect(a.values["pb.artRrtProjeto"]).toBeUndefined();
    expect(a.rows[0]).not.toHaveProperty("artRrt");
    const b = pieceSuggestions([piece(version(H1, {}, { technicalResponsible: "Pessoa A" })), piece(version(H2, {}, { technicalResponsible: "Pessoa B" }))]);
    expect(b.values["processo.responsavelTecnicoNome"]).toBeUndefined();
    expect(pieceSuggestions([piece(version(H1, { outcome: "retirada" }))]).rows).toEqual([]);
  });
  it("declaração recusa texto que quebraria o quadro e campo desconhecido; a chave é do servidor e do processo", () => {
    expect(technicalPieceDeclaration.safeParse({ ...declaration, title: "a | b" }).success).toBe(false);
    expect(technicalPieceDeclaration.safeParse({ ...declaration, verificado: true }).success).toBe(false);
    expect(technicalPieceId(1, "p", "chave-1234")).toBe(technicalPieceId(1, "p", "chave-1234"));
    expect(technicalPieceId(1, "p", "chave-1234")).not.toBe(technicalPieceId(2, "p", "chave-1234"));
    const key = technicalPieceKey("p1", "a.pdf", 1);
    expect(isTechnicalPieceKey(key, "p1")).toBe(true);
    expect(isTechnicalPieceKey(key, "p2")).toBe(false);
    expect(isTechnicalPieceKey("projeto_basico/p1/../p2/a", "p1")).toBe(false);
  });
});
