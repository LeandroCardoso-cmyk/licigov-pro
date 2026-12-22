/**
 * PROMPT 14 — Cenário D — o Edital de Pregão Eletrônico (BLL) composto pelo MOTOR DOCUMENTAL COMPARTILHADO a partir do
 * modelo completo versionado (server/domain/institutionalTemplates/models/edital-pregao-eletronico-bll), com um processo
 * SINTÉTICO equivalente ao 004/2026 (notebook 10, monitor 15, mouse 30). Sem banco, sem rede, sem IA real; nenhum preço:
 * os valores estimados ficam AUSENTES (pesquisa demonstrativa não vira estimativa oficial).
 *
 * Prova a profundidade documental (cobertura de cláusulas) contra o gerador genérico de 14 seções. Com
 * P14_EVIDENCE_DIR definido, grava o Markdown, o DOCX e o PDF para inspeção visual (evidência do relatório).
 */
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { composeTemplate } from "../../domain/institutionalTemplates/composer";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { EDITAL_CANONICAL_SECTIONS } from "../../domain/authoring/authoringSchema";
import { buildInstitutionalModel, renderInstitutionalDOCX, renderInstitutionalPDF } from "../../services/documentConverter";
import { BASE_SCENARIO, BLL_MODEL_DIR, bllComposeRequest } from "../helpers/institutionalTemplatesBllHarness";

const ast = JSON.parse(readFileSync(path.join(BLL_MODEL_DIR, "ast.json"), "utf8")) as TemplateAST2;

const ITEMS = [
  { item: "1", descricao: "Notebook (computador portátil) — especificação conforme Termo de Referência", codigoCatalogacao: "", unidade: "UN", quantidade: 10, regimeParticipacao: "Ampla participação" },
  { item: "2", descricao: "Monitor de vídeo LED — especificação conforme Termo de Referência", codigoCatalogacao: "", unidade: "UN", quantidade: 15, regimeParticipacao: "Ampla participação" },
  { item: "3", descricao: "Mouse óptico USB — especificação conforme Termo de Referência", codigoCatalogacao: "", unidade: "UN", quantidade: 30, regimeParticipacao: "Exclusiva ME/EPP" },
];
const SCENARIO = {
  ...BASE_SCENARIO,
  "processo.objetoResumido": "Aquisição de equipamentos de informática (notebooks, monitores e mouses) — PROCESSO SINTÉTICO DE HOMOLOGAÇÃO",
  "processo.objetoCompleto": "Aquisição de equipamentos de informática — notebooks (10 unidades), monitores (15 unidades) e mouses (30 unidades) — conforme especificações do Termo de Referência (Anexo I). Processo SINTÉTICO, sem efeito institucional.",
  "processo.numeroPregao": "004/2026 (sintético)", "processo.numeroProcesso": "004/2026 (sintético)",
  "instituicao.municipioNome": "Município Sintético de Homologação", "instituicao.municipioSede": "Sede Sintética",
  "processo.quadroItensContratacao": ITEMS,
};
// Trechos de IA (aiSlots) NEUTROS: marcadores para redação humana — nenhum texto se apresenta como revisado.
const NARR = ["justificativa-art49-lc123", "justificativa-vedacao-consorcio", "justificativa-vedacao-subcontratacao", "obrigacoes-especificas-contratado", "obrigacoes-especificas-contratante", "finalidades-tratamento-dados"]
  .map((slotKey) => ({ organizationId: 975001, slotKey, executionId: `fixture_${slotKey}`, text: `[Trecho a ser redigido pelo servidor — ${slotKey}.]` }));

/** Matérias do padrão de qualidade do Owner (Prompt 14, Frente C) × título da cláusula no modelo. */
const COVERAGE: ReadonlyArray<[string, RegExp]> = [
  ["Objeto", /DO OBJETO/], ["Esclarecimentos e impugnações", /ESCLARECIMENTOS E DAS IMPUGNA/], ["Participação/impedimentos", /CONDIÇÕES DE PARTICIPAÇÃO/],
  ["ME/EPP", /MICROEMPRESAS/], ["Credenciamento/cadastramento", /CADASTRAMENTO NA PLATAFORMA/], ["Apresentação das propostas", /APRESENTAÇÃO DA PROPOSTA/],
  ["Sessão pública", /ABERTURA DA SESSÃO/], ["Modo de disputa e lances", /MODO DE DISPUTA E DA ETAPA DE LANCES/], ["Desempate", /DO DESEMPATE/],
  ["Negociação", /DA NEGOCIAÇÃO/], ["Julgamento/aceitabilidade", /JULGAMENTO DA PROPOSTA/], ["Habilitação", /DA HABILITAÇÃO/],
  ["Diligências", /DILIGÊNCIAS/], ["Recursos", /DOS RECURSOS/], ["Adjudicação e homologação", /ADJUDICAÇÃO E HOMOLOGAÇÃO/],
  ["Contratação", /DA CONTRATAÇÃO/], ["Entrega e recebimento", /ENTREGA E DO RECEBIMENTO/], ["Pagamento", /DO PAGAMENTO/],
  ["Reajuste", /DO REAJUSTE/], ["Obrigações", /OBRIGAÇÕES DAS PARTES/], ["Fiscalização", /FISCALIZAÇÃO DO CONTRATO/],
  ["Sanções", /INFRAÇÕES E DAS SANÇÕES/], ["Disposições finais", /DISPOSIÇÕES GERAIS/], ["Anexos", /DOS ANEXOS/],
];

describe("P14 Cenário D — Edital BLL composto pelo motor compartilhado (processo sintético 004/2026)", () => {
  const r = composeTemplate(bllComposeRequest(ast, SCENARIO, { aiNarratives: NARR }));

  it("compõe sem falha, com cobertura integral das matérias do padrão de qualidade", () => {
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 1500));
    const text = r.value.content.text;
    const missing = COVERAGE.filter(([, re]) => !re.test(text)).map(([k]) => k);
    expect(missing).toEqual([]);
    // Profundidade: muito acima das 14 seções resumidas do gerador genérico.
    const numberedClauses = text.split("\n").filter((l) => /^#{1,3}\s+\d+\.\s/.test(l) || /^\d+\.\d+(?:\.\d+)?\.?\s/.test(l)).length;
    expect(numberedClauses).toBeGreaterThan(EDITAL_CANONICAL_SECTIONS.length * 10);
    expect(text.split(/\s+/).length).toBeGreaterThan(10_000);
    // Itens: quantidade PREVISTA preservada; nenhum preço demonstrativo inventado no quadro.
    for (const q of ["10", "15", "30"]) expect(text).toMatch(new RegExp(`\\|\\s*${q}\\s*\\|`));
    // Anexos tratados separadamente (títulos próprios).
    for (const a of [/TERMO DE REFERÊNCIA/, /MODELO DE PROPOSTA/, /MODELO DE DECLARAÇÕES/, /MINUTA DE CONTRATO/]) expect(text).toMatch(a);
  });

  it("renderiza DOCX e PDF pelo pipeline institucional (minuta marcada); grava evidência com P14_EVIDENCE_DIR", async () => {
    if (!r.ok) throw new Error("composição falhou");
    const text = r.value.content.text;
    const model = buildInstitutionalModel(text, {
      organizationName: "Município Sintético de Homologação", documentTitle: "Edital — Pregão Eletrônico (BLL)", processNumber: "004/2026 (sintético)",
      object: SCENARIO["processo.objetoResumido"], statusLabel: "RASCUNHO", isDraft: true, version: 1,
      exportedAtLabel: "04/12/2026", draftMarking: "MINUTA — NÃO EMITIDA OFICIALMENTE",
      notices: ["Processo SINTÉTICO de homologação: dados de amostra; sem valores estimados (pesquisa demonstrativa não é estimativa oficial)."],
    });
    const docx = await renderInstitutionalDOCX(model);
    const pdf = await renderInstitutionalPDF(model);
    expect(docx.length).toBeGreaterThan(30_000);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const dir = process.env.P14_EVIDENCE_DIR;
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "edital-bll-sintetico.md"), text);
      writeFileSync(path.join(dir, "edital-bll-sintetico.docx"), docx);
      writeFileSync(path.join(dir, "edital-bll-sintetico.pdf"), pdf);
    }
  }, 120_000);
});
