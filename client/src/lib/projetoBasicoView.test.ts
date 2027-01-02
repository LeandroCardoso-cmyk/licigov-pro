import { describe, expect, it } from "vitest";
import { ALLOWED_TASK_ATTACHMENT_MIME_TYPES } from "../../../server/domain/taskAttachmentPolicy";
import { TECHNICAL_PIECE_LABEL, TECHNICAL_PIECE_TYPES, technicalPieceDeclaration } from "../../../server/domain/technicalPieces";
import { journeyKindsOf, journeyStates, nextJourneyKind } from "./documentJourney";
import { actionForDefinition } from "./editalPreparation";
import { EMPTY_PIECE, MAX_PIECE_BYTES, PIECE_ACCEPT, PIECE_TYPES, definitionNotice, pieceDeclaration, pieceFormOf, pieceFormProblems, pieceMime, type DefinitionView } from "./projetoBasicoView";

const no = { draft: false, official: false };
const d = (over: Partial<DefinitionView> = {}): DefinitionView => ({ decision: null, unreadable: false, projetoBasico: no, termoReferencia: no, ...over });
const ok = { ...EMPTY_PIECE, type: "DESENHOS" as const, title: "Planta", externalVersion: "R01", origin: "Setor" };
const file = { name: "planta.pdf", size: 10 };

describe("decisão TR ou Projeto Básico na tela", () => {
  it("pendência é explícita no Projeto Básico e discreta no TR; divergência leva à etapa certa", () => {
    expect(definitionNotice(d(), "PROJETO_BASICO")).toMatchObject({ tone: "warn" });
    expect(definitionNotice(d(), "TR")).toMatchObject({ tone: "ok", openStage: "projeto_basico" });
    expect(definitionNotice(d({ decision: "PROJETO_BASICO" }), "TR")).toMatchObject({ tone: "warn", openStage: "projeto_basico" });
    expect(definitionNotice(d({ decision: "TR" }), "TR")).toMatchObject({ tone: "ok", openStage: null });
    expect(definitionNotice(d({ unreadable: true }), "TR").text).toContain("não pôde ser lido");
  });
  it("a jornada segue o servidor, não esconde a etapa aberta e continua a de sempre sem leitura", () => {
    expect(journeyKindsOf(undefined)).toEqual(["dfd", "etp", "tr", "edital"]);
    const pb = journeyKindsOf(["dfd", "etp", "pesquisa_precos", "projeto_basico", "edital"]);
    expect(pb).toEqual(["dfd", "etp", "projeto_basico", "edital"]);
    expect(nextJourneyKind("etp", pb)).toBe("projeto_basico");
    expect(nextJourneyKind("etp")).toBe("tr");
    expect(journeyKindsOf(["dfd", "etp", "tr", "edital"], "projeto_basico")).toEqual(["dfd", "etp", "tr", "projeto_basico", "edital"]);
    expect(journeyStates([], null, null, pb).map((s) => s.kind)).toEqual(pb);
  });
  it("a pendência do Edital abre o documento adotado", () => {
    const tr = { label: "Abrir o TR", stage: "tr" as const };
    expect(actionForDefinition(tr, "PROJETO_BASICO")).toEqual({ label: "Abrir o Projeto Básico", stage: "projeto_basico" });
    expect(actionForDefinition(tr, "TR")).toBe(tr);
    expect(actionForDefinition({ label: "x", stage: "price" }, "PROJETO_BASICO").stage).toBe("price");
  });
});

describe("formulário da peça técnica", () => {
  it("tipos, rótulos e formatos são os do servidor", () => {
    expect(PIECE_TYPES.map(([k]) => k)).toEqual([...TECHNICAL_PIECE_TYPES]);
    for (const [k, l] of PIECE_TYPES) expect(TECHNICAL_PIECE_LABEL[k]).toBe(l);
    for (const ext of PIECE_ACCEPT.split(",")) expect(ALLOWED_TASK_ATTACHMENT_MIME_TYPES).toContain(pieceMime(`a${ext}`, ""));
  });
  it("aponta só o que falta; responsável e ART em branco não são inventados", () => {
    expect(pieceFormProblems(EMPTY_PIECE, null, "2027-01-02")).toHaveLength(5);
    expect(pieceFormProblems(ok, file, "2027-01-02")).toEqual([]);
    expect(pieceFormProblems({ ...ok, documentDate: "2027-01-03" }, { ...file, size: MAX_PIECE_BYTES + 1 }, "2027-01-02")).toHaveLength(2);
    const sent = pieceDeclaration(ok);
    expect(sent.artRrt).toBeUndefined();
    expect(technicalPieceDeclaration.safeParse(sent).success).toBe(true);
  });
  it("nova versão reaproveita o declarado, mas pede a versão e volta a preliminar", () => {
    expect(pieceFormOf({ ...ok, situation: "OFICIAL", artRrt: null })).toMatchObject({ title: "Planta", externalVersion: "", situation: "PRELIMINAR", artRrt: "" });
  });
});
