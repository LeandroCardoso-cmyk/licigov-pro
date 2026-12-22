/**
 * HOM20-COMP-01 — minuta progressiva com lacunas explícitas (motor documental compartilhado, modelo BLL versionado).
 *
 * Reproduz o bloqueio observado na HOM-20 (perfil institucional, políticas e parâmetros do TR ainda não informados ⇒ a composição
 * STRICT recusa com MISSING_REQUIRED) e prova o contrato novo:
 *  - STRICT continua o padrão (e é o modo da revalidação no hook de emissão);
 *  - PROGRESSIVE compõe a minuta com marcadores `[REVISAR: …]` capturados pelo gate UNRESOLVED_MARKERS, classificando
 *    valores ausentes × decisões pendentes × células de tabela ausentes; nenhuma alternativa condicional é escolhida;
 *  - itens, orçamento, ciclo de vida e resultado NUNCA são diferidos; tenant cruzado e tipo inválido seguem recusados;
 *  - determinismo (mesma entrada ⇒ mesmo hash) e nenhuma regressão no fluxo com dados completos.
 * Sem banco, sem rede, sem IA. Fixtures sintéticas.
 */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { composeTemplate } from "../../domain/institutionalTemplates/composer";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { BASE_SCENARIO, BLL_MODEL_DIR, bllCatalog, bllComposeRequest, bllSources } from "../helpers/institutionalTemplatesBllHarness";
import { controlVariables2, isDeferrableGap } from "../../domain/institutionalTemplates/progressiveDraft";
import { evaluateCondition2 } from "../../domain/institutionalTemplates/conditionalDsl2";

const ast = JSON.parse(readFileSync(path.join(BLL_MODEL_DIR, "ast.json"), "utf8")) as TemplateAST2;
const GATE = /\[REVISAR:[^\]\n]*\]/g;   // mesmo padrão do hook de emissão (UNRESOLVED_MARKERS)

/** Estado da HOM-20: perfil institucional, políticas e parâmetros do TR ainda não informados; decisões do certame em aberto. */
const NOT_YET = bllCatalog.vars.filter((v) => v.source === "IDENTITY" || v.source === "POLICY" || v.source === "TR").map((v) => v.name);
const OPEN_DECISIONS = ["controle.utilizaSrp", "decisao.consorcio", "decisao.formaJulgamento", "decisao.instrumentoContratual", "decisao.subcontratacao", "decisao.tratamentoDadosPessoais", "julgamento.modoDisputa"];
const ITEMS = [
  { item: "1", descricao: "Notebook — conforme TR", codigoCatalogacao: "", unidade: "UN", quantidade: 10 },
  { item: "2", descricao: "Monitor — conforme TR", codigoCatalogacao: "", unidade: "UN", quantidade: 15, regimeParticipacao: "Ampla participação" },
];
const SCENARIO = { ...BASE_SCENARIO, "processo.quadroItensContratacao": ITEMS };
const omit = [...NOT_YET, ...OPEN_DECISIONS];

const progressive = (over = {}, o: readonly string[] = omit) => composeTemplate(bllComposeRequest(ast, SCENARIO, { draftMode: "PROGRESSIVE", ...over }, o));

describe("HOM20-COMP-01 — minuta progressiva com lacunas explícitas", () => {
  it("reproduz o bloqueio: STRICT (padrão) recusa (célula do quadro de itens e valores obrigatórios ausentes)", () => {
    const strict = composeTemplate(bllComposeRequest(ast, SCENARIO, {}, omit));
    expect(strict.ok).toBe(false);
    if (strict.ok) return;
    expect(strict.issues.some((i) => i.code === "TABLE_ROWS_INVALID")).toBe(true);
    const noCell = composeTemplate(bllComposeRequest(ast, BASE_SCENARIO, {}, omit));
    expect(!noCell.ok && noCell.issues.some((i) => i.code === "MISSING_REQUIRED")).toBe(true);
    const explicit = composeTemplate(bllComposeRequest(ast, SCENARIO, { draftMode: "STRICT" }, omit));
    expect(explicit.ok).toBe(false);
  });

  it("PROGRESSIVE compõe a minuta; classifica valores ausentes × decisões pendentes × células; marcadores capturados pelo gate", () => {
    const r = progressive();
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 1200));
    const g = r.value.draftGaps!;
    expect(g).toBeTruthy();
    expect(g.missingValues).toContain("instituicao.autoridadeCompetenteNome");
    expect(g.missingValues).toContain("contratacao.prazoAssinaturaContrato");
    for (const d of ["controle.utilizaSrp", "decisao.formaJulgamento", "julgamento.modoDisputa"]) expect(g.pendingDecisions).toContain(d);
    // controle nunca aparece como "valor" ausente (não é preenchido por marcador; é decisão)
    for (const d of g.pendingDecisions) expect(g.missingValues).not.toContain(d);
    expect(g.missingTableCells).toContain("processo.quadroItensContratacao.regimeParticipacao");

    const text = r.value.content.text;
    const marks = text.match(GATE) ?? [];
    expect(marks.length).toBeGreaterThan(20);
    expect(text).toMatch(/\[REVISAR: [^\]]+ não informad[oa]\]/);
    expect(text).toMatch(/\[REVISAR: trecho condicionado a decisão pendente — [^\]]+; nenhuma alternativa foi escolhida\]/);
    // nada de "undefined"/"null"/placeholder cru vazando
    expect(text).not.toMatch(/\bundefined\b|\bnull\b|\{\{/);
    // itens preservados (a linha com célula ausente NÃO é descartada)
    expect(text).toMatch(/Notebook — conforme TR/);
    expect(text).toMatch(/Monitor — conforme TR/);
    // decisão do SRP pendente ⇒ nenhuma alternativa escolhida: nem o bloco de ata de registro de preços aparece como afirmado
    expect(text).not.toMatch(/ATA DE REGISTRO DE PREÇOS/);
  });

  it("é determinística (mesma entrada ⇒ mesmo texto e hash) e sela o texto com os marcadores", () => {
    const a = progressive();
    const b = progressive();
    if (!a.ok || !b.ok) throw new Error("composição falhou");
    expect(a.value.composedOutputHash).toBe(b.value.composedOutputHash);
    expect(a.value.content.text).toBe(b.value.content.text);
  });

  it("sem lacunas: PROGRESSIVE ≡ STRICT (mesmo hash, sem draftGaps) — nenhuma regressão no fluxo com dados completos", () => {
    const full = { ...SCENARIO, "processo.quadroItensContratacao": ITEMS.map((i) => ({ ...i, regimeParticipacao: "Ampla participação" })) };
    const s = composeTemplate(bllComposeRequest(ast, full));
    const p = composeTemplate(bllComposeRequest(ast, full, { draftMode: "PROGRESSIVE" }));
    if (!s.ok || !p.ok) throw new Error(JSON.stringify(!s.ok ? s.issues : !p.ok ? p.issues : []).slice(0, 800));
    expect(p.value.draftGaps).toBeUndefined();
    expect(p.value.composedOutputHash).toBe(s.value.composedOutputHash);
  });

  it("itens (fonte ITEMS) nunca são diferidos: sem quadro de itens a minuta é recusada", () => {
    const r = progressive({}, [...omit, "processo.quadroItensContratacao"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.code === "MISSING_REQUIRED")).toBe(true);
  });

  it("orçamento não concluído (valor e data-base ausentes, orçamento público) vira lacuna explícita — nunca zero, nunca 'sigiloso'", () => {
    const r = progressive({}, [...omit, "julgamento.valorEstimado", "julgamento.dataOrcamentoEstimado"]);
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    const g = r.value.draftGaps!;
    expect(g.missingValues).toEqual(expect.arrayContaining(["julgamento.valorEstimado", "julgamento.dataOrcamentoEstimado"]));
    const text = r.value.content.text;
    expect(text).toMatch(/\[REVISAR: [^\]]*(valor|orçamento)[^\]]*não informad[oa]\]/i);
    expect(text).not.toMatch(/R\$\s*0,00/);
    expect(text).not.toMatch(/sigilos/i);   // sigilo NÃO declarado não aparece como sigiloso
  });

  it("regime de participação ainda não definido (derivado escalar de itens) vira lacuna; o quadro de itens é preservado", () => {
    const r = progressive({}, [...omit, "julgamento.regimeParticipacao"]);
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    expect(r.value.draftGaps!.missingValues).toContain("julgamento.regimeParticipacao");
    expect(r.value.content.text).toMatch(/Notebook — conforme TR/);
  });

  it("sigilo indeciso + orçamento ausente: decisão pendente, nenhum ramo escolhido, nenhum valor exibido", () => {
    const r = progressive({}, [...omit, "controle.orcamentoSigilosoSimNao", "julgamento.valorEstimado"]);
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    expect(r.value.draftGaps!.pendingDecisions).toContain("controle.orcamentoSigilosoSimNao");
    expect(r.value.content.text).not.toMatch(/R\$\s*0,00|9\.876,54/);
  });

  it("tenant cruzado segue recusado no modo progressivo (CROSS_TENANT_REFERENCE)", () => {
    const sources = bllSources(SCENARIO, 975001, omit);
    const foreign = { ...sources, PROCESS: { ...sources.PROCESS!, organizationId: 999 } };
    const r = composeTemplate({ ...bllComposeRequest(ast, SCENARIO, { draftMode: "PROGRESSIVE" }, omit), sources: foreign });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.code === "CROSS_TENANT_REFERENCE")).toBe(true);
  });

  it("valor de tipo inválido segue recusado no modo progressivo (não vira lacuna)", () => {
    const r = composeTemplate(bllComposeRequest(ast, { ...SCENARIO, "julgamento.valorEstimado": "abc" }, { draftMode: "PROGRESSIVE" }, omit));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => /VALUE_TYPE_INVALID|TABLE_ROWS_INVALID/.test(i.code))).toBe(true);
  });

  it("orçamento sigiloso com decisão pendente não vaza o valor estimado", () => {
    const r = progressive({}, [...omit, "controle.orcamentoSigilosoSimNao"]);
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    expect(r.value.draftGaps!.pendingDecisions).toContain("controle.orcamentoSigilosoSimNao");
    expect(r.value.content.text).not.toMatch(/9\.876,54/);
  });
});

describe("DOC-MODELS §4 — remissão (xref) na minuta progressiva: tolerância SÓ para alvo suprimido por decisão pendente", () => {
  const para = (anchor: string, text: string) => ({ t: "paragraph", numbered: true, anchor, inline: [{ t: "text", v: text }] });
  const xrefPara = (target: string) => ({ t: "paragraph", inline: [{ t: "text", v: "Ver item " }, { t: "xref", target }, { t: "text", v: "." }] });
  const withAppendix = (nodes: unknown[]): TemplateAST2 => ({ ...ast, root: [...ast.root, { t: "section", key: "secaoTesteXref", numbering: "auto", title: [{ t: "text", v: "Teste" }], children: nodes }] } as unknown as TemplateAST2);

  it("alvo dentro de trecho suprimido por decisão PENDENTE ⇒ marcador de remissão pendente (composição segue)", () => {
    const a = withAppendix([
      { t: "conditional", when: { op: "eq", var: "decisao.subcontratacao", value: "admite" }, then: [para("ancoraPendente", "Subcontratação sintética.")] },
      xrefPara("ancoraPendente"),
    ]);
    const r = composeTemplate(bllComposeRequest(a, SCENARIO, { draftMode: "PROGRESSIVE" }, omit));
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    expect(r.value.content.text).toMatch(/Ver item \[REVISAR:[^\]]+\]\./);
  });

  it("alvo excluído por condição DECIDIDA (falsa) ⇒ XREF_TARGET_NOT_RENDERED, mesmo havendo outras decisões pendentes (antes: tolerado)", () => {
    const a = withAppendix([
      { t: "conditional", when: { op: "eq", var: "decisao.subcontratacao", value: "admite" }, then: [para("ancoraPendente", "Subcontratação sintética.")] },
      { t: "conditional", when: { op: "eq", var: "controle.utilizaSrp", value: true }, then: [para("ancoraExcluida", "Bloco SRP sintético.")] },
      xrefPara("ancoraExcluida"),
    ]);
    const decidedSrp = omit.filter((v) => v !== "controle.utilizaSrp");
    const r = composeTemplate(bllComposeRequest(a, { ...SCENARIO, "controle.utilizaSrp": false }, { draftMode: "PROGRESSIVE" }, decidedSrp));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.map((i) => i.code)).toContain("XREF_TARGET_NOT_RENDERED");
    expect(r.issues.find((i) => i.code === "XREF_TARGET_NOT_RENDERED")!.path).toBe("xref.ancoraExcluida");
  });
});

describe("DOC-MODELS §4 — requiredWhen na minuta progressiva (reclassificação com evidência)", () => {
  it("catálogo BLL: nenhuma condição é verdadeira com fatos ausentes, e toda variável condicional é lacuna diferível ou decisão (controle)", () => {
    const controls = controlVariables2(ast, bllCatalog);
    const conditional = bllCatalog.vars.filter((v) => v.requiredWhen);
    expect(conditional.length).toBeGreaterThan(0);
    for (const v of conditional) {
      expect(evaluateCondition2(v.requiredWhen!, {}).result).toBe(false);
      // exigência só POTENCIAL (condição sobre decisão pendente) nunca bloqueia: vira lacuna ([REVISAR]) ou decisão pendente;
      // só tipos indispensáveis (itens, ciclo de vida, resultado, documento de referência) continuam estritos, por política.
      expect(isDeferrableGap(v, controls) || controls.has(v.name)).toBe(true);
    }
  });
});
