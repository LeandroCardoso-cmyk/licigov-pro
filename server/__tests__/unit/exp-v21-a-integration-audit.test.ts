/** Regressões da auditoria independente da Central já integrada (C1). */
import { describe, expect, it } from "vitest";
import { analyzeRequirement, type AnalysisInput } from "../../domain/bidJudgment/qualification";
import { readAmount } from "../../domain/bidJudgment/statements";
import { extractMatrix } from "../../domain/bidJudgment/requirementMatrix";
import { maskForModel } from "../../domain/bidJudgment/assistedAnalysis";
import type { PageText, Requirement, RequirementKind } from "../../domain/bidJudgment/types";
import { paginateText } from "../../services/bidJudgment/documentReading";
import { NOTICE, ALFA, ALFA_FILIAL, bidder, cndFederal, crf, fmt, page, settings } from "../helpers/exp-v21-a-fixtures";

const MATRIX = extractMatrix([page(NOTICE, 7, { documentId: "edital", fileName: "edital.pdf" })], []);
const base = (kind: RequirementKind, x: Partial<Requirement> = {}): Requirement => ({ ...(MATRIX.requirements.find((r) => r.kind === kind) ?? { ...MATRIX.requirements[0], kind, params: {} }), applicability: "aplicavel", ambiguities: [], ...x });
const run = (kind: RequirementKind, pages: PageText[], r: Partial<Requirement> = {}, x: Partial<AnalysisInput> = {}) =>
  analyzeRequirement({ requirement: base(kind, r), bidder: bidder(), settings: settings(), pages, documentCount: 1, unreadDocuments: 0, ...x });
const WHO = `Nome: ALFA SINTETICA LTDA\nCNPJ: ${fmt(ALFA)}`, VALID = "Emitida em 02/03/2027.\nVálida até 20/08/2027.", OK = "Certificamos que não constam débitos em nome do contribuinte.";
const city = (body: string, top = "PREFEITURA MUNICIPAL DE CIDADE SINTÉTICA") => page(`${top}\nCERTIDÃO NEGATIVA DE DÉBITOS MUNICIPAIS\n${body}`);

describe("falso conforme", () => {
  it("a certidão completa continua conforme", () => { expect(run("cnd_municipal", [city(`${WHO}\n${OK}\n${VALID}`)]).result).toBe("conforme"); expect(run("cnd_federal", [page(cndFederal())]).result).toBe("conforme"); expect(run("crf_fgts", [page(crf())]).result).toBe("conforme"); });
  it("página seguinte sem leitura pode ser a continuação", () => {
    const r = run("cnd_municipal", [city(`${WHO}\n${OK}\n${VALID}`), page("", 2, { state: "ilegivel" })]);
    expect(r.result).toBe("inconclusivo"); expect(r.rationale).toContain("página 2");
  });
  it.each(["Existem créditos tributários vencidos em cobrança administrativa.", "ISSQN 2025: R$ 5.000,00 vencido e não quitado.", "Auto de infração 12/2026 não recolhido."])("corpo que contradiz o título: %s", (b) => expect(run("cnd_municipal", [city(`${WHO}\n${OK}\n${b}\n${VALID}`)]).result).not.toBe("conforme"));
  it("título sem a afirmação do órgão não basta", () => { expect(run("cnd_municipal", [city(`${WHO}\n${VALID}`)]).result).toBe("inconclusivo"); });
  it("débitos vencidos ou vincendos negados não geram dúvida", () => { expect(run("cnd_municipal", [city(`${WHO}\nNão constam débitos vencidos ou vincendos.\n${VALID}`)]).result).toBe("conforme"); });
  it("CNDT de empresa incluída no banco de devedores", () => {
    const t = (b: string) => page(`JUSTIÇA DO TRABALHO\nCERTIDÃO NEGATIVA DE DÉBITOS TRABALHISTAS\n${WHO}\n${b}\n${VALID}`);
    expect(run("cndt", [t("Certifica-se que a empresa NÃO CONSTA do Banco Nacional de Devedores Trabalhistas.")]).result).toBe("conforme");
    expect(run("cndt", [t("Certifica-se que a empresa está incluída no Banco Nacional de Devedores Trabalhistas.")]).result).not.toBe("conforme");
  });
  it("CRF bloqueado", () => { expect(run("crf_fgts", [page(`${crf()}\nSituação: bloqueada`)]).result).not.toBe("conforme"); });
  it("empresa em recuperação com administração judicial", () => { expect(run("falencia", [page(`PODER JUDICIÁRIO\nCERTIDÃO NEGATIVA DE FALÊNCIA E RECUPERAÇÃO JUDICIAL\n${WHO}\nNada consta.\nEmpresa sob administração judicial, plano aprovado.\n${VALID}`)]).result).not.toBe("conforme"); });
  it("cartão do CNPJ com situação especial", () => {
    const card = (s: string) => page(`CADASTRO NACIONAL DA PESSOA JURÍDICA\nCOMPROVANTE DE INSCRIÇÃO E DE SITUAÇÃO CADASTRAL\nNÚMERO DE INSCRIÇÃO: ${fmt(ALFA)}\nCNPJ: ${fmt(ALFA)}\nSITUAÇÃO CADASTRAL: ATIVA\nSITUAÇÃO ESPECIAL: ${s}`);
    expect(run("cnpj", [card("********")]).result).toBe("conforme");
    for (const s of ["FALIDO", "EM RECUPERAÇÃO JUDICIAL", "EM LIQUIDAÇÃO"]) expect(run("cnpj", [card(s)]).result, s).not.toBe("conforme");
  });
  it("CNPJ do titular lido errado, com o licitante só como representante", () => {
    expect(run("cnd_municipal", [city(`Nome: BETA SINTETICA LTDA\nCNPJ: 99.000.0O2/0001-10\nRepresentante: ALFA SINTETICA LTDA, CNPJ ${fmt(ALFA)}\n${OK}\n${VALID}`)]).result).not.toBe("conforme");
  });
  it("papel do próprio licitante, sem órgão emissor", () => { expect(run("cnd_federal", [page(`ALFA SINTETICA LTDA\nCERTIDÃO NEGATIVA DE DÉBITOS RELATIVOS AOS TRIBUTOS FEDERAIS\nCNPJ: ${fmt(ALFA)}\n${OK}\n${VALID}`)]).result).toBe("inconclusivo"); });
  it.each(["Expira em 01/02/2027.", "Terá eficácia por 30 dias."])("validade própria não reconhecida nunca cede ao prazo supletivo: %s", (v) => {
    expect(run("cnd_municipal", [city(`${WHO}\n${OK}\nEmitida em 02/01/2027.\n${v}`)], { params: { defaultValidityDays: 180 } }).result).not.toBe("conforme");
  });
  it("filial continua indo para conferência", () => { expect(run("cnd_municipal", [city(`Nome: ALFA SINTETICA LTDA\nCNPJ: ${fmt(ALFA_FILIAL)}\n${OK}\n${VALID}`)]).result).toBe("inconclusivo"); });
});

describe("segunda conferência", () => {
  const body = (b: string) => run("cnd_municipal", [city(`${WHO}\n${b}\n${VALID}`)]).result;
  it.each(["Não foi possível concluir a consulta. Tente mais tarde.", "A autenticidade desta certidão não foi verificada.", "Este documento não possui valor fiscal.", "Não foi pesquisada a dívida ativa.", "Nenhum servidor assinou este documento."])("negação que não fala de débito não afirma regularidade: %s", (b) => expect(body(b)).not.toBe("conforme"));
  const against = ["Há execução fiscal ajuizada contra o contribuinte.", "Contribuinte inscrito em dívida ativa sob o nº 123/2026.", "Existem créditos tributários em cobrança.", "ISSQN 2025: R$ 5.000,00 a pagar.", "ISSQN 2025 não foi pago.", "Possui parcelamento rescindido.", "Créditos vencidos e a vencer: R$ 9.000,00."];
  it.each(against)("contradição no corpo ou na página seguinte: %s", (b) => {
    expect(body(`${OK}\n${b}`)).not.toBe("conforme");
    expect(run("cnd_municipal", [city(`${WHO}\n${OK}\n${VALID}`), page(b, 2)]).result).not.toBe("conforme");
  });
  it.each(["Constam parcelas de ISSQN a quitar.", "Lançamento 2025 sem quitação.", "A empresa não regularizou o parcelamento."])("pendência em outras palavras: %s", (b) => expect(body(`${OK}\n${b}`)).not.toBe("conforme"));
  it.each(["Ressalvado o direito de a Fazenda Nacional cobrar e inscrever quaisquer dívidas de responsabilidade do sujeito passivo que vierem a ser apuradas, é certificado que não constam pendências em seu nome.", "Certificamos que até a presente data não existe débito tributário vencido relativo ao contribuinte acima, ressalvado o direito de a Fazenda Municipal cobrar débitos posteriormente apurados.", `${OK}\nCertidão válida para todos os estabelecimentos da empresa, alcançando débitos inscritos em dívida ativa.`, `${OK}\nTributos pesquisados: ISSQN, taxa de licença, auto de infração, dívida ativa.`, `${OK}\nA certidão vencida deverá ser renovada.`])("texto padrão com ressalva de direitos: %s", (b) => expect(body(b)).toBe("conforme"));
  it("contradição na mesma frase", () => { expect(body("Não constam débitos de IPTU, constando ISSQN vencido.")).not.toBe("conforme"); });
  it.each(["O contribuinte não tem débitos com a Fazenda Municipal.", "Não se encontram débitos em nome do contribuinte.", "Não encontramos débitos em nome do contribuinte.", "O contribuinte está livre de quaisquer débitos.", "Isento de débitos municipais.", "Está com seus tributos municipais em dia.", "NADA TEM a pagar à Fazenda Municipal.", "Certificamos não ser o contribuinte devedor da Fazenda Municipal.", "Não pende débito algum sobre o contribuinte.",
    `${OK}\nReserva-se o direito de cobrar dívidas vencidas que venham a ser apuradas.`, `${OK}\nRessalva-se o direito de cobrança administrativa ou judicial de débitos futuros.`, `${OK}\nEsta certidão abrange IPTU, ISSQN, taxas, auto de infração e multas.`, `${OK}\nRefere-se a tributos vencidos até a data de emissão.`, `${OK}\nTaxa de expediente: R$ 12,00.`])("redação válida continua conforme: %s", (b) => expect(body(b)).toBe("conforme"));
  const court = (b: string) => run("falencia", [page(`PODER JUDICIÁRIO\nCERTIDÃO NEGATIVA DE FALÊNCIA E RECUPERAÇÃO JUDICIAL\n${WHO}\n${b}\n${VALID}`)]).result;
  it("falência", () => {
    expect(court("Nada consta de falência, recuperação ou administração judicial.")).toBe("conforme");
    for (const b of ["Empresa em liquidação judicial.", "Quebra declarada em 2026.", "Empresa em regime de recuperação."]) expect(court(`Nada consta.\n${b}`), b).not.toBe("conforme");
  });
  it.each(["CNPJ/MF: 99.000.0O2/0001-1O", "CNPJ nº 99.000.0O2/0001-1O", "CNPJ do contribuinte: 99.000.0O2/0001-10", "CNPJ: 99.000.002/0001-1", "CNPJ: 99,000,002/0001-10", "CNPJ: 99.0?0.002/0001-10", "CNPJ: 99.000.002-0001/10"])("CNPJ do titular mal lido: %s", (line) => expect(body(`${line}\nSócia administradora: ALFA SINTETICA LTDA, CNPJ ${fmt(ALFA)}\n${OK}`)).not.toBe("conforme"));
  it("solicitante em outra linha não esconde o CNPJ mal lido", () => { expect(body(`Solicitante: Fulano Sintético\nCNPJ: 99.000.0O2/0001-10\nEmpresa: ALFA SINTETICA LTDA, CNPJ ${fmt(ALFA)}\n${OK}`)).not.toBe("conforme"); });
  it("rótulo CNPJ sem número, CPF e representante na linha de cima não atrapalham", () => { expect(run("cnd_municipal", [city(`CNPJ Endereço/Bairro\nRepresentante legal: Fulano Sintético\nCNPJ: ${fmt(ALFA)}\nCNPJ/CPF do consulente: 111.222.333-44\n${OK}\n${VALID}`)]).result).toBe("conforme"); });
  it.each(["Prazo: 30 dias.", "Vencimento em trinta dias.", "Caduca em 01/02/2027.", "Utilizável até 01/02/2027.", "Validade pelo prazo de um mês."])("prazo próprio não cede ao supletivo: %s", (v) => expect(run("cnd_municipal", [city(`${WHO}\n${OK}\nEmitida em 02/01/2027.\n${v}`)], { params: { defaultValidityDays: 180 } }).result).not.toBe("conforme"));
  it("situação especial do CNPJ: qualquer valor preenchido", () => {
    const card = (s: string) => run("cnpj", [page(`CADASTRO NACIONAL DA PESSOA JURÍDICA\nCOMPROVANTE DE INSCRIÇÃO E DE SITUAÇÃO CADASTRAL\nCNPJ: ${fmt(ALFA)}\nSITUAÇÃO CADASTRAL\nATIVA\nSITUAÇÃO ESPECIAL\n${s}\nDATA DA SITUAÇÃO ESPECIAL\n********\nAprovado pela Instrução Normativa RFB nº 2.119.`)]).result;
    expect(card("********")).toBe("conforme"); for (const s of ["CONCORDATA", "RECUP. JUDICIAL", "EM INSOLVÊNCIA"]) expect(card(s), s).not.toBe("conforme");
  });
  it("a máscara preserva a evidência técnica", () => { const t = maskForModel("R. Social: ALFA. Atesta 1.500 m² de pavimentação. Conta 1.500 metros."); expect(t).toContain("1.500 m²"); expect(t).toContain("1.500 metros"); });
});

describe("terceira conferência", () => {
  const body = (b: string) => run("cnd_municipal", [city(`${WHO}\n${b}\n${VALID}`)]).result;
  it.each(["O contribuinte não quitou os débitos de 2025.", "O contribuinte não faz jus à certidão, por possuir débitos.", "Certidão não liberada em razão de débitos.", "As informações disponíveis não são suficientes para a emissão da certidão, por existirem débitos.", "O contribuinte não está livre de débitos.", "Não é certificada a inexistência de débitos.", "Contribuinte não apresentou defesa no processo administrativo fiscal."])("negação que não é de existência de débito: %s", (b) => expect(body(b)).not.toBe("conforme"));
  it.each(["Resultado: POSITIVA", "Foram apurados débitos de ISSQN.", "ISSQN 2025 1.234,56 ABERTO", "Débitos vencidos de ISSQN no valor de R$ 5.000,00, ressalvado o direito de parcelamento.", "A dívida de ISSQN 2025 refere-se a tributo vencido."])("contradição ao lado da afirmação: %s", (b) => expect(body(`${OK}\n${b}`)).not.toBe("conforme"));
  it.each(["Certificamos que não constam débitos, ressalvado o direito de cobrar débitos futuros.", "Certificamos que o contribuinte não é devedor da Fazenda Municipal, ressalvando-se a esta o direito de cobrar dívidas apuradas depois.", `${OK}\nValor do documento: R$ 12,50`])("redação comum: %s", (b) => expect(body(b)).toBe("conforme"));
  it.each(["CONTRATO Nº 12/2026\nValor global: R$ 500.000,00", "CARTEIRA DE TRABALHO\nSalário R$ 5.000,00", "PLANILHA ORÇAMENTÁRIA\nItem 1 R$ 5.000,00"])("outro documento logo depois não vira continuação: %s", (next) => expect(run("cnd_municipal", [city(`${WHO}\n${OK}\n${VALID}`), page(next, 2)]).result).toBe("conforme"));
  it("titular sem pontuação e representante na linha seguinte", () => { expect(run("cnd_municipal", [city(`Contribuinte: BETA SINTETICA OBRAS LTDA\nCPF/CNPJ nº 99000002000148\nRepresentante legal:\nALFA SINTETICA LTDA CNPJ ${fmt(ALFA)}\n${OK}\n${VALID}`)]).result).not.toBe("conforme"); });
  it("empresa sem responsável técnico", () => {
    const crea = (b: string) => run("registro_profissional", [page(`CONSELHO REGIONAL DE ENGENHARIA E AGRONOMIA - CREA-PR\nCERTIDÃO DE REGISTRO DE PESSOA JURÍDICA E NEGATIVA DE DÉBITOS\n${WHO}\nA empresa encontra-se registrada neste Conselho e não possui débitos.\n${b}\n${VALID}`)]).checks.find((c) => c.label === "Situação do registro")?.outcome;
    expect(crea("Não possui débitos nem seus responsáveis técnicos.")).toBe("ok");
    for (const b of ["A empresa não possui em seu quadro técnico responsável técnico.", "A empresa não possui no momento responsável técnico.", "Responsável técnico: nenhum"]) expect(crea(b), b).not.toBe("ok");
  });
  it("página com imagem não lida: o texto próprio vale, e a lacuna continua contada", () => {
    const text = city(`${WHO}\n${OK}\n${VALID}`).text, r = run("cnd_municipal", [page(text, 1, { state: "ilegivel" })]); expect(r).toMatchObject({ result: "inconclusivo", coverageComplete: false }); expect(r.rationale).toContain("imagem que não foi lida");
  });
  it("máscara de endereço, identidade e conta", () => { const t = maskForModel("End.: R. 7 de Setembro, nº 200\nAv. Brasil, 123\nPraça Central, 10\nRG nº: 12.345.678-9\nRG: MG-12.345.678\nConta: 12345-6"); for (const x of ["Setembro", "Brasil", "Central", "345", "12345"]) expect(t).not.toContain(x); });
});

describe("custo de texto hostil", () => {
  const timed = (f: () => unknown): number => { const t = performance.now(); f(); return performance.now() - t; };
  it("sequência longa de dígitos e de letras é lida em tempo linear", () => {
    expect(timed(() => readAmount("9".repeat(40_000), "ativo"))).toBeLessThan(300);
    expect(timed(() => run("balanco", [page(`BALANÇO PATRIMONIAL\n${"9".repeat(40_000)}`)]))).toBeLessThan(2000);
  });
  it("linha sem quebra vira várias páginas, sem perder texto", () => {
    const text = "palavra ".repeat(5000), pages = paginateText(text);
    expect(Math.max(...pages.map((p) => p.text.length))).toBeLessThanOrEqual(3501); expect(pages.map((p) => p.text).join(" ").split(/\s+/).filter(Boolean)).toHaveLength(5000);
  });
});

it("dado pessoal que não ajuda a comparar não vai para a IA", () => {
  const out = maskForModel("Nascido em 01/02/1980. Filiação: Fulana Sintética\nRG sob nº 9.876.543-2\nTítulo de eleitor 1234 5678 9012\nAgência 1234-5 conta corrente 98765-4\nR. das Flores, 100, CEP 87000-000");
  for (const s of ["1980", "Fulana", "9.876.543", "1234 5678", "98765", "Flores", "87000"]) expect(out, s).not.toContain(s);
});
