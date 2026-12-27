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
