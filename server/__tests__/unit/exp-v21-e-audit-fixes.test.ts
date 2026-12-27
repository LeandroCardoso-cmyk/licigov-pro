/** EXP-V21 (E) — cada achado da auditoria independente vira um caso. Provider espião; nenhuma IA real. */
import { randomBytes } from "crypto";
import { deflateRawSync } from "zlib";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setActiveProvider } from "../../_core/ai/providerAdapter";
import { buildRetrievalQuery, declaresInsufficiency, detectAnswerDepth, findUnsupportedCitations } from "../../domain/assistantConversation";
import { detectHandoff } from "../../domain/assistantHandoff";
import { selectExcerpts } from "../../domain/assistantReferences";
import { ingestAttachment } from "../../services/assistantAttachmentService";
import { InMemoryConversationRepository, setConversationRepository } from "../../services/assistantConversationRepository";
import { listConversations, openConversation, sendMessage, setProcessReaderForTests, type SendMessageParams } from "../../services/assistantConversationService";
import { docxTooHeavy } from "../../services/assistantDocxGuard";
import { InMemoryConsultationRepository, resetConsultationRepository, setConsultationRepository } from "../../services/institutionalConsultationRepository";
import { setInstitutionalProfileResolverForTests } from "../../services/institutionalConsultationService";
import { docxOf, spyProvider, textPdf, type SpyProvider } from "../helpers/assistantFixtures";

const ANA = { organizationId: 910_071, userId: 11 };
let ai: SpyProvider;
let conversations: InMemoryConversationRepository;
let n = 0;
const say = (message: string, over: Partial<SendMessageParams> = {}) => sendMessage({ owner: ANA, message, clientKey: `auditoria-sintetica-${++n}-000000`, correlationId: `a-${n}`, ...over });

beforeEach(() => {
  const repo = new InMemoryConsultationRepository();
  conversations = new InMemoryConversationRepository(repo);
  setConsultationRepository(repo);
  setConversationRepository(conversations);
  setInstitutionalProfileResolverForTests(async () => ({ state: "PR", municipality: "Município Sintético" }));
  setProcessReaderForTests(null);
  ai = spyProvider();
  setActiveProvider(ai);
});
afterAll(() => { setActiveProvider(null); setConversationRepository(null); resetConsultationRepository(); setInstitutionalProfileResolverForTests(null); setProcessReaderForTests(null); });

describe("encaminhamento", () => {
  it.each([
    "O pregoeiro deve analisar todas as propostas antes da habilitação?", "No pregão, quando devo conferir todos os documentos do licitante?",
    "Verifiquei todos os documentos da empresa e falta a CND. Posso diligenciar?", "Conferi todas as propostas e duas empataram. Como desempatar?",
    "Elaborei o ETP sem pesquisa de preços. Tem problema?", "Gerei o contrato antes do parecer. Tem problema?", "Verifique se o edital pode exigir atestado da empresa",
    "Analise este trecho do atestado", "Análise da proposta exige planilha", "Preciso de parecer jurídico para aditivo de prazo?", "Quero elaborar um ETP, por onde começo?", "Explique a cláusula 8 do edital",
    "Preciso fazer um aditivo de 30% no contrato, tem limite", "Quero desclassificar a proposta inexequível, qual o procedimento", "Preciso fazer contrato para compra de pequeno valor ou basta empenho", "Analise a proposta de aditivo do fornecedor",
    "Pode habilitar empresa com certidão vencida?", "Pode homologar licitação com um licitante?", "Pode fazer contrato verbal?", "Pode fazer aditivo depois do vencimento?",
    "Pode fazer um aditivo de 30%?", "Pode elaborar o ETP depois do TR?",
    "Verifique a documentação que o edital exige", "O fiscal emite parecer sobre o contrato",
  ])("dúvida não é desviada: %s", (m) => { expect(detectHandoff(m)).toBeNull(); });
  it.each([
    ["Confira as propostas dos licitantes", "judgment_central"], ["Compare a proposta inicial com a ajustada", "judgment_central"], ["Analise a habilitação da empresa Alfa", "judgment_central"],
    ["Você pode analisar todas as propostas?", "judgment_central"], ["Quero elaborar um ETP", "procurement_documents"], ["Me ajuda a fazer o ETP", "procurement_documents"], ["Gerar edital", "procurement_documents"],
    ["Preciso de um parecer jurídico", "legal_opinion"], ["Emita um parecer jurídico", "legal_opinion"], ["Bom dia! Elabore o TR", "procurement_documents"],
    ["Pode elaborar o ETP?", "procurement_documents"], ["Pode fazer um parecer jurídico, por favor?", "legal_opinion"], ["Pode me fazer um aditivo?", "contracts"], ["Pode analisar todas as propostas?", "judgment_central"],
    ["Faça a análise completa da proposta", "judgment_central"], ["Faça o julgamento das propostas", "judgment_central"], ["Analise os documentos de habilitação em anexo", "judgment_central"],
    ["Preciso de um ETP para compra de cadeiras", "procurement_documents"], ["Gostaria que você elaborasse o edital", "procurement_documents"], ["Olá, tudo bem? Elabore um ETP", "procurement_documents"],
  ])("pedido é encaminhado: %s", (m, target) => { expect(detectHandoff(m)?.targetId).toBe(target); });
});

describe("citações e selo", () => {
  const sources = [{ title: "LEI Nº 14.133, DE 1º DE ABRIL DE 2021", text: "Art. 75\nÉ dispensável a licitação, na forma do art. 73. Revoga a Lei nº 8.666, de 1993." }];
  it.each([
    "Acórdão TCU-Plenário 1234/2020", "Acórdão do TCU nº 1234/2020", "Súmula do TCU nº 247", "IN SEGES nº 58/2022", "LC 123/2006", "Decreto Federal nº 10.024/2019", "Medida Provisória nº 1.167", "Resolução CNJ nº 5", "Súmula Vinculante 13",
    "o Acórdão do Tribunal de Contas da União nº 1234/2020", "a Orientação Normativa AGU nº 17", "o Acórdão 1234/2020 da 2ª Câmara", "o Acórdão da 2ª Câmara nº 1234/2020",
  ])("aponta %s, ausente do material", (c) => { expect(findUnsupportedCitations(`Conforme ${c}, é permitido.`, [], sources)).toHaveLength(1); });
  it("lista e plural: cada número é conferido", () => {
    for (const c of ["Os Acórdãos nº 1234/2020 e 2345/2021", "As Súmulas 247 e 248", "Os Decretos nº 10.024 e 11.462", "As Leis nº 8.987 e 9.999"]) expect(findUnsupportedCitations(`${c} autorizam.`, [], sources), c).toHaveLength(2);
    expect(findUnsupportedCitations("Os arts. 73 e 75 do Decreto nº 11.462.", ["Decreto nº 11.462"], sources)).toEqual(["art. 73, Decreto nº 11.462", "art. 75, Decreto nº 11.462"]);
  });
  it("não alarma com texto correto comum", () => {
    const material = ["Decreto nº 12.343/2024"];
    for (const ok of ["O art. 75, com os valores do Decreto nº 12.343/2024, permite.", "Nos termos da lei, 3 orçamentos bastam.", "Conforme a lei. 2 propostas são suficientes.", "A Lei nº 14.133, de 1º de abril de 2021, trata disso em 15 dias."]) expect(findUnsupportedCitations(ok, material, sources), ok).toEqual([]);
  });
  it.each(["o art. **300**", "a Lei nº **7.777**", "os arts. 75; 300", "a Lei (nº 7.777)", "o Ac. 1234/2020", "o Decreto Legislativo nº 9.999", "a Lei nº 14.133/2099", "a Lei nº 14.133, de 5 de maio de 1999"])("formatação, abreviação e ano não escondem: %s", (c) => {
    expect(findUnsupportedCitations(`Conforme ${c}, é permitido.`, [], sources)).toHaveLength(1);
  });
  it("quantidade depois do artigo e ano certo não são citação nova", () => {
    for (const ok of ["Junte o art. 75 e 2 anexos.", "Pelo artigo 75, 3 orçamentos bastam.", "Segundo a lei - 60 dias úteis.", "A **Lei nº 14.133/2021** e a Lei nº 14.133/21.", "A lei (3 orçamentos) basta."]) expect(findUnsupportedCitations(ok, [], sources), ok).toEqual([]);
  });
  it("custo linear com muitos artigos e muitas normas", () => {
    const h = "art. 1 ".repeat(28_000) + "lei 1 ".repeat(33_000);
    const t0 = performance.now();
    findUnsupportedCitations(h, [h], [{ title: "Lei 1", text: h }]);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
  it("custo linear com texto hostil", () => {
    const hostile = [`Lei ${"SP. ".repeat(5000)}`, `Lei ${"da. ".repeat(5000)}`, "Lei ".repeat(5000), `art. ${"1, ".repeat(5000)}`, `Acórdão ${"do TCU ".repeat(3000)}`, `art. 1 ${"a ".repeat(5000)}`, "IN ".repeat(5000)];
    const t0 = performance.now();
    for (const h of hostile) { findUnsupportedCitations(h, [h], [{ title: h, text: h }]); declaresInsufficiency(h); detectHandoff(h.slice(0, 2000)); }
    expect(performance.now() - t0).toBeLessThan(3000);
  });
  it("conclusão jurídica negativa não é falta de base", () => {
    for (const ok of ["Sim. Não há norma que proíba a dispensa por valor; ela cabe até o limite do art. 75.", "Não há fundamento legal para exigir marca.", "As normas não permitem fracionar a despesa.", "Não há limite de fontes de pesquisa de preços.", "Não há necessidade de publicar todas as informações do ETP.", "Não há impedimento, desde que as informações constem do ETP."]) expect(declaresInsufficiency(ok), ok).toBe(false);
    for (const no of ["O acervo não contém essa regra.", "Não disponho de informações sobre isso.", "Os trechos consultados não esclarecem o ponto.", "Não consta nas fontes a resposta.", "Não foi localizada norma sobre isso.", "Não há, nas fontes consultadas, essa regra."]) expect(declaresInsufficiency(no), no).toBe(true);
  });
  it("o artigo é conferido junto com o diploma", () => {
    expect(findUnsupportedCitations("Veja o art. 73 da Lei nº 8.666.", [], sources)).toEqual(["art. 73, Lei nº 8.666"]);
    expect(findUnsupportedCitations("Veja o art. 75, II, da Lei nº 14.133/2021, na forma da lei de 1º de abril.", [], sources)).toEqual([]);
  });
  it("norma que só a pessoa citou não vira confirmação com selo de base oficial", async () => {
    ai.reply = "Sim, o Acórdão 9999/2020 permite a dispensa por valor.";
    const { turn } = await say("O Acórdão 9999/2020 do TCU permite dispensa de licitação por valor?");
    expect(turn.evidenceSufficiency).toBe("parcial");
    expect(turn.limitations[0]).toContain("Acórdão 9999");
  });
  it("resposta que declara falta de base não recebe selo de base oficial", async () => {
    expect(declaresInsufficiency("A dispensa por valor cabe até o limite legal. Não há parcelamento.")).toBe(false);
    ai.reply = "Não há fundamento suficiente nas evidências para responder.";
    expect((await say("Quando é cabível a dispensa de licitação por valor?")).turn.evidenceSufficiency).toBe("insuficiente");
  });
  it("processo vinculado sem relação com a pergunta não autoriza resposta sem fonte", async () => {
    setProcessReaderForTests({ getProcess: async () => ({ id: "p1", processNumber: "1/2026", object: "Cadeiras", modality: null, currentStage: "DFD", status: "ativo" }), listDocuments: async () => [], getDocument: async () => null });
    const { turn } = await say("xyzzy plugh quuxfoo?", { processId: "p1" });
    expect(ai.calls).toHaveLength(0);
    expect(turn.evidenceSufficiency).not.toBe("fundamentada");
    expect((await say("Qual é o objeto do processo?", { processId: "p1" })).turn.state).toBe("answered");
    expect(ai.calls).toHaveLength(1);
  });
});

describe("continuação do assunto", () => {
  it.each(["Para obras?", "Qual o limite para compras?", "É uma obra de R$ 80 mil"])("%s mantém a dispensa", (m) => {
    expect(buildRetrievalQuery(m, ["Quando cabe dispensa de licitação por valor?"]).query).toContain("dispensa");
  });
  it("resposta ao pedido de esclarecimento completa a pergunta original", async () => {
    const a = await say("O que diz a legislação sobre o tema?");
    expect(a.turn.kind).toBe("clarification");
    const b = await say("dispensa de licitação por valor", { conversationId: a.conversation.id });
    expect(b.turn.kind).toBe("answer");
    expect(ai.calls[0]!.user).toContain("O que diz a legislação sobre o tema?");
  });
  it("falha depois do esclarecimento não perde a pergunta original", async () => {
    const a = await say("O que diz a legislação sobre o tema?");
    ai.reply = () => { throw new Error("indisponível"); };
    expect((await say("dispensa de licitação por valor", { conversationId: a.conversation.id })).turn.state).toBe("failed");
    ai.reply = "Conforme o art. 75.";
    await say("dispensa de licitação por valor", { conversationId: a.conversation.id });
    expect(ai.calls.at(-1)!.user).toContain("O que diz a legislação sobre o tema?");
  });
  it("tamanho não é deduzido de palavra técnica", () => {
    expect(detectAnswerDepth("Qual o critério objetivo de julgamento?")).toBe("standard");
    expect(detectAnswerDepth("Contratação completa de obra")).toBe("standard");
  });
});

describe("anexo", () => {
  it("lugar apontado pela pessoa é lido: cláusula por número, por extenso e página", () => {
    const pages = Array.from({ length: 30 }, (_, i) => ({ page: i + 1, text: `${i + 1}. ASSUNTO ${i + 1}\nTexto do edital ${"palavra ".repeat(150)}` }));
    expect(selectExcerpts(pages, "Explique a cláusula 8 do edital", 9000).excerpts.map((e) => e.locator)).toContain("página 8");
    expect(selectExcerpts(pages, "O que diz a página 27?", 9000).excerpts.map((e) => e.locator)).toContain("página 27");
    const contract = pages.map((p) => ({ ...p, text: p.page === 19 ? `CLÁUSULA OITAVA — DO PRAZO ${"palavra ".repeat(150)}` : `Texto ${"palavra ".repeat(150)}` }));
    expect(selectExcerpts(contract, "Explique a cláusula 8", 9000).excerpts[0]!.locator).toBe("página 19");
  });
  it("pergunta sobre o documento anexado não vira pedido de esclarecimento", async () => {
    ai.reply = "O documento trata de cadeiras.";
    const a = await ingestAttachment(ANA, { buffer: await textPdf([["Objeto: cadeiras escolares sinteticas."]]), mimeType: "application/pdf", fileName: "a.pdf" });
    const { turn } = await say("O que este documento diz sobre o assunto?", { attachmentIds: [a.id] });
    expect(turn).toMatchObject({ kind: "answer", answer: "O documento trata de cadeiras." });
  });
  it("dado pessoal no nome do arquivo não vai à IA", async () => {
    const a = await ingestAttachment(ANA, { buffer: await textPdf([["Objeto: cadeiras sinteticas."]]), mimeType: "application/pdf", fileName: "Contrato CPF 123.456.789-09.pdf" });
    await say("Qual é o objeto do contrato anexado?", { attachmentIds: [a.id] });
    expect(ai.calls.at(-1)!.user).toContain("Objeto: cadeiras sinteticas.");
    expect(ai.calls.at(-1)!.user).not.toContain("123.456.789-09");
  });
  it("uma pessoa não ocupa a fila: segundo envio simultâneo espera, outra pessoa é atendida", async () => {
    const file = { buffer: await textPdf([["Objeto: cadeiras sinteticas."]]), mimeType: "application/pdf", fileName: "a.pdf" };
    const r = await Promise.allSettled([ingestAttachment(ANA, file), ingestAttachment(ANA, file), ingestAttachment({ ...ANA, userId: 12 }, file)]);
    expect(r.map((x) => x.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    await expect(ingestAttachment(ANA, file)).resolves.toBeTruthy();
  });
  it("anexo inválido não deixa conversa vazia no histórico", async () => {
    await expect(say("Quando cabe dispensa?", { attachmentIds: ["f".repeat(32)] })).rejects.toThrow("Anexo não encontrado");
    expect(await listConversations(ANA, { limit: 10, offset: 0 })).toEqual([]);
  });
  it("repetir com outro anexo depois de a resposta se perder na rede devolve a resposta pronta, sem novo gasto", async () => {
    const pdf = { buffer: await textPdf([["Objeto: cadeiras sinteticas."]]), mimeType: "application/pdf", fileName: "a.pdf" };
    const [a, b] = [await ingestAttachment(ANA, pdf), await ingestAttachment(ANA, pdf)];
    const q = "Quando é cabível a dispensa de licitação por valor?";
    const first = await say(q, { attachmentIds: [a.id], clientKey: "tentativa-perdida-000001" });
    const again = await say(q, { attachmentIds: [a.id, b.id], replacesKeys: ["nunca-chegou-0000000001", "tentativa-perdida-000001"] });
    expect(again.turn.id).toBe(first.turn.id);
    expect(ai.calls).toHaveLength(1);
    // Texto editado é outra pergunta; chave de outra pessoa não devolve nada.
    expect((await say("E a inexigibilidade de licitação?", { replacesKeys: ["tentativa-perdida-000001"] })).turn.id).not.toBe(first.turn.id);
    expect((await say(q, { owner: { ...ANA, userId: 12 }, replacesKeys: ["tentativa-perdida-000001"] })).turn.id).not.toBe(first.turn.id);
  });
  it("falha ao vincular o anexo libera a conversa na hora", async () => {
    const bind = conversations.bindAttachments.bind(conversations);
    conversations.bindAttachments = async () => { throw new Error("banco indisponível"); };
    const a = await say("Quando é cabível a dispensa de licitação por valor?");
    expect(a.turn.state).toBe("failed");
    conversations.bindAttachments = bind;
    expect((await say("Quando é cabível a dispensa de licitação por valor?", { conversationId: a.conversation.id })).turn.state).toBe("answered");
  });
});

describe("dado pessoal digitado", () => {
  it("não vai à IA, e a pessoa continua vendo o que escreveu", async () => {
    const q = "Quando cabe dispensa de licitação por valor? Interessado CPF 123.456.789-09";
    const a = await say(q);
    await say("E se for obra?", { conversationId: a.conversation.id });
    for (const c of ai.calls) expect(c.user).not.toContain("123.456.789-09");
    expect((await openConversation(ANA, a.conversation.id)).turns[0]!.question).toBe(q);
  });
});

describe("achados da auditoria do conjunto", () => {
  it.each([
    "Pode fazer um contrato verbal?", "Pode fazer um contrato por prazo indeterminado?", "Pode fazer um aditivo de prazo e valor juntos?", "Pode fazer uma dispensa para duas secretarias?",
  ])("pergunta se é permitido, e é respondida aqui: %s", (q) => expect(detectHandoff(q)).toBeNull());
  it.each(["Pode elaborar um ETP para 3 veículos?", "Pode fazer o aditivo?", "Pode redigir um parecer jurídico?", "Pode fazer a dispensa?"])("pede o trabalho, e é encaminhado: %s", (q) => expect(detectHandoff(q)).not.toBeNull());

  const material = ["art. 72. Texto. art. 75. Texto."];
  it.each([
    "Os art. 75 e 300 tratam do tema.", "O artigo 75, 72 e 300 tratam do tema.", "Veja o art. 75 ou 300.", "Veja o art. 75/300 da norma.", "Conforme arts. 72, 75 e 300 vigentes.",
  ])("acusa o artigo que não veio das fontes: %s", (a) => expect(findUnsupportedCitations(a, material)).toEqual(["art. 300"]));
  it.each(["Pelos arts. 72 e 75, 3 orçamentos bastam.", "Pelo art. 75, 60 (sessenta) dias.", "Pelo art. 75 e 2 anexos.", "Veja o art. 75/2021."])("quantidade não é artigo: %s", (a) => expect(findUnsupportedCitations(a, material)).toEqual([]));

  it("conclusão negativa não é falta de fonte; falta de fonte continua reconhecida", () => {
    for (const a of ["Não há base normativa para exigir marca específica.", "Não foi encontrada irregularidade no trecho.", "Não foram identificados impedimentos à prorrogação."]) expect(declaresInsufficiency(a), a).toBe(false);
    for (const a of ["Não há base normativa para responder.", "Não há base suficiente nas fontes.", "Não foi encontrada norma sobre o tema.", "Não há informações para definir o prazo."]) expect(declaresInsufficiency(a), a).toBe(true);
  });
});

/** ZIP mínimo com uma entrada comprimida. */
function zipOf(name: string, content: Buffer): Buffer {
  const data = deflateRawSync(content);
  const file = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(content.length, 22); local.writeUInt16LE(file.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(content.length, 24); central.writeUInt16LE(file.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + file.length, 12); end.writeUInt32LE(30 + file.length + data.length, 16);
  return Buffer.concat([local, file, data, central, file, end]);
}
describe("DOCX que esgotaria a memória", () => {
  it("recusa pelo custo real, não pelo tamanho do arquivo", async () => {
    const heavy = zipOf("word/document.xml", Buffer.from("<w:p><w:r><w:t>a</w:t></w:r></w:p>".repeat(60_000)));
    expect(heavy.length).toBeLessThan(60_000);
    expect(docxTooHeavy(heavy)).toBe(true);
    expect(docxTooHeavy(zipOf("word/document.bin", Buffer.from("<w:p/>".repeat(300_000))))).toBe(true); // outra extensão não esconde o conteúdo
    const extra = zipOf("a.xml", Buffer.from("<a/>")); extra.writeUInt16LE(0, extra.length - 12); // declara menos entradas do que tem
    expect(docxTooHeavy(extra)).toBe(true);
    expect(docxTooHeavy(zipOf("word/media/a.bin", Buffer.alloc(41 * 1024 * 1024)))).toBe(true);
    const zip64 = zipOf("word/document.xml", Buffer.from("<a/>")); zip64.writeUInt32LE(0xffffffff, zip64.length - 6);
    expect(docxTooHeavy(zip64)).toBe(true);
    const xml = Buffer.from("<w:p/>".repeat(300_000));
    for (const magic of [[0xff, 0xd8, 0xff, 0xe0], [0x89, 0x50, 0x4e, 0x47]]) expect(docxTooHeavy(zipOf("word/document.xml", Buffer.concat([Buffer.from(magic), xml])))).toBe(true); // imagem falsa
    for (const [offset, size] of [[4, 2], [6, 2], [8, 2], [12, 4]] as const) { // cada campo que manda o leitor procurar o diretório ZIP64
      const z = zipOf("word/document.xml", Buffer.from("<a/>"));
      z.fill(0xff, z.length - 22 + offset, z.length - 22 + offset + size);
      expect(docxTooHeavy(z), `campo +${offset}`).toBe(true);
    }
    expect(docxTooHeavy(zipOf("word/document.xml", Buffer.from(`<w:p ${'a="" '.repeat(600_000)}/>`)))).toBe(true); // uma marcação, muitos atributos
    expect(docxTooHeavy(zipOf("word/document.xml", Buffer.from(`<w:t>${"texto ".repeat(2_200_000)}</w:t>`)))).toBe(true); // texto muito comprimido
    expect(docxTooHeavy(zipOf("word/media/foto.jpg", randomBytes(30 * 1024 * 1024)))).toBe(false); // foto grande real
    expect(docxTooHeavy(Buffer.from("não é zip"))).toBe(true);
    expect(docxTooHeavy(await docxOf(Array.from({ length: 3000 }, (_, i) => `Parágrafo ${i} do edital sintético`)))).toBe(false);
  });
});
