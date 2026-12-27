/** Central de Julgamento — entradas da quarta conferência independente. Sinal contrário no texto nunca sai "conforme". */
import { describe, expect, it } from "vitest";
import { extractMatrix } from "../../domain/bidJudgment/requirementMatrix";
import { analyzeRequirement, type AnalysisInput } from "../../domain/bidJudgment/qualification";
import { itemKey, readItemTable } from "../../domain/bidJudgment/proposal";
import type { PageText, Requirement, RequirementKind } from "../../domain/bidJudgment/types";
import { ALFA, balanceSheet, bidder, fmt, incomeStatement, NOTICE, page, settings } from "../helpers/exp-v21-a-fixtures";

const MATRIX = extractMatrix([page(NOTICE, 7, { documentId: "edital", fileName: "edital.pdf" })], []);
const base = (kind: RequirementKind, x: Partial<Requirement> = {}): Requirement => ({ ...(MATRIX.requirements.find((r) => r.kind === kind) ?? { ...MATRIX.requirements[0], kind, params: {} }), applicability: "aplicavel", ambiguities: [], ...x });
const run = (kind: RequirementKind, pages: PageText[], r: Partial<Requirement> = {}, x: Partial<AnalysisInput> = {}) =>
  analyzeRequirement({ requirement: base(kind, r), bidder: bidder(), settings: settings(), pages, documentCount: 1, unreadDocuments: 0, ...x }).result;
const WHO = `Nome: ALFA SINTETICA LTDA\nCNPJ: ${fmt(ALFA)}`, VALID = "Emitida em 02/03/2027.\nVálida até 20/08/2027.";
const city = (title: string, body = "", head = "") => page(`PREFEITURA MUNICIPAL DE CIDADE SINTÉTICA\n${head}${title}\n${WHO}\n${body}\n${VALID}`);
const court = (body: string, name = WHO) => page(`TRIBUNAL DE JUSTIÇA\nCERTIDÃO NEGATIVA DE FALÊNCIA E RECUPERAÇÃO JUDICIAL\n${name}\n${body}\n${VALID}`);
const council = (body: string) => page(`CONSELHO REGIONAL DE ENGENHARIA E AGRONOMIA - CREA\nCERTIDÃO DE REGISTRO DE PESSOA JURÍDICA\n${WHO}\n${body}\n${VALID}`);
const V = { ac: "500.000,00", rlp: "100.000,00", at: "1.000.000,00", pc: "200.000,00", pnc: "100.000,00", pl: "700.000,00" };
const NEG = "CERTIDÃO NEGATIVA DE DÉBITOS";
const clause = (t: string) => extractMatrix([page(`16. DA HABILITAÇÃO\n16.1. ${t}`, 1, { documentId: "edital" })], []).requirements.find((r) => r.kind === "falencia")!;
const FAL = "Certidão negativa de falência ou recuperação judicial, ";

describe("prazo da certidão no edital", () => {
  it("negação que não fala de prazo não transforma limite de emissão em prazo supletivo", () => { for (const t of ["expedida nos últimos 60 dias, da qual não conste distribuição de ação.", "emitida nos últimos 60 dias, sem indicação de ação em curso."]) expect(clause(FAL + t).params).toEqual({ maxAgeDays: 60 }); });
  it.each(["expedida pelo distribuidor da sede, com vigência de 90 dias.", "expedida pelo distribuidor, com prazo de 90 dias.", "expedida nos últimos 60 dias, ou no prazo nela assinalado."])("forma duvidosa pede confirmação: %s", (t) => expect(clause(FAL + t).ambiguities.length).toBeGreaterThan(0));
  it("com dúvida aberta na cláusula, o prazo não vira divergência", () => expect(run("falencia", [court("Nada consta.")], { params: { maxAgeDays: 1 }, ambiguities: ["Confira o sentido de 1 dia."] })).not.toBe("divergencia"));
});
describe("certidão de outro assunto", () => {
  it("controle: a certidão comum continua conforme", () => { expect(run("cnd_municipal", [city(NEG, "Nada consta.")])).toBe("conforme"); expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS TRIBUTÁRIOS E DE DÍVIDA ATIVA MUNICIPAL", "Nada consta.")])).toBe("conforme"); });
  it.each(["CERTIDÃO NEGATIVA DE DÉBITOS AMBIENTAIS", "CERTIDÃO CADASTRAL", "CERTIDÃO NEGATIVA DE PENALIDADES", "CERTIDÃO NEGATIVA DE DÉBITOS DE ÁGUA E ESGOTO", "CERTIDÃO NEGATIVA DE MULTAS DE TRÂNSITO", "CERTIDÃO DE BAIXA DE OBRA", "CERTIDÃO NEGATIVA DE ITBI", "CERTIDÃO NEGATIVA DE DÍVIDA ATIVA"])("%s não prova a regularidade municipal", (t) => expect(run("cnd_municipal", [city(t, "Nada consta.")])).not.toBe("conforme"));
  it("certidão do imóvel, do saneamento ou de regularidade técnica também não", () => {
    expect(run("cnd_municipal", [city(NEG, "Inscrição imobiliária: 01.02.003.\nNada consta.")])).toBe("inconclusivo");
    expect(run("cnd_municipal", [city(NEG, "Nada consta.", "SERVIÇO AUTÔNOMO DE ÁGUA E ESGOTO\n")])).not.toBe("conforme");
    expect(run("crf_fgts", [page(`CONSELHO REGIONAL DE FARMÁCIA\nCERTIDÃO DE REGULARIDADE TÉCNICA - CRF\n${WHO}\n${VALID}`)])).not.toBe("conforme");
  });
  it.each(["Situação: EM DÉBITO.", "Débitos: SIM.", "A empresa apresenta pendências."])("título negativo com corpo contrário: %s", (b) => expect(run("cnd_municipal", [city(NEG, b)])).not.toBe("conforme"));
});
describe("falência e conselho", () => {
  const CREA = { title: "Registro da empresa no CREA", excerpt: "Registro da empresa no CREA" };
  it("controle: certidões comuns continuam conforme", () => { expect(run("falencia", [court("Certifico que NADA CONSTA quanto a falência ou recuperação judicial.")])).toBe("conforme"); expect(run("registro_profissional", [council("Registro ativo. Quite com as anuidades.")], CREA)).toBe("conforme"); });
  it.each(["Falência: nada consta. Recuperação judicial: 1 (um) processo.", "Nada consta de falência.\nRecuperação judicial: SIM", "Nada consta de falência, mas há registro de recuperação judicial."])("menção sem negação própria: %s", (b) => expect(run("falencia", [court(b)])).not.toBe("conforme"));
  it("nome empresarial em recuperação judicial", () => expect(run("falencia", [court("Nada consta.", `Nome: ALFA SINTETICA LTDA - EM RECUPERAÇÃO JUDICIAL\nCNPJ: ${fmt(ALFA)}`)])).not.toBe("conforme"));
  it.each(["Registro ativo.", "Registro ativo. A empresa está em débito com a anuidade de 2026.", "Registro ativo. Anuidade 2026: EM ABERTO.", "Registro ativo. Não quite.", "Registro ativo. Quite. Débito: anuidade 2026.", "Quite com as anuidades."])("registro sem as duas provas: %s", (b) => expect(run("registro_profissional", [council(b)], CREA)).not.toBe("conforme"));
});
describe("balanço", () => {
  const all = (f: (s: string) => string) => [2026, 2025].flatMap((y) => [balanceSheet(y, V), incomeStatement(y)]).map((t, i) => page(f(t), i + 1));
  const noSeal = (s: string) => s.split("\n").filter((l) => !/junta|recibo|sped|autentica|escritura/i.test(l)).join("\n");
  it("controle", () => expect(run("balanco", all((s) => s))).toBe("conforme"));
  it.each(["NIRE 41200000000 - Registro na Junta Comercial em 10/05/2010", "Sem registro na Junta Comercial", "Protocolo de entrega na Junta Comercial em 10/03/2027"])("não prova o registro: %s", (l) => expect(run("balanco", all((s) => `${noSeal(s)}\n${l}`))).not.toBe("conforme"));
  it.each(["Balanço projetado", "Valores provisórios", "Demonstração não auditada, sujeita a ajustes", "Balanço consolidado do grupo econômico"])("não é a demonstração final da empresa: %s", (l) => expect(run("balanco", all((s) => s.replace("\n", `\n${l}\n`)))).not.toBe("conforme"));
});
describe("planilha", () => {
  const head = ["Item", "Descrição", "Unidade", "Quantidade", "Valor unitário", "Valor total"];
  it("código com vírgula ou zero à esquerda é o mesmo item", () => { const k = (number: string) => itemKey({ lot: "", number }); expect(k("1,1")).toBe(k("1.1")); expect(k("01.01")).toBe(k("1.1")); expect(k("1.10")).not.toBe(k("1.1")); });
  it("cada subtotal de etapa é comparado só com as linhas dele", () => {
    const rows = [head, ["1.1", "Piso", "m2", "10", "100,00", "1.000,00"], ["", "Subtotal", "", "", "", "1.000,00"], ["2.1", "Pintura", "m2", "10", "50,00", "500,00"], ["", "Subtotal", "", "", "", "900,00"]];
    const t = readItemTable(rows)!; expect(t.lotTotals).toEqual([]); expect(t.notes.filter((n) => /subtotal/i.test(n))).toHaveLength(1);
  });
});
describe("quinta conferência", () => {
  it.each(["Certifico que nada consta em nome da empresa, salvo os autos nº 1234/2026 de recuperação judicial da 1ª Vara Cível.", "Nada consta, a não ser recuperação judicial concedida.", "Nada consta, à exceção da recuperação judicial em trâmite.", "Não constam pedidos de falência e que há recuperação judicial em trâmite."])("exceção na mesma frase: %s", (b) => expect(run("falencia", [court(b)])).not.toBe("conforme"));
  it("a negação depois do rótulo e os espaços duplos não geram dúvida", () => {
    expect(run("falencia", [court("Natureza: falência e recuperação judicial\nResultado: NADA CONSTA")])).toBe("conforme");
    expect(run("falencia", [court("Certifico que NADA  CONSTA  quanto a  falência  ou  recuperação  judicial.")])).toBe("conforme");
    for (const b of ["Pendências: NENHUMA", "Débitos em aberto: 0"]) expect(run("cnd_municipal", [city(NEG, b)]), b).toBe("conforme");
    expect(run("cnd_municipal", [page(`PREFEITURA MUNICIPAL DE CIDADE SINTÉTICA\nAv. Água Verde, 10\n${NEG}\nDADOS CADASTRAIS\n${WHO}\nNada consta.\n${VALID}`)])).toBe("conforme");
  });
  it("certidão vencida ao lado de outra do licitante, sem tipo reconhecido, é dúvida; ao lado de uma ambiental, continua divergência", () => {
    const old = { ...page(`PREFEITURA MUNICIPAL DE CIDADE SINTÉTICA\n${NEG}\n${WHO}\nNada consta.\nEmitida em 02/01/2026.\nVálida até 02/04/2026.`), documentId: "velha" };
    expect(run("cnd_municipal", [old, page(`CERTIDÃO DE REGULARIDADE GERAL\n${WHO}\n${VALID}`)])).toBe("inconclusivo");
    expect(run("cnd_municipal", [old, city("CERTIDÃO NEGATIVA DE DÉBITOS AMBIENTAIS")])).toBe("divergencia");
  });
  const books = (l: string) => [2026, 2025].flatMap((y) => [`${balanceSheet(y, V)}`, incomeStatement(y)]).map((t, i) => page(`${t.split("\n").filter((x) => !/junta|recibo|sped|autentica|escritura/i.test(x)).join("\n")}\n${l}`, i + 1));
  it.each(["Empresa optante pelo Simples Nacional, dispensada da entrega da Escrituração Contábil Digital (ECD)", "Última alteração contratual registrada na Junta Comercial do Paraná em 15/01/2027"])("citação não prova o registro do balanço: %s", (l) => expect(run("balanco", books(l))).not.toBe("conforme"));
  it("carimbo da Junta em duas linhas e conta de perdas estimadas", () => expect(run("balanco", books("Perdas Estimadas em Créditos de Liquidação Duvidosa 1.000,00\nJunta Comercial do Paraná\nRegistro em 15/01/2027"))).toBe("conforme"));
  it("BDI depois do subtotal, etapa sem total geral e desconto", () => {
    const head = ["Item", "Descrição", "Unidade", "Quantidade", "Valor unitário", "Valor total"], a = ["1", "Piso", "m2", "10", "100,00", "1.000,00"];
    const bdi = readItemTable([head, a, ["", "SUBTOTAL", "", "", "", "1.000,00"], ["", "BDI (20%)", "", "", "", "200,00"], ["", "TOTAL GERAL", "", "", "", "1.200,00"]]);
    expect(bdi.lotTotals).toEqual([]); expect(bdi.declaredTotalCents).toBe(120000); expect(bdi.items.reduce((t, i) => t + i.totalCents!, 0)).toBe(120000);
    expect(readItemTable([head, a, ["", "TOTAL DA ETAPA 1", "", "", "", "1.000,00"], ["2", "Meio-fio", "m", "1", "50,00", "50,00"]]).declaredTotalCents).toBeNull();
    expect(readItemTable([head, a, ["", "Desconto", "", "", "", "100,00"], ["", "TOTAL GERAL", "", "", "", "900,00"]]).declaredTotalCents).toBeNull();
    const k = (number: string) => itemKey({ lot: "", number }); for (const x of ["1.1.", "Item 1.1", "1.1)"]) expect(k(x)).toBe(k("1.1"));
  });
  it("cláusula com outro verbo de ausência de prazo é supletiva", () => expect(clause(`${FAL}emitida nos últimos 90 dias, caso o documento não consigne prazo de validade.`).params).toEqual({ defaultValidityDays: 90 }));
  it("conselho: quitação negada e advertência padrão", () => {
    const CREA = { title: "Registro da empresa no CREA", excerpt: "Registro da empresa no CREA" };
    expect(run("registro_profissional", [council("Registro ativo. Quitação: NÃO")], CREA)).not.toBe("conforme");
    expect(run("registro_profissional", [council("Registro ativo. Quite com as anuidades. O registro será cancelado se não houver pagamento por dois anos.")], CREA)).not.toBe("divergencia");
  });
  it.each(["Débitos: SIM\nNada consta em dívida ativa.", "Situação: DEVEDOR", "Situação: COM DÉBITOS", "Total devido: R$ 1.250,00", "Não constam débitos inscritos, constando débitos em aberto de ISS."])("corpo contrário em outras palavras: %s", (b) => expect(run("cnd_municipal", [city(NEG, b)])).not.toBe("conforme"));
  it("ressalva de recuperação judicial e balanço ainda não transmitido", () => {
    expect(run("falencia", [court("Nada consta, ressalvada a recuperação judicial em trâmite na 2ª Vara.")])).not.toBe("conforme");
    for (const l of ["Balanço a ser transmitido via SPED", "SPED ainda em elaboração", "Prazo de entrega da Escrituração Contábil Digital: 31/05/2027"]) expect(run("balanco", books(l)), l).not.toBe("conforme");
  });
});
