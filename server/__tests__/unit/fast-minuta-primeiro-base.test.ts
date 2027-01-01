/** LICIGOV-FAST MINUTA PRIMEIRO — base comum: decisão pendente, processo sem itens e afirmação sem registro na minuta. */
import { describe, expect, it } from "vitest";
import type { Inline2 } from "../../domain/institutionalTemplates/ast2";
import { flattenInline } from "../../domain/institutionalTemplates/candidateDerivation";
import { guardUnprovenClaims, UNPROVEN_CLAIM_RULES, type ClaimValues } from "../../domain/institutionalTemplates/unprovenClaims";
import { withDraftFacts, type DraftFact } from "../../services/institutionalTemplates/draftFacts";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";

const paragraphs = (ast: unknown): Inline2[][] => {
  const out: Inline2[][] = [];
  JSON.stringify(ast, (_k, v) => { if (v && v.t === "paragraph") out.push(v.inline); return v; });
  return out;
};
const texts = (inline: readonly Inline2[]): string[] => inline.flatMap((x) => (x.t === "text" ? [x.v] : x.t === "strong" || x.t === "em" ? texts(x.v) : x.t === "when" ? texts(x.then) : []));
const all = MODEL_PACKAGES.flatMap((p) => paragraphs(p.ast));
const ruleOf = (start: string) => UNPROVEN_CLAIM_RULES.find((r) => r.paragraph.startsWith(start))!;
const render = (start: string, values: ClaimValues): string => {
  const rule = ruleOf(start);
  return flattenInline(guardUnprovenClaims(all.find((i) => flattenInline(i) === rule.paragraph)!, values));
};
const row = (documento: string, situacao = "Sem registro") => ({ documento, emissor: "Portal sintético", numeroVerificacao: "V-1", emissao: "2026-12-10", validade: "2027-01-10", situacao });
const quadro = (...rows: unknown[]) => ({ "cd.quadroHabilitacao": rows });

describe("afirmação sem registro", () => {
  it("toda regra aponta para parágrafo real de modelo e cada trecho existe uma única vez, inteiro, em um texto do parágrafo", () => {
    for (const rule of UNPROVEN_CLAIM_RULES) {
      const inline = all.find((i) => flattenInline(i) === rule.paragraph);
      expect(inline, rule.paragraph.slice(0, 80)).toBeDefined();
      for (const c of rule.claims) expect(texts(inline!).join("\u0000").split(c.claim)).toHaveLength(2);
    }
    expect(new Set(UNPROVEN_CLAIM_RULES.map((r) => r.paragraph)).size).toBe(UNPROVEN_CLAIM_RULES.length);
  });

  it("sem nenhum valor, cada trecho vira marcador que bloqueia a emissão; variáveis do parágrafo são preservadas", () => {
    for (const rule of UNPROVEN_CLAIM_RULES) {
      const out = render(rule.paragraph, {});
      for (const c of rule.claims) expect(out).not.toContain(c.claim);
      expect(out.match(/\[REVISAR: [^\]\n]+\]/g)).toHaveLength(rule.claims.length);
      expect(out.match(/\{\{[^}]+\}\}/g)).toEqual(rule.paragraph.match(/\{\{[^}]+\}\}/g));
    }
  });

  it("CEIS/CNEP: só o resultado registrado e sem impedimento mantém o texto; ocorrência, linha incompleta ou uma só consulta não bastam", () => {
    const claim = "Foram consultados o Cadastro";
    expect(render(claim, quadro(row("Consulta CEIS"), row("Consulta CNEP", "Nada consta")))).toContain("sem registro de sanção que impeça a contratação");
    for (const v of [quadro(row("Consulta CEIS")), quadro(row("Consulta CEIS"), row("Consulta CNEP", "Consta sanção vigente")), quadro(row("Consulta CEIS/CNEP", "Consta registro")), quadro({ ...row("Consulta CEIS/CNEP"), numeroVerificacao: undefined }), quadro({ ...row("Consulta CEIS/CNEP"), situacao: "" })])
      expect(render(claim, v)).not.toContain("Foram consultados");
    // a consulta comprovada não comprova as certidões
    expect(render(claim, quadro(row("Consulta CEIS/CNEP")))).toMatch(/Foram consultados.*; \[REVISAR: certidões/);
  });

  it("declaração, habilitação e fracionamento dependem do próprio registro", () => {
    expect(render("O contratado declarou", quadro(row("Certidão federal", "Regular")))).toContain("[REVISAR: declarações");
    expect(render("O contratado declarou", quadro(row("Declaração de inexistência de impedimentos do art. 14", "Apresentada"), row("Declaração de reserva de cargos", "Apresentada")))).toContain("O contratado declarou não incorrer");
    expect(render("O contratado declarou", quadro(row("Declaração do art. 14", "Não apresentada"), row("Declaração de reserva de cargos", "Recusada")))).not.toContain("O contratado declarou");
    expect(render("O contratado declarou", quadro(row("Declaração do art. 14", "Apresentada"), row("Declaração de reserva de cargos", "Apresentada")))).toContain("[REVISAR: declaração do contratado quanto às demais exigências legais");
    expect(render("O contratado comprovou", quadro(row("Consulta CEIS")))).toContain("[REVISAR: habilitação");     // consulta não é habilitação
    expect(render("O contratado comprovou", quadro(row("Certidão federal", "Vencida")))).toContain("[REVISAR: habilitação");
    expect(render("O contratado comprovou", quadro(row("Certidão federal", "Regular")))).toContain("O contratado comprovou");
    const v = (total: number) => ({ "cd.somatorioExercicio": 100, "cd.valorContratacao": 300, "cd.totalExercicioComContratacao": total, "normativo.limiteDispensaAplicavel": 500 });
    expect(render("Dispensa em razão", v(400))).toContain("Não houve fracionamento de despesa.");
    expect(render("Dispensa em razão", v(450))).not.toContain("Não houve fracionamento");                 // total não é a soma
    const edge = (total: number) => ({ ...v(total), "cd.valorContratacao": total - 100 });
    expect(render("Dispensa em razão", edge(499))).toContain("Não houve fracionamento de despesa.");
    expect(render("Dispensa em razão", edge(500))).not.toContain("Não houve fracionamento");               // igual ao limite não é inferior a ele
    expect(render("Dispensa em razão", v(501))).not.toContain("Não houve fracionamento");
    expect(render("Dispensa em razão", v(50))).not.toContain("Não houve fracionamento");
  });

  it("redação com palavra favorável e sentido contrário, documento vencido e registro de outra natureza não comprovam", () => {
    for (const s of ["Não regular", "Expirada", "Consta sanção vigente", "Sem registro de regularidade; consta suspensão", "Vigente a sanção"]) {
      expect(render("O contratado comprovou", quadro(row("Certidão federal", s)))).toContain("[REVISAR: habilitação");
      expect(render("Foram consultados o Cadastro", quadro(row("Consulta CEIS", s), row("Consulta CNEP")))).not.toContain("Foram consultados");
    }
    for (const s of ["Válida", "Regular e válida", "Positiva com efeitos de negativa", "Sem registro de sanção"]) expect(render("O contratado comprovou", quadro(row("Certidão federal", s)))).toContain("O contratado comprovou");
    expect(render("O contratado comprovou", quadro(row("Certidão federal", "Regular"), { ...row("CRF do FGTS", "Regular"), emissao: "2026-10-01", validade: "2026-11-01" }))).toContain("[REVISAR: habilitação");
    // uma consulta limpa não encobre outra do mesmo cadastro com ocorrência
    expect(render("Foram consultados o Cadastro", quadro(row("Consulta CEIS/CNEP"), row("Consulta CEIS filial", "Consta suspensão")))).not.toContain("Foram consultados");
    expect(render("Foram consultados o Cadastro", quadro(row("Declaração do contratado de que não consta no CEIS e no CNEP")))).not.toContain("Foram consultados");
    expect(render("Foram consultados o Cadastro", quadro(row("Consulta CEIS/CNEP"), { documento: "Consulta CEIS", situacao: "Consta suspensão" }))).not.toContain("Foram consultados");
    const art91 = "e emitidas as certidões de que trata o art. 91";
    const cndt = row("Certidão de débitos trabalhistas", "Negativa");
    expect(render("Foram consultados o Cadastro", quadro(row("CEIS — Cadastro Nacional de Empresas Inidôneas"), row("Declaração de ausência de impedimentos"), cndt))).not.toContain(art91);
    expect(render("Foram consultados o Cadastro", quadro(row("Certidão de inidoneidade", "Negativa"), row("Certidão de impedimento", "Negativa"), cndt))).toContain(art91);
  });

  it("aviso, proposta mais vantajosa e regularidade mantida dependem do registro", () => {
    const aviso = { "cd.dataAvisoDispensa": "2026-12-01", "cd.prazoAvisoDispensa": "3 dias úteis", "cd.valorContratacao": 100, "cd.contratadoDocumento": "11.111.111/0001-11" };
    const propostas = (...xs: [number, string][]) => ({ ...aviso, "cd.quadroPropostasRecebidas": xs.map(([valor, situacao]) => ({ valor, situacao, cnpj: valor === 100 ? "11111111000111" : "22222222000122" })) });
    expect(render("A contratação foi precedida", propostas([100, "Aceita"], [120, "Aceita"], [90, "Desclassificada"]))).toContain("tendo sido selecionada a mais vantajosa");
    expect(render("A contratação foi precedida", propostas([100, "Aceita"], [90, "Aceita"]))).toContain("[REVISAR: seleção da proposta");
    for (const other of ["Classificada", "Aceita com ressalvas", "Em análise"]) expect(render("A contratação foi precedida", propostas([100, "Aceita"], [80, other]))).toContain("[REVISAR: seleção da proposta");
    // o mesmo valor, em proposta de outro fornecedor, não é a proposta contratada
    expect(render("A contratação foi precedida", { ...propostas([100, "Aceita"]), "cd.contratadoDocumento": "33.333.333/0001-33" })).toContain("[REVISAR: seleção da proposta");
    expect(render("A contratação foi precedida", {})).not.toContain("foi precedida");
    const keep = "Mantém-se a comprovação";
    expect(render("Nos termos do art. 70, III", quadro(row("CRF do FGTS", "Regular"), row("Certidão da Seguridade Social", "Negativa")))).toContain(keep);
    expect(render("Nos termos do art. 70, III", quadro(row("CRF do FGTS", "Regular")))).not.toContain(keep);
    expect(render("Nos termos do art. 70, III", quadro(row("CRF do FGTS", "Não consta"), row("Certidão da Seguridade Social", "Sem registro")))).not.toContain(keep);
  });

  it("documento ausente, de outra natureza ou com linha contraditória não comprova", () => {
    for (const s of ["Não consta", "Sem registro", "Nada consta"]) {
      expect(render("O contratado declarou", quadro(row("Declaração de impedimentos do art. 14", s), row("Declaração de reserva de cargos", s), row("Declaração quanto às demais exigências legais", s)))).not.toMatch(/declarou|demais exigências legais aplicáveis/);
      expect(render("O contratado comprovou", quadro(row("CRF do FGTS", s)))).toContain("[REVISAR: habilitação");
    }
    const social = (...rows: unknown[]) => render("Nos termos do art. 70, III", quadro(row("CRF do FGTS", "Regular"), ...rows));
    expect(social(row("Comprovante de inscrição no CNPJ — Receita Federal", "Ativa"))).toContain("[REVISAR: regularidade");
    expect(social(row("Certidão de tributos federais", "Negativa"))).toContain("Mantém-se a comprovação");
    expect(social(row("Certidão de tributos federais", "Negativa"), row("Certidão de tributos federais — filial", "Positiva"))).toContain("[REVISAR: regularidade");
    const art91 = (labour: string) => render("Foram consultados o Cadastro", quadro(row("Certidão de inidoneidade", "Nada consta"), row("Certidão de impedimento", "Negativa"), row(labour, "Negativa")));
    expect(art91("CNDT")).toContain("e emitidas as certidões");
    expect(art91("Certidão de infrações trabalhistas")).not.toContain("e emitidas as certidões");
    expect(render("Dispensa em razão", { "cd.somatorioExercicio": -200, "cd.valorContratacao": 300, "cd.totalExercicioComContratacao": 100, "normativo.limiteDispensaAplicavel": 150 })).not.toContain("Não houve fracionamento");
  });

  it("Pesquisa de Preços: exame dos parâmetros, análise dos preços e pedidos só com o registro de cada um", () => {
    const parametros = ["I", "II", "III", "IV", "V"].map((inciso, i) => ({ inciso, parametro: `P${i}`, utilizado: i === 0, ...(i === 0 ? { fontesConsultadas: "Painel sintético" } : { motivoNaoUso: "motivo sintético" }) }));
    const params = (rows: unknown) => render("Foram examinados todos", { "pesquisaPrecos.quadroParametros": rows });
    expect(params(parametros)).toContain("Foram examinados todos os parâmetros");
    for (const rows of [parametros.slice(0, 4), [...parametros.slice(0, 4), { inciso: "V", utilizado: false }], [...parametros.slice(0, 4), parametros[0]]]) expect(params(rows)).toContain("[REVISAR: exame dos cinco parâmetros");
    const analysed = (...rows: unknown[]) => render("Análise crítica", { "pesquisaPrecos.quadroFontes": rows, "politica.criteriosAnaliseCriticaPrecos": "critério sintético" });
    expect(analysed({ item: "1", situacao: "válido" })).toContain("foram analisados criticamente");
    expect(analysed({ item: "1", situacao: "válido" }, { item: "2" })).toContain("[REVISAR: análise crítica");
    expect(render("Resultado. Foram consultados", { "pesquisaPrecos.numeroFornecedoresConsultados": 3, "pesquisaPrecos.numeroRespostas": 2 })).toContain("[REVISAR: juntada dos pedidos");
  });

  it("parágrafo que não é exatamente o do modelo fica intacto", () => {
    const edited: Inline2[] = [{ t: "text", v: "Foram consultados o CEIS e o CNEP em data informada pela pessoa." }];
    expect(guardUnprovenClaims(edited, {})).toBe(edited);
  });
});

describe("fato já registrado na minuta", () => {
  const catalog = {
    version: "t/1", vars: [
      { name: "etp.a", source: "PROCESS", path: "etp.a", type: "text" }, { name: "etp.b", source: "PROCESS", path: "etp.b", type: "text" },
      { name: "q.t", source: "PROCESS", path: "q.t", type: "table", columns: [{ key: "item", label: "Item", type: "string" }, { key: "inciso", label: "Inciso", type: "string" }] },
      { name: "etp.c", source: "PROCESS", path: "etp.c", type: "text", requiredWhen: { op: "eq", var: "decisao.tipo", value: "escopo" } }, { name: "decisao.tipo", source: "PROCESS", path: "decisoes.tipo", type: "string" },
      { name: "decisao.x", source: "PROCESS", path: "decisoes.x", type: "boolean" }, { name: "org.nome", source: "IDENTITY", path: "nome", type: "string" },
    ],
  } as never;
  const fact = (path: string, value: unknown, source = "PROCESS") => ({ source, path, value, origin: "Registro sintético" }) as DraftFact;
  const apply = (sources: object, facts: DraftFact[], requested = ["PROCESS", "IDENTITY"]) => withDraftFacts(7, catalog, sources as never, requested as never, facts);

  it("preenche só o ausente, com origem; o valor registrado prevalece e a fonte original não é alterada", () => {
    const original = { PROCESS: { organizationId: 7, data: { etp: { a: "registrado" } } } };
    const out = apply(original, [fact("etp.a", "outro"), fact("etp.b", "reaproveitado")]);
    expect(out.PROCESS!.data).toEqual({ etp: { a: "registrado", b: "reaproveitado" } });
    expect(out.PROCESS!.draftFacts!.map((f) => [f.variable, f.origin])).toEqual([["etp.b", "Registro sintético"]]);
    expect(original.PROCESS.data).toEqual({ etp: { a: "registrado" } });
  });
  it("quadro parcial mantém as linhas; quadro malformado não entra", () => {
    expect(apply({}, [fact("q.t", [{ item: "Papel" }])]).PROCESS!.data).toEqual({ q: { t: [{ item: "Papel" }] } });
    expect(apply({}, [fact("q.t", [{ item: { a: 1 } }]), fact("q.t", "x")])).toEqual({});
  });
  it("fato que não se aplica à configuração registrada ou que o modelo não alcança fica de fora", () => {
    const tipo = (t: string) => ({ PROCESS: { organizationId: 7, data: { decisoes: { tipo: t } } } });
    expect(apply(tipo("escopo"), [fact("etp.c", "x")]).PROCESS!.data).toMatchObject({ etp: { c: "x" } });
    expect(apply(tipo("continuo"), [fact("etp.c", "x")]).PROCESS!.draftFacts).toBeUndefined();
    expect(apply({}, [fact("etp.c", "x")])).toEqual({});
    expect(withDraftFacts(7, catalog, {}, ["PROCESS"], [fact("etp.a", "x")], new Set(["etp.b"]))).toEqual({});
  });
  it("nunca preenche decisão, identidade do órgão, caminho fora do modelo, tipo inválido nem fonte não pedida", () => {
    expect(apply({}, [fact("decisoes.x", true), fact("nome", "Outro órgão", "IDENTITY"), fact("etp.z", "x"), fact("etp.a", 12)])).toEqual({});
    expect(apply({}, [fact("etp.a", "x")], ["IDENTITY"])).toEqual({});
  });
});
