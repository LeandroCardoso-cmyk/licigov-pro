/**
 * COGNITIVE-DOCUMENT-FIDELITY-01 (HF-R04-01) — contrato da MINUTA CONTRATUAL PROGRESSIVA produzida pelo copiloto redator
 * (`agente_contratacao`, Cognitive Task GENERATE_DOCUMENT) dentro da geração JÁ existente (`generateContractDocument`).
 *
 * Antes: o corpo da minuta era montado só com os apontamentos de evidência ("Considere: …") e a base legal; o clausulado que
 * a IA redigia ficava apenas no `reasoning` (metadados) e os fatos do contrato (valor, prazo, contratado) não chegavam à IA.
 *
 * Módulo PURO (sem I/O), no mesmo padrão do contrato da justificativa da contratação direta
 * (`directProcurementJustificationSuggestion.ts`): fatos autoritativos do contrato, instruções da tarefa, JSON Schema do
 * structured output, validação Zod fail-closed e composição DETERMINÍSTICA do conteúdo canônico. Separação explícita:
 *  - FATOS REGISTRADOS (cabeçalho do sistema, nunca reescrito pela IA; ausência ⇒ pendência, nunca zero/data fictícia);
 *  - CLÁUSULAS (texto contratual redigido pela IA, revisável; sem Markdown bruto, REASONING ou CONFIDENCE);
 *  - PENDÊNCIAS (o que falta informar);
 *  - FUNDAMENTAÇÃO DE REFERÊNCIA (citações recuperadas — não são cláusulas);
 *  - análise dos copilotos, evidências e raciocínio ⇒ METADADOS (fora do corpo).
 * Nada aqui decide, aprova, assina ou formaliza: a minuta é rascunho para revisão humana obrigatória.
 */
import { z } from "zod";
import { formatReais } from "./directProcurementJustificationSuggestion";
import { TARGETED_LEGAL_ACCURACY_RULES } from "./authoring/substantiveDraftingPolicy";

/** Fatos AUTORITATIVOS do contrato — a única fonte de fatos administrativos da minuta. */
export interface ContractDraftFacts {
  readonly contractNumber: string;
  readonly contractor: string;
  readonly object: string;
  /** Valor registrado (R$). `null` quando não registrado (o default 0 do cadastro NUNCA vira "R$ 0,00"). */
  readonly value: number | null;
  /** Prazo/vigência em TEXTO, como registrado ("30 dias"); não é convertido em datas. */
  readonly termText: string;
  /** Término da vigência REGISTRADO no monitoramento (AAAA-MM-DD), quando houver. */
  readonly endDate: string | null;
  readonly originLabel: string;
  /** Número do processo de origem resolvido no PRÓPRIO tenant (vazio quando avulso/externo/sem vínculo). */
  readonly originProcessNumber: string;
  readonly manager: string;
  readonly inspector: string;
  /** Status registrado do contrato (minuta, vigente…): informado como está, nunca presumido. */
  readonly status?: string;
}

export const ORIGIN_LABEL: Record<string, string> = {
  processo_licitatorio: "processo licitatório",
  contratacao_direta: "contratação direta",
  externo: "contrato externo importado (reconstrução assistida)",
  avulso: "contrato avulso (sem processo vinculado no sistema)",
  legado: "contrato vigente declarado (processo anterior, formalizado fora do sistema)",
};

/** Valor cadastrado como fato: positivo e finito; qualquer outro ⇒ ausente (nunca zero). */
export function registeredContractValue(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const CLAUSE_TITLE_MAX = 200;
const CLAUSE_TEXT_MAX = 8000;
/** Mínimo para uma minuta PROGRESSIVA utilizável (objeto, preço/pagamento, vigência, obrigações…): abaixo disso é recusada. */
export const CONTRACT_DRAFT_MIN_CLAUSES = 3;
const CLAUSE_TEXT_MIN = 20;

export const ContractDraftOutputSchema = z.object({
  clauses: z.array(z.object({
    title: z.string().trim().min(2).max(CLAUSE_TITLE_MAX),
    text: z.string().trim().min(CLAUSE_TEXT_MIN).max(CLAUSE_TEXT_MAX),
  }).strict()).min(CONTRACT_DRAFT_MIN_CLAUSES).max(40),
  pendingFacts: z.array(z.string().max(500)).max(40),
  rationale: z.string().max(2000),
}).strict();
export type ContractDraftOutput = z.infer<typeof ContractDraftOutputSchema>;

/** JSON Schema repassado ao provider (structured output) — o servidor revalida com Zod. */
export const CONTRACT_DRAFT_RESPONSE_SCHEMA: { name: string; schema: Record<string, unknown> } = {
  name: "contract_draft_clauses",
  schema: {
    type: "object",
    properties: {
      clauses: {
        type: "array",
        items: {
          type: "object",
          properties: { title: { type: "string" }, text: { type: "string" } },
          required: ["title", "text"],
        },
      },
      pendingFacts: { type: "array", items: { type: "string" } },
      rationale: { type: "string" },
    },
    required: ["clauses", "pendingFacts", "rationale"],
  },
};

export const CONTRACT_DRAFT_NOT_PRODUCED = "CONTRACT_DRAFT_NOT_PRODUCED";

export class ContractDraftContractError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Resposta da IA fora do formato da minuta: ${issues.slice(0, 3).join("; ")}`);
    this.name = "ContractDraftContractError";
  }
}

/** Rótulos de saída livre que nunca podem virar texto contratual (sinal de resposta fora do contrato). */
// Linear (sem flag `m` e sem `\s*` sobrepostos — auditoria P0: ReDoS com sequências de quebras de linha). Rótulos em CAIXA ALTA,
// como a IA os emite fora do contrato; "Conteúdo" em redação normal não recusa a minuta.
const META_LABEL_RE = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]*|\*\*)?(?:REASONING|CONFIDENCE|CONTE[ÚU]DO|SA[ÍI]DA ESTRUTURADA)\b/;

/**
 * Parse governado (JSON + Zod) — tolera só a cerca ```json…```. Cláusula com rótulo de metadados (REASONING/CONFIDENCE…)
 * ⇒ recusa (fail-closed): o raciocínio da IA nunca entra no corpo da minuta.
 */
export function parseContractDraftOutput(rawText: string): ContractDraftOutput {
  const trimmed = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let json: unknown;
  try {
    json = JSON.parse(trimmed);
  } catch {
    throw new ContractDraftContractError(["output não é JSON válido"]);
  }
  const parsed = ContractDraftOutputSchema.safeParse(json);
  if (!parsed.success) {
    throw new ContractDraftContractError(parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`));
  }
  const bad = parsed.data.clauses.findIndex((c) => META_LABEL_RE.test(c.text) || META_LABEL_RE.test(c.title));
  if (bad >= 0) throw new ContractDraftContractError([`clauses.${bad}: contém rótulo de metadados (raciocínio/confiança) em vez de texto contratual`]);
  return parsed.data;
}

const fmtDate = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};

/** Consulta CURTA de recuperação (sem instruções, que poluem a busca lexical). */
export function contractDraftRetrievalQuery(f: ContractDraftFacts): string {
  return `Minuta de contrato administrativo: ${f.object || "objeto não informado"}. Cláusulas necessárias do contrato (art. 92 da Lei 14.133/2021).`;
}

/** Bloco de FATOS REGISTRADOS (vai a todos os copilotos: o redator e os analistas usam os mesmos fatos). */
export function contractFactsBlock(f: ContractDraftFacts): string {
  return [
    "FATOS REGISTRADOS DO CONTRATO (únicos fatos administrativos disponíveis):",
    `- Contrato nº ${f.contractNumber}`,
    `- Origem: ${f.originLabel}${f.originProcessNumber ? ` — processo nº ${f.originProcessNumber}` : ""}`,
    `- Contratado(a): ${f.contractor.trim() || "NÃO REGISTRADO"}`,
    `- Objeto: ${f.object.trim() || "NÃO REGISTRADO"}`,
    `- Valor registrado: ${f.value !== null ? `${formatReais(f.value)} (valor cadastrado no contrato)` : "NÃO REGISTRADO"}`,
    `- Prazo/vigência informado (texto): ${f.termText.trim() || "NÃO REGISTRADO"}`,
    `- Datas de início e término da vigência: ${f.endDate ? `término registrado em ${fmtDate(f.endDate)}; início NÃO REGISTRADO` : "NÃO REGISTRADAS"}`,
    `- Gestor(a) do contrato: ${f.manager.trim() || "NÃO DESIGNADO"} · Fiscal: ${f.inspector.trim() || "NÃO DESIGNADO"}`,
    !f.status || f.status === "minuta"
      ? "- Situação: MINUTA (não assinada, não formalizada, sem parecer jurídico registrado para esta versão)."
      : `- Situação registrada do contrato: ${f.status}. Esta geração produz apenas uma minuta revisável; não altera o contrato nem registra assinatura, parecer ou formalização.`,
  ].join("\n");
}

/** Instruções do copiloto REDATOR (structured output). */
export function contractDraftInstructions(f: ContractDraftFacts): string {
  return [
    "TAREFA: redigir a MINUTA PROGRESSIVA do contrato (cláusulas contratuais prontas para revisão por servidor competente). Não é decisão, aprovação, assinatura nem parecer.",
    contractFactsBlock(f),
    "REGRAS:",
    "1. Produza em `clauses` as cláusulas necessárias conforme a natureza do instrumento (art. 92 da Lei 14.133/2021, quando aplicável): objeto, vinculação, regime de execução/forma de fornecimento, preço e condições de pagamento, reajuste, prazos e vigência, crédito orçamentário, obrigações das partes, fiscalização e gestão, garantia (se cabível), sanções, extinção, alterações e foro. Cada item: `title` curto (ex.: \"DO OBJETO\", sem numeração) e `text` com o texto contratual da cláusula, em português formal, sem Markdown.",
    "2. Use SOMENTE os fatos registrados acima. O valor do contrato, quando registrado, deve aparecer EXATAMENTE como registrado; o prazo informado deve ser reproduzido como texto, sem converter em datas.",
    "3. Fato necessário não registrado (qualificação das partes, CNPJ, endereço, dotação orçamentária, índice de reajuste, foro, datas, garantias, valor ausente): escreva [REVISAR: o que falta] no ponto do texto e liste o item em `pendingFacts`. NÃO invente nomes, números, valores, datas, documentos ou condições.",
    "4. Cite apenas dispositivos que constem do contexto normativo recuperado, com o diploma (ex.: \"art. 92 da Lei nº 14.133/2021\"). Não transcreva a íntegra de normas nem cole trechos recuperados como cláusula.",
    "5. Não afirme que o contrato foi assinado, aprovado, publicado, formalizado ou analisado pela assessoria jurídica. Não preencha assinaturas.",
    "6. `rationale`: 1 a 3 frases sobre como a minuta foi construída e o que depende de conferência (vai para a análise, não para o texto do contrato).",
    ...TARGETED_LEGAL_ACCURACY_RULES,
    "Responda SOMENTE com o JSON do schema.",
  ].join("\n");
}

/** Instruções dos copilotos ANALISTAS (texto livre, permanece como apoio à revisão — fora do corpo da minuta). */
export function contractAnalysisInstructions(f: ContractDraftFacts): string {
  return [
    "TAREFA: análise de APOIO à revisão da minuta deste contrato (riscos, lacunas e cláusulas que merecem atenção). Não redija o contrato inteiro e não emita parecer jurídico.",
    contractFactsBlock(f),
    "Use somente os fatos acima e o contexto normativo recuperado; aponte como pendência o que não estiver registrado.",
    ...TARGETED_LEGAL_ACCURACY_RULES,
  ].join("\n");
}

const ORDINALS = [
  "PRIMEIRA", "SEGUNDA", "TERCEIRA", "QUARTA", "QUINTA", "SEXTA", "SÉTIMA", "OITAVA", "NONA", "DÉCIMA",
  "DÉCIMA PRIMEIRA", "DÉCIMA SEGUNDA", "DÉCIMA TERCEIRA", "DÉCIMA QUARTA", "DÉCIMA QUINTA", "DÉCIMA SEXTA", "DÉCIMA SÉTIMA",
  "DÉCIMA OITAVA", "DÉCIMA NONA", "VIGÉSIMA",
];
export function clauseOrdinal(i: number): string {
  if (i < ORDINALS.length) return ORDINALS[i]!;
  if (i < 30) return `VIGÉSIMA ${ORDINALS[i - 20]}`;
  return `${i + 1}ª`;
}

/** Título normalizado: sem numeração própria da IA ("CLÁUSULA 1ª –"), sem marcadores Markdown, em caixa alta. */
export function normalizeClauseTitle(title: string): string {
  return title
    .replace(/[#*_`]+/g, "")
    .replace(/^\s*cl[áa]usula\s+[^\s–—:-]+(?:\s+[^\s–—:-]+)?\s*[–—:-]\s*/i, "")
    .replace(/^\s*\d+[ºª°.)]*\s*[–—:-]?\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleUpperCase("pt-BR");
}

/** Texto da cláusula sem Markdown estrutural (títulos/negrito/cercas) — o documento controla a estrutura. */
export function normalizeClauseText(text: string): string {
  return text
    .replace(/```[a-z]*\s*/gi, "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Pendência em UMA linha, sem marcadores estruturais (auditoria: quebra de linha injetava títulos falsos no corpo/PDF/DOCX). */
export function normalizePendingFact(p: string): string {
  return p.replace(/\s+/g, " ").replace(/^[\s#>*•-]+/, "").replace(/[*_`]+/g, "").trim();
}

/** Pendências derivadas dos FATOS (determinísticas): o que o cadastro não tem não é inventado pela composição. */
export function factPendencies(f: ContractDraftFacts): string[] {
  const out: string[] = [];
  if (!f.contractor.trim()) out.push("Contratado(a) não registrado(a) no contrato.");
  if (!f.object.trim()) out.push("Objeto não registrado no contrato.");
  if (f.value === null) out.push("Valor do contrato não registrado.");
  if (!f.termText.trim() && !f.endDate) out.push("Prazo/vigência não registrado.");
  else if (!f.endDate) out.push("Datas de início e término da vigência não registradas (o prazo informado é texto).");
  return out;
}

export interface ComposedContractDraft {
  readonly content: string;
  readonly clauseCount: number;
  readonly pendingFacts: readonly string[];
}

/**
 * Composição DETERMINÍSTICA do conteúdo canônico da minuta (o mesmo texto vai à versão do workspace e ao documento
 * oficial — visualização, PDF e DOCX leem essa versão). Os fatos registrados são do SISTEMA (não da IA).
 */
export function composeContractDraftContent(params: {
  title: string;
  facts: ContractDraftFacts;
  clauses: readonly { title: string; text: string }[];
  pendingFacts: readonly string[];
  legalBasis: readonly string[];
}): ComposedContractDraft {
  const f = params.facts;
  const pend = (what: string) => `[PENDENTE: ${what}]`;
  const vigencia = f.termText.trim()
    ? `${f.termText.trim()} (prazo informado no cadastro${f.endDate ? `; término registrado em ${fmtDate(f.endDate)}` : "; datas de início e término não registradas"})`
    : f.endDate ? `término registrado em ${fmtDate(f.endDate)}` : pend("prazo/vigência não registrado");
  const pendingFacts = [...new Set([...factPendencies(f), ...params.pendingFacts.map(normalizePendingFact).filter(Boolean)])];
  const lines = [
    `# ${params.title}`,
    "",
    "## Dados registrados do contrato",
    `- Contrato nº: ${f.contractNumber}`,
    `- Origem: ${f.originLabel}${f.originProcessNumber ? ` — processo nº ${f.originProcessNumber}` : ""}`,
    `- Contratado(a): ${f.contractor.trim() || pend("contratado(a) não registrado(a)")}`,
    `- Objeto: ${f.object.trim() || pend("objeto não registrado")}`,
    `- Valor: ${f.value !== null ? formatReais(f.value) : pend("valor não registrado")}`,
    `- Prazo/vigência: ${vigencia}`,
    "",
    "## Cláusulas",
  ];
  params.clauses.forEach((c, i) => {
    lines.push("", `### CLÁUSULA ${clauseOrdinal(i)} — ${normalizeClauseTitle(c.title) || "SEM TÍTULO"}`, "", normalizeClauseText(c.text));
  });
  if (pendingFacts.length > 0) {
    lines.push("", "## Pendências para completar a minuta", ...pendingFacts.map((p) => `- ${p}`));
  }
  if (params.legalBasis.length > 0) {
    lines.push("", "## Fundamentação de referência (evidência recuperada — conferir pertinência)", ...params.legalBasis.map((l) => `- ${l}`));
  }
  lines.push("", "> Minuta progressiva elaborada com apoio da IA a partir dos dados registrados do contrato. Rascunho revisável: não é contrato assinado, aprovado ou formalizado, nem parecer jurídico. Revisão obrigatória — nunca automática.");
  return { content: lines.join("\n"), clauseCount: params.clauses.length, pendingFacts };
}
