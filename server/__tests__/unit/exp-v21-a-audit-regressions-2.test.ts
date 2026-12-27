/** Central de Julgamento — entradas da segunda auditoria independente. Cada caso já produziu conclusão errada e não pode voltar. */
import { describe, expect, it } from "vitest";
import { extractMatrix, hasPendingCorrection, readIndexLimits } from "../../domain/bidJudgment/requirementMatrix";
import { analyzeRequirement, contextOf, type AnalysisInput } from "../../domain/bidJudgment/qualification";
import { compareProposal, readItemTable } from "../../domain/bidJudgment/proposal";
import { readAmount } from "../../domain/bidJudgment/statements";
import type { PageText, Proposal, Requirement, RequirementKind } from "../../domain/bidJudgment/types";
import { ALFA, balanceSheet, bidder, cndFederal, crf, fmt, incomeStatement, NOTICE, page, settings } from "../helpers/exp-v21-a-fixtures";

const MATRIX = extractMatrix([page(NOTICE, 7, { documentId: "edital", fileName: "edital.pdf" })], []);
const base = (kind: RequirementKind, x: Partial<Requirement> = {}): Requirement => ({ ...(MATRIX.requirements.find((r) => r.kind === kind) ?? { ...MATRIX.requirements[0], kind, params: {} }), applicability: "aplicavel", ambiguities: [], ...x });
const run = (kind: RequirementKind, pages: PageText[], r: Partial<Requirement> = {}, x: Partial<AnalysisInput> = {}) =>
  analyzeRequirement({ requirement: base(kind, r), bidder: bidder(), settings: settings(), pages, documentCount: 1, unreadDocuments: 0, ...x });
const WHO = `Nome: ALFA SINTETICA LTDA\nCNPJ: ${fmt(ALFA)}`, VALID = "Emitida em 02/03/2027.\nVálida até 20/08/2027.";
const city = (title: string, body = VALID, n = 1) => page(`PREFEITURA MUNICIPAL DE CIDADE SINTÉTICA\n${title}\n${WHO}${/NEGATIVA/.test(title) ? "\nCertificamos que não constam débitos em nome do contribuinte." : ""}\n${body}`, n);
const clause = (t: string) => extractMatrix([page(`16. DA HABILITAÇÃO\n16.1. ${t}`, 1, { documentId: "edital" })], []).requirements;

describe("título e emissor da certidão (N-01, N-12)", () => {
  it("positiva numerada e mais recente é vista", () => {
    const r = run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS"), city("CERTIDÃO POSITIVA DE DÉBITOS Nº 55/2027", "Emitida em 05/03/2027.\nVálida até 20/08/2027.", 2)]);
    expect(r.result).toBe("divergencia");
  });
  it.each(["CERTIDÃO NEGATIVA DE DÉBITOS Nº 123/2027", "CERTIDÃO NEGATIVA Nº 123/2027 DE DÉBITOS MUNICIPAIS"])("negativa numerada é reconhecida: %s", (t) => { expect(run("cnd_municipal", [city(t)]).result).toBe("conforme"); });
  it("frase com o número da certidão continua sendo frase", () => { expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS", `${VALID}\nCertidão de débitos nº 77/2027 emitida via internet.`)]).result).toBe("conforme"); });
  it("endereço entre a prefeitura e o título, ou emissor só no rodapé", () => {
    expect(run("cnd_municipal", [page(`PREFEITURA MUNICIPAL DE CIDADE SINTÉTICA\nRua Um, 10\nTelefone (00) 0000-0000\nCERTIDÃO NEGATIVA DE DÉBITOS\n${WHO}\nCertificamos que não constam débitos em nome do contribuinte.\n${VALID}`)]).result).toBe("conforme");
    expect(run("cnd_municipal", [page(`CERTIDÃO NEGATIVA DE DÉBITOS\n${WHO}\nCertificamos que não constam débitos em nome do contribuinte.\n${VALID}\nPrefeitura Municipal de Cidade Sintética`)]).result).toBe("conforme");
  });
  it("certidão do licitante sem tipo reconhecido nunca vira não localizado", () => {
    expect(run("falencia", [page(`PODER JUDICIÁRIO\nCERTIDÃO ESTADUAL DE DISTRIBUIÇÕES CÍVEIS\n${WHO}\nNada consta.\n${VALID}`)]).result).toBe("inconclusivo");
    expect(run("cnd_estadual", [page(`SECRETARIA DA FAZENDA E PLANEJAMENTO DO ESTADO SINTÉTICO\nCERTIDÃO NEGATIVA\nDébitos Tributários Não Inscritos na Dívida Ativa do Estado Sintético\n${WHO}\n${VALID}`)]).result).toBe("inconclusivo");
    expect(run("cnd_municipal", [page(`CERTIDÃO NEGATIVA DE DÉBITOS\n${WHO}\n${VALID}`)]).result).toBe("inconclusivo");
  });
  it("certidão de tipo conhecido não encobre a falta de outra", () => { expect(run("cnd_municipal", [page(cndFederal())]).result).toBe("nao_localizado"); });
  it("certidão de imóvel não prova a regularidade da empresa", () => { expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS DE IPTU")]).result).toBe("inconclusivo"); });
});

describe("prazo (N-02, N-03, N-10)", () => {
  it("documento emitido depois do marco nunca sai conforme", () => {
    const r = run("crf_fgts", [page(crf("15/03/2027", "13/04/2027"))]); expect(r.result).toBe("inconclusivo"); expect(r.rationale).toContain("art. 64");
    for (const d of ["Cidade Sintética, 15 de março de 2027", "Cidade Sintética - PR, 15 de março de 2027.", "Data: 15/03/2027"]) expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS", `${d}\nVálida até 20/08/2027.`)]).result).toBe("inconclusivo");
    expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS", "Cidade Sintética, 1º de março de 2027\nVálida até 20/08/2027.")]).result).toBe("conforme");
  });
  it("sem data de emissão lida, a certidão fica para conferência", () => { expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS", "Válida até 20/08/2027.")]).result).toBe("inconclusivo"); });
  const falencia = (body: string) => page(`PODER JUDICIÁRIO\nCERTIDÃO NEGATIVA DE FALÊNCIA E RECUPERAÇÃO JUDICIAL\n${WHO}\nCertifico que nada consta.\n${body}`);
  it("limite de emissão do edital vale mesmo com prazo maior na certidão", () => {
    expect(run("falencia", [falencia("Emitida em 01/10/2026, válida por 180 dias.")]).result).toBe("divergencia");
    expect(run("falencia", [falencia("Emitida em 01/02/2027, válida por 180 dias.")]).result).toBe("conforme");
  });
  it("prazo supletivo continua sendo supletivo", () => {
    expect(clause("Certidão negativa de falência; quando não constar prazo de validade, serão aceitas as expedidas até 60 dias antes da sessão.")[0].params).toEqual({ defaultValidityDays: 60 });
    expect(clause("Certidão negativa de falência expedida há no máximo 60 dias da data da sessão.")[0].params).toEqual({ maxAgeDays: 60 });
  });
  it.each(["Emitida em 01/10/2026, com prazo de 90 dias. Autenticidade validada em 10/03/2027", "Emitida em 01/10/2026. Validade: 90 dias. Validação realizada em 10/03/2027"])("data de validação não é vencimento: %s", (b) => {
    expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS", b)]).result).toBe("divergencia");
  });
  it("prazo em dias que não bate com a data escrita vira dúvida", () => { expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS", "Emitida em 01/12/2026. Validade de 60 dias. Válida até 20/08/2027.")]).result).toBe("inconclusivo"); });
  it("a conclusão guarda o marco e o valor estimado de que depende", () => {
    const b = bidder(); expect(contextOf("cnd_federal", settings(), b)).not.toBe(contextOf("cnd_federal", settings({ referenceDate: "2027-09-10" }), b));
    expect(contextOf("patrimonio_liquido", settings({ estimatedValueCents: 1 }), b)).not.toBe(contextOf("patrimonio_liquido", settings({ estimatedValueCents: 2 }), b)); expect(contextOf("atestado", settings(), b)).toBe("");
  });
});

describe("situação e titular (N-09, N-11 e correlatos)", () => {
  const court = (body: string) => page(`PODER JUDICIÁRIO\nCERTIDÃO DE FALÊNCIA E RECUPERAÇÃO JUDICIAL\n${WHO}\n${body}\nEmitida em 02/03/2027.\nVálida até 20/08/2027.`);
  it.each(["Nada consta quanto a falência; porém há processo de recuperação judicial nº 0000001-00.2026.8.00.0001.", "Verificou CONSTAR a seguinte distribuição: Recuperação Judicial. Quanto a falências, nada consta.", "Foram encontrados processos em nome da empresa."])("ação existente nunca sai conforme: %s", (b) => { expect(run("falencia", [court(b)]).result).not.toBe("conforme"); });
  it("nada consta sem ressalva passa", () => { expect(run("falencia", [court("Nada consta em nome da empresa.")]).result).toBe("conforme"); });
  const council = (top: string, title: string, body = "Registro ativo, quite com as anuidades.") => page(`${top}\n${title}\n${WHO}\n${body}\n${VALID}`), CREA = { excerpt: "Registro ou inscrição da empresa no CREA." };
  it("conselho diferente e registro da pessoa física não provam o registro da empresa", () => {
    expect(run("registro_profissional", [council("CONSELHO REGIONAL DE ADMINISTRAÇÃO - CRA", "CERTIDÃO DE REGISTRO E QUITAÇÃO PESSOA JURÍDICA")], CREA).result).toBe("divergencia");
    expect(run("registro_profissional", [council("CONSELHO REGIONAL DE ENGENHARIA E AGRONOMIA - CREA", "CERTIDÃO DE REGISTRO E QUITAÇÃO PROFISSIONAL PESSOA FÍSICA", "Título profissional: Engenheiro. Registro ativo, quite.")], CREA).result).toBe("inconclusivo");
    expect(run("registro_profissional", [council("CONSELHO REGIONAL DE ENGENHARIA E AGRONOMIA - CREA", "CERTIDÃO DE REGISTRO E QUITAÇÃO PESSOA JURÍDICA")], CREA).result).toBe("conforme");
  });
  it("continuação na página seguinte, aviso de que não vale e título com efeito de negativa", () => {
    expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS"), page("Constam débitos de ISS em aberto.", 2)]).result).toBe("inconclusivo");
    expect(run("cnd_municipal", [city("CERTIDÃO NEGATIVA DE DÉBITOS", `${VALID}\nESTE DOCUMENTO NÃO VALE COMO CERTIDÃO`)]).result).toBe("inconclusivo");
    expect(run("cnd_municipal", [city("CERTIDÃO POSITIVA DE DÉBITOS MUNICIPAIS COM EFEITO DE NEGATIVA")]).result).toBe("conforme");
  });
  it("dois cartões de CNPJ com situações diferentes ficam para conferência", () => {
    const card = (s: string, n: number) => page(`CADASTRO NACIONAL DA PESSOA JURÍDICA\nNÚMERO DE INSCRIÇÃO ${fmt(ALFA)}\nCOMPROVANTE DE INSCRIÇÃO E DE SITUAÇÃO CADASTRAL\nSITUAÇÃO CADASTRAL ${s}`, n);
    expect(run("cnpj", [card("ATIVA", 1), card("BAIXADA", 2)]).result).toBe("inconclusivo"); expect(run("cnpj", [card("ATIVA", 1)]).result).toBe("conforme");
  });
});

describe("balanço (N-07, N-08)", () => {
  const V = { ac: "400.000,00", rlp: "100.000,00", at: "1.000.000,00", pc: "200.000,00", pnc: "50.000,00", pl: "750.000,00" };
  const pack = (edit: (s: string) => string = (s) => s) => [2026, 2025].flatMap((y, k) => [page(edit(balanceSheet(y, V)), k * 2 + 1), page(incomeStatement(y), k * 2 + 2)]);
  const noRecord = (s: string) => s.replace(/\nRecibo de entrega.*/, "");
  it("pacote completo segue conforme", () => { expect(run("balanco", pack()).result).toBe("conforme"); });
  it("registro do contrato social não prova o registro do balanço", () => {
    const social = "CONTRATO SOCIAL\nRegistrado na Junta Comercial sob o nº 1";
    expect(run("balanco", [...pack(noRecord), page(social, 5)]).result).toBe("inconclusivo"); expect(run("balanco", [...pack(noRecord), page(social, 1, { documentId: "doc2" })]).result).toBe("inconclusivo");
  });
  it("balanço intermediário, minuta, zerado ou que não fecha não sai conforme", () => {
    for (const e of [(s: string) => s.replace("Exercício encerrado em 31/12/2026", "Balanço intermediário do período de 01/01/2026 a 30/06/2026"), (s: string) => `${s}\nMINUTA SEM ASSINATURA`, (s: string) => s.replace(V.at, "0,00"), (s: string) => s.replace(V.pl, "10.000,00"), (s: string) => s.replace(/Passivo Circulante.*\n/, "")])
      expect(run("balanco", pack(e)).result).toBe("inconclusivo");
  });
  it("milhar separado por espaço não vira valor pequeno", () => { expect(readAmount(" 1 234 567,89", "ativo").value).toBe("ambiguo"); expect(readAmount(" 1.234. 567,89", "ativo").value).toBe("ambiguo"); expect(readAmount(" 567,89", "ativo").value).toEqual({ cents: 56_789 }); });
});

describe("edital (N-04, N-05)", () => {
  const T = "As empresas que apresentarem resultado inferior ou igual a 1 (um) em qualquer dos índices de Liquidez Geral (LG), Solvência Geral (SG) e Liquidez Corrente (LC) deverão comprovar patrimônio líquido mínimo de 10% do valor estimado.";
  it("quem não atende descreve o contrário do limite, e o patrimônio fica condicionado", () => {
    expect(readIndexLimits("resultado inferior ou igual a 1 em liquidez geral").limits).toEqual([{ index: "LG", op: "min", value: "1", strict: true }]);
    const rs = clause(T), ix = rs.find((r) => r.kind === "indices")!, pl = rs.find((r) => r.kind === "patrimonio_liquido")!;
    expect(ix.params.indexLimits!.every((l) => l.op === "min" && l.strict)).toBe(true); expect(ix.ambiguities.length).toBeGreaterThan(0); expect(pl.applicability).toBe("a_definir");
  });
  it("todo trecho de errata avulsa é mostrado e bloqueia o conforme até a conferência", () => {
    const src = (documentId: string, role: string) => ({ documentId, role, sha256: "a".repeat(64) });
    for (const t of ["ERRATA Nº 1\n16.10. Índices de Liquidez Geral (LG) iguais ou superiores a 3,0", "Os índices do item 16.10 devem ser iguais ou superiores a 1,5."]) {
      const m = extractMatrix([page(NOTICE, 1, { documentId: "edital" }), page(t, 1, { documentId: "errata" })], [src("edital", "instrumento"), src("errata", "retificacao")]);
      expect(m.corrections.some((c) => /16\.10/.test(c.excerpt))).toBe(true); expect(hasPendingCorrection(m)).toBe(true);
    }
  });
  it("percentual sobre a proposta não é comparado ao estimado", () => { const r = clause("Patrimônio líquido mínimo de 5% do valor da proposta.")[0]; expect(r.params.minPercentOfEstimate).toBeUndefined(); expect(r.ambiguities.length).toBeGreaterThan(0); });
});

describe("planilha e proposta (N-13 e correlatos)", () => {
  const HEAD = ["Item", "Descrição", "Unid", "Qtd", "Valor unitário", "Valor total"];
  it.each([["1.0", ""], ["01.0", ""], ["1.", ""], ["1.0", "1"], ["1", "1"]])("etapa %s com quantidade '%s' não é somada com as filhas", (code, qty) => {
    const t = readItemTable([HEAD, [code, "Serviços", "", qty, qty ? "1.000,00" : "", "1.000,00"], ["1.1", "Placa", "un", "1", "400,00", "400,00"], ["1.2", "Limpeza", "un", "1", "600,00", "600,00"]]);
    expect(t.items.map((i) => i.number)).toEqual(["1.1", "1.2"]); expect(t.lines[0].isGroup).toBe(true);
  });
  it("etapa cujo valor não fecha continua como item, com aviso", () => {
    const t = readItemTable([HEAD, ["1", "Serviços", "un", "1", "900,00", "900,00"], ["1.1", "Placa", "un", "1", "400,00", "400,00"]]); expect(t.items).toHaveLength(2); expect(t.notes.join(" ")).toContain("parece(m) etapa");
  });
  const prop = (lot: string, cents = 1000): Proposal => ({ items: [{ number: "1", lot, description: "Cadeira", unit: "UN", quantity: "10", unitCents: cents / 10, totalCents: cents, brand: "", model: "" }], terms: { processNumber: "", deliveryDays: null, warrantyMonths: null, validityDays: null, packaging: "" }, declaredTotalCents: null, lotTotals: [], origin: "digitado", sourceDocumentId: "", notes: [] });
  it("proposta sem lote casa pelo número, e a inicial acima do lance pede a ajustada", () => {
    const c = compareProposal({ reference: prop("Lote 1"), initial: prop(""), adjusted: null, finalBidCents: 500, settings: settings() }); expect(c.points.map((p) => p.field)).toEqual(["Lance final"]);
  });
});
