/** Central de Julgamento — entradas da terceira conferência independente. Sem prova clara, o resultado é "inconclusivo". */
import { describe, expect, it } from "vitest";
import { extractMatrix } from "../../domain/bidJudgment/requirementMatrix";
import { analyzeRequirement, contextOf, type AnalysisInput } from "../../domain/bidJudgment/qualification";
import { readItemTable } from "../../domain/bidJudgment/proposal";
import type { PageText, Requirement, RequirementKind } from "../../domain/bidJudgment/types";
import { ALFA, balanceSheet, bidder, fmt, incomeStatement, NOTICE, page, settings } from "../helpers/exp-v21-a-fixtures";

const MATRIX = extractMatrix([page(NOTICE, 7, { documentId: "edital", fileName: "edital.pdf" })], []);
const base = (kind: RequirementKind, x: Partial<Requirement> = {}): Requirement => ({ ...(MATRIX.requirements.find((r) => r.kind === kind) ?? { ...MATRIX.requirements[0], kind, params: {} }), applicability: "aplicavel", ambiguities: [], ...x });
const run = (kind: RequirementKind, pages: PageText[], r: Partial<Requirement> = {}, x: Partial<AnalysisInput> = {}) =>
  analyzeRequirement({ requirement: base(kind, r), bidder: bidder(), settings: settings(), pages, documentCount: 1, unreadDocuments: 0, ...x }).result;
const WHO = `Nome: ALFA SINTETICA LTDA\nCNPJ: ${fmt(ALFA)}`, VALID = "Emitida em 02/03/2027.\nVálida até 20/08/2027.";
const city = (title: string, body = VALID, n = 1) => page(`PREFEITURA MUNICIPAL DE CIDADE SINTÉTICA\n${title}\n${WHO}${/NEGATIVA/.test(title) ? "\nCertificamos que não constam débitos em nome do contribuinte." : ""}\n${body}`, n);
const NEG = "CERTIDÃO NEGATIVA DE DÉBITOS";
const clause = (t: string) => extractMatrix([page(`16. DA HABILITAÇÃO\n16.1. ${t}`, 1, { documentId: "edital" })], []).requirements;

describe("título (N-01, N-12)", () => {
  it.each(["CERTIDÃO Nº 55/2027\nPOSITIVA DE DÉBITOS MUNICIPAIS", "CERTIDÃO POSITIVA DE DÉBITOS EMITIDA EM 05/03/2027", "CERTIDÃO POSITIVA DE DÉBITOS VÁLIDA ATÉ 20/08/2027", "POSITIVA DE DÉBITOS MUNICIPAIS"])("positiva em outro arquivo nunca deixa conforme: %s", (t) => {
    expect(run("cnd_municipal", [city(NEG), { ...city(t, "Emitida em 05/03/2027.\nVálida até 20/08/2027."), documentId: "doc2" }])).not.toBe("conforme");
  });
  it("negativa com título em duas linhas ou com a data na linha é reconhecida", () => { for (const t of ["CERTIDÃO Nº 55/2027\nNEGATIVA DE DÉBITOS MUNICIPAIS", "CERTIDÃO NEGATIVA DE DÉBITOS EMITIDA EM 02/03/2027"]) expect(run("cnd_municipal", [city(t)])).toBe("conforme"); });
  it("modelo estadual sem a palavra certidão no título não é dado como ausente", () => {
    expect(run("cnd_estadual", [page(`Secretaria da Fazenda e Planejamento do Estado Sintético\nDébitos Tributários Não Inscritos na Dívida Ativa do Estado Sintético\n${WHO}\nÉ certificado que não constam débitos.\n${VALID}`)])).toBe("inconclusivo");
  });
});
describe("prazo (N-03, R-2, R-3)", () => {
  it.each(["Certidão negativa de falência com data de emissão não superior a 60 dias.", "Certidão negativa de falência expedida no prazo máximo de 60 dias da sessão.", "Certidão negativa de falência expedida nos 60 dias que antecedem a sessão.", "Certidão negativa de falência datada dos últimos 60 (sessenta) dias.", "Certidão negativa de falência emitida em, no máximo, 60 dias."])("limite de emissão: %s", (t) => { expect(clause(t)[0].params).toEqual({ maxAgeDays: 60 }); });
  it.each(["não constando prazo de validade, será aceita a emitida nos últimos 90 dias.", "não havendo prazo de validade, a emitida até 90 dias antes.", "as que não apresentarem prazo de validade serão aceitas se emitidas em até 90 dias.", "na falta desta, a emitida nos últimos 90 dias."])("prazo supletivo: %s", (t) => { expect(clause(`Certidão negativa de falência com validade própria; ${t}`)[0].params).toEqual({ defaultValidityDays: 90 }); });
  it.each(["Certidão negativa de falência com validade de 90 dias.", "Certidão negativa de falência emitida há noventa dias.", "Certidão negativa de falência expedida nos últimos 90 dias ou dentro do prazo de validade.", "Certidão negativa de falência emitida nos últimos 3 meses."])("sentido incerto vai para uma pessoa: %s", (t) => { expect(clause(t)[0].ambiguities.length).toBeGreaterThan(0); });
  it("data de norma não é emissão", () => {
    const norm = "Certidão emitida nos termos da Instrução Normativa nº 3, de 10/02/2015.";
    expect(run("cnd_municipal", [city(NEG, `${norm}\nCidade Sintética, 15 de março de 2027\nVálida até 20/08/2027.`)])).toBe("inconclusivo");
    expect(run("cnd_municipal", [city(NEG, `${norm}\nCidade Sintética, 1 de março de 2027\nValidade: 90 dias.`)])).toBe("conforme");
    expect(run("cnd_municipal", [city(NEG, "CIDADE SINTÉTICA, 01 DE MARÇO DE 2027\nVÁLIDA ATÉ 20/08/2027.")])).toBe("conforme");
  });
  it("o que tem prazo e só a pessoa confere também depende do marco", () => { for (const k of ["outro", "representacao", "registro_profissional"] as const) expect(contextOf(k, settings(), bidder())).toContain("2027-03-10"); expect(contextOf("ato_constitutivo", settings(), bidder())).toBe(""); });
});
describe("falência e conselho (N-09, N-11)", () => {
  it.each(["Verificou CONSTAR em nome da empresa a seguinte distribuição: Recuperação Judicial. Quanto a falências, nada consta.", "Tramita recuperação judicial na 1ª Vara. Nada consta quanto a falência.", "CONSTA recuperação judicial deferida em 2026. Nada mais consta.", "Falência: nada consta. Recuperação judicial: CONSTA.", "Nada consta de falência. Foi distribuída recuperação judicial."])("nunca conforme: %s", (b) => {
    for (const t of ["CERTIDÃO DE FALÊNCIA E RECUPERAÇÃO JUDICIAL", "CERTIDÃO NEGATIVA DE FALÊNCIA"]) expect(run("falencia", [page(`PODER JUDICIÁRIO\n${t}\n${WHO}\n${b}\n${VALID}`)])).not.toBe("conforme");
  });
  it("modelo em que o conselho só aparece no corpo é reconhecido; IPTU no corpo limita a certidão", () => {
    expect(run("registro_profissional", [page(`Certidão de Registro de Pessoa Jurídica e Negativa de Débitos\nO Conselho Regional de Engenharia e Agronomia - CREA certifica que a empresa encontra-se regularmente registrada e não se encontra em débito.\nCertidão nº: 1/2027 Validade: 31/08/2027\n${WHO}\nCarteira: XX-1/D Data de Expedição: 10/05/2005\nEmitida em 05/01/2027 10:00:00`)], { excerpt: "Registro da empresa no CREA." })).toBe("conforme");
    expect(run("cnd_municipal", [city(NEG, `${VALID}\nTributo: IPTU do imóvel 01`)])).toBe("inconclusivo");
  });
  it("exigência que ainda não se sabe se vale nunca acusa divergência", () => { expect(run("cnd_municipal", [city("CERTIDÃO POSITIVA DE DÉBITOS")], { applicability: "a_definir" })).toBe("inconclusivo"); });
  it("negativa comum continua conforme", () => { expect(run("falencia", [page(`PODER JUDICIÁRIO\nCERTIDÃO NEGATIVA DE FALÊNCIA E RECUPERAÇÃO JUDICIAL\n${WHO}\nCertifico que NADA CONSTA em nome da empresa.\n${VALID}`)])).toBe("conforme"); });
  it("registro de profissional que cita a empresa não prova o da empresa", () => {
    expect(run("registro_profissional", [page(`CONSELHO REGIONAL DE ENGENHARIA E AGRONOMIA - CREA\nCERTIDÃO DE REGISTRO DE PROFISSIONAL\nCarteira: XX-1/D\nTítulo: ENGENHEIRO CIVIL\nEmpresa: ALFA SINTETICA LTDA\nCNPJ: ${fmt(ALFA)}\nRegistro ativo, quite.\n${VALID}`)], { excerpt: "Registro no CREA." })).toBe("inconclusivo");
  });
});
describe("balanço (N-07, N-08, R-1)", () => {
  const V = { ac: "400.000,00", rlp: "100.000,00", at: "1.000.000,00", pc: "200.000,00", pnc: "50.000,00", pl: "750.000,00" };
  const pack = (edit: (s: string) => string = (s) => s, dre: (s: string) => string = (s) => s) => [2026, 2025].flatMap((y, k) => [page(edit(balanceSheet(y, V)), k * 2 + 1), page(dre(incomeStatement(y)), k * 2 + 2)]);
  const noRecord = (s: string) => s.replace(/\nRecibo de entrega.*/, "");
  it("linha só com ATIVO é o ativo total", () => { for (const l of ["ATIVO", "1 ATIVO", "ATIVO R$"]) { const e = (s: string) => s.replace("Total do Ativo", l); expect(run("balanco", pack(e))).toBe("conforme"); expect(run("indices", pack(e))).toBe("conforme"); } });
  it("ativo e passivo em páginas seguidas são lidos juntos", () => {
    const [b1, d1, b2, d2] = pack(), split = (p: PageText, n: number) => { const [a, z] = p.text.split(/\n(?=Passivo Circulante)/); return [{ ...p, page: n, text: `${a}\nRecibo de entrega de escrituração contábil digital` }, { ...p, page: n + 1, text: z }]; };
    expect(run("balanco", [...split(b1, 1), { ...d1, page: 3 }, ...split(b2, 4), { ...d2, page: 6 }])).toBe("conforme");
  });
  it("selo da junta em outro documento do mesmo arquivo, ou registro negado, não provam o registro", () => {
    for (const t of ["CONTRATO SOCIAL\nCláusula primeira", "TERCEIRA ALTERAÇÃO CONTRATUAL"]) expect(run("balanco", [...pack(noRecord), page(t, 5), page("Registrado na Junta Comercial sob o nº 1", 6)])).toBe("inconclusivo");
    expect(run("balanco", pack((s) => `${noRecord(s)}\nBalanço ainda não registrado na Junta Comercial`))).toBe("inconclusivo");
  });
  it.each(["Período: janeiro a junho de 2026", "Primeiro semestre do exercício de 2026", "Período de 01/2026 a 06/2026", "Exercício de 2026\nPosição em 30/06/2026", "Exercício de 2026"])("sem encerramento em 31/12 fica para conferência: %s", (t) => { expect(run("balanco", pack((s) => s.replace("Exercício encerrado em 31/12/2026", t)))).toBe("inconclusivo"); });
});
describe("patrimônio condicionado e planilha (N-04, N-13)", () => {
  it.each(["Para licitantes com índice de liquidez geral inferior a 1 será exigido patrimônio líquido mínimo de 10% do valor estimado.", "A licitante cujos índices forem iguais ou inferiores a 1 comprovará patrimônio líquido mínimo de 10% do valor estimado."])("a definir: %s", (t) => { expect(clause(t).find((r) => r.kind === "patrimonio_liquido")!.applicability).toBe("a_definir"); });
  const HEAD = ["Item", "Descrição", "Unid", "Qtd", "Valor unitário", "Valor total"];
  it.each([[1, 1.1, 1.2], ["I", "1", "2"], ["Etapa 1", "1", "2"]])("etapa %s da planilha não é somada com as filhas", (g, a, b) => {
    const t = readItemTable([HEAD, [g, "Serviços", "", "", "", 1000], [a, "Placa", "un", 1, 400, 400], [b, "Limpeza", "un", 1, 600, 600]]); expect(t.items).toHaveLength(2); expect(t.lines[0].isGroup).toBe(true);
  });
});
