/**
 * CENTRAL-FAST-01 — natureza das cláusulas, versões do edital e dados reaproveitados dos arquivos. Textos sintéticos.
 */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { noticeNumbers, sameNumber, suggestSettings } from "../../domain/bidJudgment/noticeSuggestions";
import { readNoticeVersion, withRelations } from "../../domain/bidJudgment/noticeVersion";
import { correctionBlocksAll, extractMatrix, reconcileMatrix } from "../../domain/bidJudgment/requirementMatrix";
import { readItemTable } from "../../domain/bidJudgment/proposal";
import { readProposalTerms, readSheetFacts } from "../../domain/bidJudgment/sheetFacts";
import type { DocumentRole, PageText, RequirementMatrix } from "../../domain/bidJudgment/types";
import { byFitness, sureValue } from "../../../client/src/components/judgment/view";
import { NOTICE, page } from "../helpers/exp-v21-a-fixtures";

const src = (documentId: string, role: DocumentRole = "instrumento") => ({ documentId, sha256: documentId.padEnd(64, "0"), role });
const base = page(NOTICE, 1, { documentId: "edital" }), after = (text: string, documentId = "ret"): PageText => page(text, 1, { documentId, fileName: `${documentId}.pdf` });
const matrixOf = (pages: PageText[], ...sources: ReturnType<typeof src>[]): RequirementMatrix => extractMatrix(pages, sources);
const rectified = (text: string) => matrixOf([base, after(text)], src("edital"), src("ret", "retificacao"));
const habil = (body: string) => matrixOf([page(`8. DA HABILITAÇÃO\n${body}`, 1, { documentId: "e" })], src("e"));
const kinds = (m: RequirementMatrix) => m.requirements.map((r) => r.kind);
const BLOCK = "A retificação altera este item";

describe("Requisitos: exigência, regra geral e condição", () => {
  it("regra geral sai da lista, mas continua à vista entre os trechos de fora", () => {
    const m = habil("8.1. Os documentos de habilitação serão exigidos apenas do licitante mais bem classificado.\n8.2. As certidões deverão estar válidas na data da sessão.\n8.3. Certidão Negativa de Débitos Trabalhistas (CNDT).");
    expect(kinds(m)).toEqual(["cndt"]); expect(m.skipped.filter((s) => s.reason === "regra_geral").map((s) => s.clause)).toEqual(["8.1", "8.2"]);
  });
  it("frase de regra com pedido ao lado continua como exigência", () => {
    const m = habil("8.1. Os documentos poderão ser apresentados em cópia. O licitante deverá apresentar alvará sanitário vigente.");
    expect(m.requirements).toHaveLength(1); expect(m.requirements[0].excerpt).toContain("alvará sanitário");
  });
  it("exigência que o sistema não conhece nunca some", () => {
    const m = habil("8.1. Apresentar licença ambiental de operação expedida pelo órgão competente.");
    expect(m.requirements).toHaveLength(1); expect(m.skipped.some((s) => s.clause === "8.1")).toBe(false);
  });
  it("contrato social citado só como prova de vínculo não vira ato constitutivo", () => {
    const m = habil("8.1. Comprovação de vínculo do responsável técnico, profissional indicado, mediante carteira de trabalho ou contrato social.");
    expect(kinds(m)).not.toContain("ato_constitutivo"); expect(m.requirements.length).toBeGreaterThan(0);
  });
  it("condição escrita no edital fica a definir, não some e não vira obrigação", () => {
    const m = habil("8.1. Certidão Negativa de Débitos Trabalhistas (CNDT).\n8.2. Quando se tratar de consórcio, apresentar o termo de compromisso de constituição subscrito pelos consorciados.");
    expect(m.requirements).toHaveLength(2); expect(m.requirements[1].applicability).toBe("a_definir");
  });
  const DIR = path.resolve(__dirname, "../../../docs/audits/doc-readiness-01/synthetic-md");
  it.each([["edital-pregao-eletronico-bll--prioridade-regional.md", 15, 1], ["edital-concorrencia-eletronica-bll--prioridade-regional.md", 19, 1], ["edital-concorrencia-eletronica-comprasgov--prioridade-regional.md", 19, 1], ["edital-pregao-eletronico-comprasgov--prioridade-regional.md", 16, 2], ["edital-concorrencia-presencial--prioridade-regional.md", 20, 2], ["edital-pregao-presencial--prioridade-regional.md", 16, 2]] as const)("modelo próprio %s: tudo o que o edital pede é reconhecido", (file, min, unknown) => {
    const m = matrixOf([page(readFileSync(path.join(DIR, file), "utf8"), 1, { documentId: "e" })], src("e"));
    expect(m.requirements.length).toBeGreaterThanOrEqual(min); expect(m.requirements.filter((r) => r.ambiguities.some((a) => a.includes("não reconhecida"))).length).toBeLessThanOrEqual(unknown);
    for (const k of ["cnpj", "cnd_federal", "crf_fgts", "cndt", "falencia"]) expect(kinds(m)).toContain(k);
  });
});

describe("Retificação parcial", () => {
  it("item reescrito toma o lugar do anterior; os demais ficam iguais e sem bloqueio", () => {
    const before = matrixOf([base], src("edital")), next = rectified("ERRATA Nº 01\n16.7. Atestado de capacidade técnica que comprove a execução de no mínimo 2.500 m² de pavimentação, admitido o somatório de atestados.");
    const { matrix, diff } = reconcileMatrix(before, next);
    expect(matrix.requirements).toHaveLength(before.requirements.length); expect(diff).toMatchObject({ added: [], removed: [] }); expect(diff.changed).toHaveLength(1);
    const certificate = matrix.requirements.filter((r) => r.kind === "atestado"); expect(certificate).toHaveLength(1); expect(certificate[0].excerpt).toContain("2.500"); expect(certificate[0].ambiguities[0]).toContain("1.500");
    expect(correctionBlocksAll(matrix)).toBe(false);
  });
  it("item só citado recebe a dúvida e mais nenhum", () => {
    const m = rectified("No item 16.12, onde se lê 90 dias, leia-se 60 dias."), hit = m.requirements.filter((r) => r.ambiguities.some((a) => a.includes(BLOCK)));
    expect(hit.map((r) => r.clause)).toEqual(["16.12"]); expect(correctionBlocksAll(m)).toBe(false);
  });
  it("errata no formato \"no item X: onde se lê / leia-se\" alcança só o item; par seguinte sem item segura tudo", () => {
    const pair = "No item 16.7:\nOnde se lê: 1.500 m².\nLeia-se: 2.500 m².", m = rectified(pair);
    expect(m.corrections.map((c) => c.reach)).toEqual(["item", "item", "item"]); expect(m.requirements.filter((r) => r.ambiguities.some((x) => x.includes(BLOCK))).map((r) => r.clause)).toEqual(["16.7"]);
    expect(correctionBlocksAll(rectified(`${pair}\nOnde se lê: LG.\nLeia-se: LC.`))).toBe(true);
  });
  it.each(["Ficam alterados todos os prazos de validade das certidões.", "Nos itens 16.4 a 16.6, onde couber, altera-se a validade.", "A exigência de regularidade fiscal passa a ser dispensada.", "No item 99.9, onde se lê CNDT, leia-se certidão estadual."])("alcance que não dá para dizer segura a matriz inteira: %s", (t) => {
    expect(correctionBlocksAll(rectified(t))).toBe(true);
  });
  it("item alheio à habilitação não atrapalha; se falar de documento de habilitação, segura", () => {
    expect(correctionBlocksAll(rectified("O item 17.1 passa a ter a seguinte redação: o recurso será apresentado pelo sistema em 3 dias."))).toBe(false);
    expect(correctionBlocksAll(rectified("O item 17.1 passa a ter a seguinte redação: apresentar Certidão Negativa de Falência em 3 dias."))).toBe(true);
  });
  it("exigência nova entra com aviso, sem apagar as antigas", () => {
    const m = rectified("16. DA HABILITAÇÃO\n16.13. Prova de regularidade com a Fazenda Municipal do domicílio do licitante."), before = matrixOf([base], src("edital"));
    expect(m.requirements).toHaveLength(before.requirements.length + 1); expect(m.requirements.find((r) => r.clause === "16.13")!.ambiguities[0]).toContain("Trazida pela retificação");
  });
});

describe("Versão do edital", () => {
  const revised = after(NOTICE.replace("1.500 m²", "2.500 m²"));
  it("republicação inteira, retificação curta e caso duvidoso", () => {
    expect(readNoticeVersion([base], [revised])).toBe("integral");
    expect(readNoticeVersion([base], [after("ERRATA\n16.7. Atestado de no mínimo 2.500 m² de pavimentação.")])).toBe("parcial");
    expect(readNoticeVersion([base], [after(NOTICE.split("\n").slice(0, 10).join("\n"))])).toBe("ambigua");
  });
  it("mesma numeração com outro texto não é tratada como republicação automática", () => {
    expect(readNoticeVersion([base], [after(NOTICE.replace(/^(16\.\d+\.) .*$/gm, "$1 Texto sintético diferente, de outro certame."))])).toBe("ambigua");
  });
  it("a relação tira o anterior de vigor sem apagar nem alcançar documento de licitante", () => {
    const docs = [{ id: "a", role: "instrumento", supersededById: null }, { id: "h", role: "habilitacao", supersededById: null }, { id: "b", role: "retificacao", supersededById: null }];
    const out = withRelations(docs, new Map([["b", { relation: "substitui" as const, replaces: ["a", "h"] }]])); expect(out.map((d) => d.supersededById)).toEqual(["b", null, null]); expect(docs[0].supersededById).toBeNull();
    expect(withRelations(docs, new Map([["b", { relation: "complementa" as const, replaces: [] }]]))).toEqual(docs);
  });
  it("edital de base que chegou como retificação consolidada não vira bloqueio", () => {
    const m = matrixOf([revised], src("ret", "retificacao")); expect(m.corrections).toEqual([]); expect(correctionBlocksAll(m)).toBe(false); expect(m.requirements).toHaveLength(matrixOf([base], src("edital")).requirements.length);
  });
});

describe("Dados do certame", () => {
  const cover = "EDITAL DE CONCORRÊNCIA ELETRÔNICA Nº 07/2027\nObjeto: execução de obra de pavimentação em blocos, por empreitada por preço unitário.\nAbertura da sessão pública: 10/03/2027 às 9h.\nValor total estimado: R$ 260.000,00.";
  const get = (pages: PageText[], field: string) => suggestSettings(pages).find((s) => s.field === field);
  it("um só valor no texto preenche, com página e trecho", () => {
    const p = [page(cover)]; expect(get(p, "noticeNumber")).toMatchObject({ sure: true, options: [{ value: "Concorrência 07/2027", source: { page: 1 } }] });
    expect(get(p, "referenceDate")).toMatchObject({ sure: true, options: [{ value: "2027-03-10" }] }); expect(get(p, "estimatedValueCents")).toMatchObject({ sure: true, options: [{ value: 26_000_000 }] }); expect(get(p, "engineeringWork")).toMatchObject({ sure: true });
  });
  it("valores diferentes viram opção, com o documento mais novo primeiro", () => {
    const f = get([page(cover), after("RETIFICAÇÃO\nAbertura da sessão pública: 24/03/2027.")], "referenceDate")!; expect(f.sure).toBe(false); expect(f.options.map((o) => o.value)).toEqual(["2027-03-24", "2027-03-10"]);
  });
  it("texto de imagem, valor marcado para revisão e ausência não preenchem sozinhos", () => {
    expect(get([page(cover, 1, { state: "ocr", confidence: 90 })], "noticeNumber")!.sure).toBe(false);
    expect(get([page("Valor total estimado: R$ 10.000,00 [REVISAR]")], "estimatedValueCents")!.sure).toBe(false);
    expect(suggestSettings([page("Prazo contado da abertura da sessão pública. Impugnações até 03/03/2027.")])).toEqual([]);
  });
  it("07/2027 e 7/2027 são o mesmo número", () => { expect(new Set(noticeNumbers([page("Pregão Eletrônico nº 07/2027 e Pregão 7/2027")]).map((o) => sameNumber(o.value))).size).toBe(1); });
});

describe("Planilha, cronograma e condições da proposta", () => {
  const sheet = (...l: string[]) => page(l.join("\n"), 1, { fileName: "orcamento.xlsx" });
  const full = sheet("BDI | 25,00%", "Encargos sociais, horista | 113,50%", "Encargos sociais, mensalista | 70,20%", "Data-base | SINAPI 10/2026", "Regime da contribuição previdenciária | Não desonerado");
  const table = page("Etapa | Mês 1 | Mês 2 | Total\nPreliminares | 14.000,00 | 0,00 | 14.000,00\nPavimentação | 48.000,00 | 48.000,00 | 96.000,00\nTotal | 62.000,00 | 48.000,00 | 110.000,00", 2, { fileName: "cronograma.xlsx" });
  it("lê só o que tem rótulo e diz de onde veio", () => {
    const f = readSheetFacts([[full, table]]);
    expect([sureValue(f.bdiPercent), sureValue(f.chargesHourPercent), sureValue(f.chargesMonthPercent), sureValue(f.priceBase), sureValue(f.taxRegime)]).toEqual(["25", "113.5", "70.2", "SINAPI 10/2026", "nao_desonerado"]);
    expect(f.schedule).toMatchObject({ sure: true, notes: [], source: { page: 2 }, rows: [{ name: "Preliminares", values: [1_400_000, 0] }, { name: "Pavimentação", values: [4_800_000, 4_800_000] }] });
  });
  it("arquivo sem esses dados deixa tudo em branco", () => { expect(readSheetFacts([[sheet("Item | Descrição | Quantidade | Preço unitário | Total", "1 | Blocos | 100 | 10,00 | 1.000,00", "Preço com BDI | 1.000,00")]])).toEqual({ notes: [] }); });
  it("conflito, fração do Excel e BDI diferenciado pedem escolha", () => {
    const two = readSheetFacts([[sheet("BDI | 25,00%")], [sheet("BDI | 28,00%")]]).bdiPercent!; expect(two.sure).toBe(false); expect(two.options.map((o) => o.value)).toEqual(["25", "28"]);
    const fraction = readSheetFacts([[sheet("BDI | 0,25")]]).bdiPercent!; expect(fraction).toMatchObject({ sure: false, options: [{ value: "25" }] });
    expect(readSheetFacts([[sheet("BDI diferenciado para materiais | 14,00%")]]).bdiPercent!.sure).toBe(false);
  });
  it("encargos sem dizer o tipo não são atribuídos; parcelas só entram se a conta fechar", () => {
    const f = readSheetFacts([[sheet("BDI | 25,00%", "Encargos sociais | 113,50%", "Administração central | 4,00%", "Seguros | 0,40%", "Riscos | 1,00%", "Garantias | 0,40%", "Despesas financeiras | 1,00%", "Lucro | 7,00%", "Tributos | 3,00%")]]);
    expect(f.chargesHourPercent).toBeUndefined(); expect(f.notes[0]).toContain("horista ou de mensalista"); expect(f.bdiParts).toBeUndefined();
  });
  it("cronograma em percentual ou com linha não entendida nunca preenche", () => {
    const pct = readSheetFacts([[sheet("Etapa | Mês 1 | Mês 2", "Preliminares | 40% | 60%", "Pavimentação | 30% | 70%")]]).schedule!; expect(pct).toMatchObject({ rows: [], sure: false }); expect(pct.notes[0]).toContain("percentual");
    const odd = readSheetFacts([[sheet("Etapa | Mês 1 | Mês 2", "Preliminares | 100,00 | 200,00", "Pavimentação | conforme | 300,00")]]).schedule!; expect(odd.sure).toBe(false);
  });
  it("condições da proposta", () => {
    const t = readProposalTerms([page("PROPOSTA — Concorrência nº 07/2026\nValidade da proposta: 60 (sessenta) dias.\nPrazo de entrega: 30 dias.\nGarantia: 12 meses.")], false);
    expect([sureValue(t.processNumber), sureValue(t.validityDays), sureValue(t.deliveryDays), sureValue(t.warrantyMonths)]).toEqual(["Concorrência 07/2026", 60, 30, 12]);
    expect(readProposalTerms([page("Item | Descrição\n1 | Blocos")], false)).toEqual({});
  });
  it("cronograma no mesmo arquivo não vira item, em qualquer ordem e mesmo em aba dividida", () => {
    const items = [["Aba: Planilha"], ["Item", "Descrição", "Unidade", "Quantidade", "Preço unitário", "Valor total"], ["1.1", "Blocos", "m²", 100, 10, 1000], ["", "TOTAL GERAL", "", "", "", 1000]], plan = [["Aba: Cronograma"], ["Descrição", "Mês 1", "Mês 2", "Total"], ["Pavimentação", 600, 400, 1000], ["Aba: Cronograma"], ["Drenagem", 0, 0, 5]], lot = [["Aba: Lote 2"], ["Item", "Descrição", "Unidade", "Quantidade", "Preço unitário", "Valor total"], ["2.1", "Meio-fio", "m", 10, 5, 50]];
    for (const rows of [[...items, ...plan], [...plan, ...items], [...items.slice(1), ...plan.slice(1, 3)]]) expect(readItemTable(rows)).toMatchObject({ items: [{ number: "1.1" }], declaredTotalCents: 100_000 });
    expect(readItemTable([...items, ...plan, ...lot]).items.map((i) => i.number)).toEqual(["1.1", "2.1"]); expect(readItemTable([...items, ...lot]).items.map((i) => i.number)).toEqual(["1.1", "2.1"]);
    expect(readItemTable([...items, ...plan]).notes).toContainEqual(expect.stringMatching(/^O cronograma que está no mesmo arquivo não entrou na lista de itens \(\d+ linha\(s\)\)\./));
  });
  it("com vários arquivos, sugere o mais próprio: tipo, planilha antes de PDF, mais recente", () => {
    const d = (fileName: string, role: DocumentRole, createdAt: string) => ({ fileName, role, createdAt }), docs = [d("edital.pdf", "instrumento", "4"), d("orc-antigo.xlsx", "orcamento", "1"), d("orc.pdf", "orcamento", "3"), d("orc-novo.xlsx", "orcamento", "2"), d("cnd.pdf", "habilitacao", "9")];
    expect(byFitness(docs, ["orcamento", "termo_referencia", "instrumento"]).map((x) => x.fileName)).toEqual(["orc-novo.xlsx", "orc-antigo.xlsx", "orc.pdf", "edital.pdf"]);
  });
});

describe("Achados da auditoria independente", () => {
  const FIX = "No item 16.7, onde se lê 1.500 m², leia-se 2.500 m²", marked = (m: RequirementMatrix) => m.requirements.filter((r) => r.ambiguities.some((a) => a.includes(BLOCK))).map((r) => r.clause);
  it.each([
    `${FIX}.\nA certidão de falência deverá ter sido emitida nos últimos 30 dias.`, `${FIX}.\nAltera-se também a validade da CNDT para 30 dias.`, `${FIX}\nFica excluída a exigência de índices contábeis.`, `${FIX}\nOnde se lê 90 dias, leia-se 30 dias`,
    "ERRATA Nº 01 DO PREGÃO 90/2027\nSerá exigido também alvará sanitário vigente", `RETIFICAÇÃO DO EDITAL - CERTIDÃO MUNICIPAL TAMBÉM EXIGIDA\n${FIX}.`, "ERRATA - EXIGÊNCIA DE CERTIDÃO DE FALÊNCIA EMITIDA HÁ NO MÁXIMO UM MÊS",
    "Deixa de ser exigida a CNDT, permanecendo inalteradas as demais disposições.", "Permanecem inalteradas as demais cláusulas, exceto a exigência de atestado, que deverá comprovar execução em concreto.",
    "O item 16.1 passa a ter a seguinte redação: Para habilitação, o licitante deverá apresentar os documentos a seguir, todos emitidos nos últimos 30 dias, e alvará sanitário.", "16.1. Para habilitação, o licitante deverá apresentar os documentos a seguir, todos expedidos há no máximo 30 dias:",
    "Inclui-se no item 17.1: o licitante deverá apresentar também, para habilitar-se, alvará sanitário e licença ambiental.", "RETIFICAÇÃO\n17.1. A parcela de maior relevância passa a 2.500 m².", "No item 16.12, onde se lê 90 dias, leia-se 60 dias, aplicando-se o mesmo prazo ao CRF e à CNDT.",
    "QUADRO DE ALTERAÇÕES\nItem | Redação anterior | Nova redação\n16.7 | 1.500 m² | 2.500 m²\nFalência | 90 dias | 30 dias",
  ])("mudança que não dá para ligar a um só item segura a matriz inteira: %s", (text) => { expect(correctionBlocksAll(rectified(text))).toBe(true); });
  it.each([["Nos itens 16.7/16.12, ficam alterados o quantitativo para 2.500 m² e o prazo para 30 dias."], ["Ficam excluídos o item 16.7, bem como o 16.12."], ["No item 16.7 e no 16.12, as exigências passam a ser as do edital anterior."]])("todo item da lista é alcançado: %s", (text) => {
    const m = rectified(text); expect(marked(m)).toEqual(["16.7", "16.12"]); expect(correctionBlocksAll(m)).toBe(false);
  });
  it("página da retificação lida por imagem ou sem leitura segura tudo", () => {
    const of = (...extra: PageText[]) => matrixOf([base, ...extra], src("edital"), src("ret", "retificacao"));
    expect(correctionBlocksAll(of(page(`${FIX}.`, 1, { documentId: "ret" })))).toBe(false);
    expect(correctionBlocksAll(of(page(`${FIX}.`, 1, { documentId: "ret", state: "ocr", confidence: 80 })))).toBe(true); expect(correctionBlocksAll(of(page(`${FIX}.`, 1, { documentId: "ret" }), page("", 2, { documentId: "ret", state: "ilegivel" })))).toBe(true);
  });
  it("errata enviada com o tipo Edital é tratada como retificação", () => { expect(marked(matrixOf([base, after(`${FIX}.`)], src("edital"), src("ret")))).toEqual(["16.7"]); });
  it("trecho já conferido por uma pessoa não volta a segurar a matriz quando chega outra errata", () => {
    const pages = [base, after("Ficam alterados todos os prazos de validade das certidões.", "e1"), after(`${FIX}.`, "e2")], sources = [src("edital"), src("e1", "retificacao"), src("e2", "retificacao")];
    const first = extractMatrix(pages.slice(0, 2), sources.slice(0, 2)); expect(correctionBlocksAll(first)).toBe(true);
    const seen: RequirementMatrix = { ...first, reviewed: true, requirements: first.requirements.map((r) => ({ ...r, ambiguities: [] })) }, next = reconcileMatrix(seen, extractMatrix(pages, sources)).matrix;
    expect(correctionBlocksAll(next)).toBe(false); expect(marked(next)).toEqual(["16.7"]);
    expect(correctionBlocksAll(reconcileMatrix(next, extractMatrix([...pages, after("Fica alterada a validade das certidões.", "e3")], [...sources, src("e3", "retificacao")])).matrix)).toBe(true);
  });
  it.each([
    "8.1. Os documentos de habilitação serão exigidos do vencedor, incluindo alvará sanitário vigente expedido pela vigilância.", "8.1. A habilitação será verificada por meio do SICAF, devendo o licitante apresentar Autorização de Funcionamento da ANVISA.",
    "8.1. As certidões deverão estar válidas na data da sessão, devendo ser apresentada ainda licença ambiental de operação.", "8.1. As condições de habilitação deverão ser mantidas durante o contrato, com apresentação mensal de licença da Polícia Federal.",
    "8.1. A Administração poderá suprir documentos em sítios eletrônicos, exceto a licença da vigilância, que deverá ser apresentada.", "8.1. Empresas estrangeiras apresentarão documentos equivalentes, e todas deverão apresentar autorização de funcionamento.",
    "8.1. Todos os documentos deverão estar em nome da licitante, inclusive a certidão negativa de falência expedida nos últimos 60 dias.",
  ])("exigência dentro de frase de regra geral continua na lista: %s", (text) => { expect(habil(text).requirements).toHaveLength(1); });
  it("aceite que restringe e autorização entre as alíneas por natureza também ficam", () => {
    expect(habil("8.1. Atestado de capacidade técnica de pavimentação.\n8.2. Serão aceitos somente atestados de capacidade técnica registrados no CREA.").requirements.map((r) => r.clause)).toEqual(["8.1", "8.2"]);
    expect(habil("8.1. Habilitação jurídica, conforme a natureza do licitante:\na) empresário individual: registro público;\nb) sociedade: contrato social;\nc) empresa de vigilância: autorização de funcionamento da Polícia Federal.").requirements.map((r) => r.clause)).toEqual(["8.1", "8.1 c"]);
  });
  it("outro certame ou item a menos nunca é republicação automática", () => {
    const full = `PREGÃO ELETRÔNICO Nº 90/2027\n${NOTICE}`; expect(readNoticeVersion([page(full)], [page(full)])).toBe("integral");
    expect(readNoticeVersion([page(full)], [page(full.replace("90/2027", "15/2027"))])).toBe("ambigua"); expect(readNoticeVersion([page(full)], [page(full.split("\n").filter((l) => !l.startsWith("16.12")).join("\n"))])).toBe("ambigua");
  });
  it.each([
    "O Município realizará licitação em sessão pública, nos termos da Lei nº 14.133, de 1º de abril de 2021.", "Limite para impugnação (3 dias úteis antes da abertura da sessão pública): 05/03/2027.", "Sessão pública conduzida pelo Pregoeiro designado pela Portaria nº 5, de 02/01/2027.",
    "Patrimônio líquido mínimo de 10% do valor estimado da contratação, equivalente a R$ 26.000,00.", "A garantia de proposta terá valor máximo de R$ 2.600,00.", "Lote I: valor total estimado de R$ 50.000,00.", "Republicação do objeto fracassado no Pregão Eletrônico nº 45/2026.", "Objeto: prestação de serviços de limpeza com dedicação exclusiva de mão de obra, em regime de empreitada por preço global.",
  ])("dado de outro contexto nunca preenche sozinho: %s", (text) => { expect(suggestSettings([page(text)]).filter((s) => s.sure)).toEqual([]); });
  it.each(["Composição do BDI | Administração central | 4,00%", "BDI - Lucro | 7,40%", "O BDI será limitado a 30,00%.", "BDI sem desoneração | 24,23% | com desoneração | 29,77%", "Desconto sobre o BDI de 5,00%", "ISS incluído no BDI | 3,00%"])("percentual que não é o BDI total pede conferência: %s", (text) => { expect(readSheetFacts([[page(text)]]).bdiPercent?.sure ?? false).toBe(false); });
  it("cronograma em blocos não é montado; subtotais e etapa-mãe não somam em dobro", () => {
    const of = (...l: string[]) => readSheetFacts([[page(l.join("\n"))]]).schedule;
    expect(of("Etapa | Mês 1 | Mês 2", "Terra | 100,00 | 100,00", "Piso | 50,00 | 50,00", "Etapa | Mês 3 | Mês 4", "Terra | 10,00 | 20,00", "Piso | 5,00 | 5,00")).toMatchObject({ rows: [], sure: false });
    expect(of("Item | Etapa | Mês 1 | Mês 2", "1 | Pavimentação | 300,00 | 300,00", "1.1 | Base | 100,00 | 100,00", "1.2 | Capa | 200,00 | 200,00")!.rows.map((r) => r.name)).toEqual(["Base", "Capa"]);
  });
  it("condição de outro documento não vira condição da proposta", () => {
    expect(readProposalTerms([page("Prazo de entrega: 10 dias úteis, prorrogável por mais 5 dias.")], true).deliveryDays).toBeUndefined(); expect(readProposalTerms([page("Garantia de execução do objeto do contrato, com vigência de 3 meses após o término.")], true).warrantyMonths).toBeUndefined();
    expect(readProposalTerms([page("Validade dos produtos: 180 dias.")]).validityDays).toBeUndefined(); expect(readProposalTerms([page("Validade da certidão: 180 dias.")], true).validityDays).toBeUndefined();
  });
  it("item e total que vêm depois do cronograma não se perdem em silêncio", () => {
    const head = ["Item", "Descrição", "Unidade", "Quantidade", "Preço unitário", "Valor total"], plan = [["Etapa", "Mês 1", "Mês 2"], ["Base", 5, 5]], total = (v: number) => ["", "TOTAL GERAL", "", "", "", v];
    const r = readItemTable([head, ["1", "Base", "m", 1, 10, 10], ...plan, ["2", "Capa", "m", 1, 20, 20], total(30)]); expect(r.items.map((i) => i.number)).toEqual(["1", "2"]); expect(r.declaredTotalCents).toBe(3000);
    const other = readItemTable([head, ["1", "Base", "m", 1, 10, 10], ...plan, total(60)]); expect(other.declaredTotalCents).toBeNull(); expect(other.notes.join()).toContain("não fecha com os itens");
  });

  it.each([
    "No item 16.5 e seguintes, fica alterado o prazo de emissão para 30 dias.", "No item 16.5 em diante, o prazo de emissão passa a ser de 30 dias.", "Nos itens 16.4 e ss., o prazo passa a 30 dias.", "No item 16.12 e os dois anteriores, onde se lê 90 dias, leia-se 30 dias.",
    "O Município torna pública a errata do edital, reduzindo de noventa para trinta dias a emissão da falência.", "Secretaria de Obras dispensa a visita", "a) No item 18.3, onde se lê 5 dias, leia-se 10 dias;\nb) o prazo de 90 dias vira 30 dias;",
    "No item 18.3, onde se lê 5 dias, leia-se 10 dias; o prazo de emissão das certidões passa a 30 dias;", "No item 18.3, onde se lê 5 dias, leia-se 10 dias\n- prazo de emissão das certidões: 30 dias",
  ])("errata com alcance aberto segura a matriz inteira: %s", (text) => { expect(correctionBlocksAll(rectified(text))).toBe(true); });
  it("nome do órgão, aviso de errata e item alheio reescrito que cita a habilitação", () => {
    expect(correctionBlocksAll(rectified(`PREFEITURA MUNICIPAL DE EXEMPLO\nSecretaria Municipal de Obras\nO Município torna pública a errata do edital:\n${FIX}.`))).toBe(false);
    const m = rectified("18.1. O prazo de recurso é de 3 dias, sendo dispensados os itens 16.7 e 16.12."); expect(correctionBlocksAll(m) || marked(m).length === 2).toBe(true);
  });
  it("edital-base trocado depois de errata geral já conferida: o item mudado volta a pedir conferência", () => {
    const e1 = after("Ficam alterados todos os prazos de validade das certidões.", "e1"), first = extractMatrix([base, e1], [src("edital"), src("e1", "retificacao")]), done: RequirementMatrix = { ...first, reviewed: true, requirements: first.requirements.map((r) => ({ ...r, ambiguities: [] })) };
    const other = page(NOTICE.replace("90 dias", "120 dias"), 1, { documentId: "novo" }), next = reconcileMatrix(done, extractMatrix([other, e1], [src("novo"), src("e1", "retificacao")])).matrix;
    expect(next.requirements.find((r) => r.clause === "16.12")!.ambiguities.join()).toContain("alcance geral");
  });
  it("arquivo que só aponta para o edital anterior não o substitui", () => { for (const x of ["(sem alteração)", "[...]"]) expect(readNoticeVersion([base], [page(NOTICE.replace(/^16\.7\..*$/m, `16.7. ${x}`))])).toBe("ambigua"); });
  it.each(["8.1. Todos os documentos deverão estar em nome da licitante, certidão federal, estadual e municipal, FGTS e CNDT.", "8.1. As certidões deverão estar válidas na data da sessão e ter sido emitidas nos últimos 30 dias.", "8.1. A habilitação será verificada mediante laudo técnico de segurança do estabelecimento.", "8.1. O licitante que não atender às exigências de laudo e amostra será inabilitado."])("lista ou prazo no fim da regra geral continua exigência: %s", (text) => { expect(habil(text).requirements.length).toBeGreaterThan(0); });
  it("prova de regularidade entre as alíneas por natureza é exigência à parte", () => {
    expect(habil("8.1. Habilitação jurídica, conforme a natureza do licitante:\na) empresário individual: registro público;\nb) sociedade: contrato social;\nc) empresa com sede em outro Estado: prova de regularidade com a Fazenda Municipal.").requirements.map((r) => r.clause)).toEqual(["8.1", "8.1 c"]);
  });
  it.each([
    "A sessão pública do dia 10/02/2027 foi cancelada.", "Audiência: sessão pública 05/01/2027", "Valor estimado mensal: R$ 20.000,00", "Valor estimado do contrato anterior: R$ 20.000,00", "Valor estimado da mão de obra: R$ 20.000,00", "O valor estimado do convênio que custeia a obra é de R$ 900.000,00", "Objeto: seguro de obras de arte. Planilha orçamentária.", "Objeto: licença de software de engenharia, em regime de empreitada por preço global.", "Republicação do\nPREGÃO Nº 12/2026",
  ])("sugestão de outro contexto não preenche: %s", (text) => { expect(suggestSettings([page(text)]).filter((s) => s.sure)).toEqual([]); });
  it("formas comuns de edital e de planilha preenchem", () => {
    const sure = (text: string) => suggestSettings([page(text)]).filter((s) => s.sure).map((s) => s.options[0].value);
    expect(sure("PREFEITURA MUNICIPAL DE EXEMPLO - PREGÃO ELETRÔNICO Nº 90/2027")).toEqual(["Pregão 90/2027"]); expect(sure("Início da sessão de disputa de preços: 10/03/2027")).toEqual(["2027-03-10"]); expect(sure("Valor máximo: R$ 260.000,00")).toEqual([26_000_000]);
    const facts = (...l: string[]) => readSheetFacts([[page(l.join("\n"))]]);
    expect(facts("Bonificação e Despesas Indiretas (BDI): 24,23%").bdiPercent!.sure).toBe(true); expect(facts("TAXA DE BDI ADOTADA: 24,23%").bdiPercent!.sure).toBe(true);
    expect(facts("Encargos sociais", "Horista 113,50% | Mensalista 70,20%")).toMatchObject({ chargesHourPercent: { sure: true, options: [{ value: "113.5" }] }, chargesMonthPercent: { sure: true } }); expect(facts("Encargos sociais", "GRUPO A", "Horista | 36,80%").chargesHourPercent!.sure).toBe(false);
    expect(readProposalTerms([page("Garantia mínima de 12 meses contra defeitos.")], true).warrantyMonths).toMatchObject({ sure: true });
  });
  it("prazo de amostra, de documentos ou de produto não é condição da proposta", () => {
    for (const t of ["Prazo para entrega da amostra: 5 dias.", "Prazo para entrega dos documentos de habilitação: 2 dias."]) expect(readProposalTerms([page(t)], true).deliveryDays).toBeUndefined();
    expect(readProposalTerms([page("Proposta comercial\nValidade do leite: 30 dias")]).validityDays).toBeUndefined(); expect(readProposalTerms([page("Validade da proposta: 60 (sessenta) dias.")]).validityDays).toMatchObject({ sure: true, options: [{ value: 60 }] });
  });
  it("etapa igual à soma das outras ou com nome de total nunca some como se fosse certo", () => {
    const of = (...l: string[]) => readSheetFacts([[page(l.join("\n"))]]).schedule!;
    expect(of("Etapa | Mês 1 | Mês 2", "Base | 10,00 | 10,00", "Capa | 20,00 | 20,00", "Drenagem | 30,00 | 30,00").sure).toBe(false); expect(of("Etapa | Mês 1 | Mês 2", "Base | 10,00 | 10,00", "Total de drenagem profunda | 25,00 | 20,00")).toMatchObject({ sure: false, rows: [{}, {}] });
  });
});
