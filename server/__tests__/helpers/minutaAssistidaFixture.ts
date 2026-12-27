/**
 * LICIGOV-FAST MINUTA ASSISTIDA 01 — fixture SINTÉTICA comum às fatias e matriz CONGELADA antes de qualquer alteração de comportamento.
 * Nenhum dado de órgão, pessoa ou fornecedor real. Evidência produzida com ela: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 *
 * `ELIGIBLE_BLOCKS` é o denominador do gate de produto do cenário B (redução ≥ 50% dos blocos narrativos elegíveis sem conteúdo): mudar a lista
 * depois da medição da base invalida a comparação. Ficam fora dela, de propósito, os campos que exigem fato, ato, preço ou decisão que o ofício
 * não traz (situação atual, justificativa da escolha entre alternativas, conclusão, parcelamento, normas técnicas, habilitação, orçamento).
 */
import { createHash } from "crypto";
import { Document, Packer, Paragraph } from "docx";
import PDFDocument from "pdfkit";
import { importSessions } from "../../../drizzle/schema";
import { getDb } from "../../db/connection";
import { getImportSession } from "../../services/fileIngestionService";
import { enqueueImport } from "../../services/importQueueService";

export const ASSISTED_KINDS = ["dfd", "etp", "pesquisa_precos", "tr", "edital"] as const;
export type AssistedKind = (typeof ASSISTED_KINDS)[number];

export const UNIT = "Secretaria Fictícia de Administração";
export const QUANTITY = "120 resmas de papel A4 75 g/m² e 300 canetas esferográficas azuis";
export const MEMORY = "consumo médio sintético de 10 resmas e 25 canetas por mês, multiplicado por 12 meses";
export const DELIVERY_PLACE = "Almoxarifado Central Fictício";
export const DELIVERY_FORM = "entrega única";
export const DELIVERY_TERM = "15 dias";
export const PERSON = "Pessoa Fictícia de Teste";
export const PERSON_ROLE = "Chefe do Setor Fictício de Materiais";
export const CONTACT = "materiais@sintetico.exemplo.gov.br";
export const REASON = "a reposição do estoque e a continuidade do expediente administrativo";
export const MATERIAL = "O material deve ser novo, sem uso anterior, e entregue na embalagem original do fabricante";

/** Cenário B: ofício sintético. NÃO traz LOA/LDO, dotação, cotação, consulta, número de pregão nem decisão de autoridade. */
export const OFICIO_LINES: readonly string[] = [
  "Ofício nº 45/2027 (documento sintético de teste)",
  `Unidade solicitante: ${UNIT}`,
  `Solicitamos a aquisição de ${QUANTITY}.`,
  `A aquisição tem por finalidade ${REASON}.`,
  `A quantidade foi calculada pelo ${MEMORY}.`,
  `O fornecimento será em ${DELIVERY_FORM}, no prazo de ${DELIVERY_TERM}, no ${DELIVERY_PLACE}.`,
  `${MATERIAL}.`,
  PERSON, PERSON_ROLE, `Contato: ${CONTACT}`,
];

export const oficioDocx = (extra: readonly string[] = [], lines: readonly string[] = OFICIO_LINES): Promise<Buffer> =>
  Packer.toBuffer(new Document({ sections: [{ children: [...lines, ...extra].map((t) => new Paragraph(t)) }] }));
export const oficioPdf = (extra: readonly string[] = [], lines: readonly string[] = OFICIO_LINES): Promise<Buffer> => new Promise((resolve, reject) => {
  const pdf = new PDFDocument({ size: "A4", margin: 50 });
  const chunks: Buffer[] = [];
  pdf.on("data", (c: Buffer) => chunks.push(c)).on("end", () => resolve(Buffer.concat(chunks))).on("error", reject);
  for (const t of [...lines, ...extra]) pdf.text(t).moveDown(0.5);
  pdf.end();
});

const MIME = { docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pdf: "application/pdf" } as const;
/** Importa o ofício pelo worker de ingestão REAL (storage em memória fornecido pela suíte). */
export async function ingestOficio(p: { org: number; userId: number; processId: string; bytes: Buffer; format: keyof typeof MIME; stored: Map<string, Buffer>; key: string; importType?: string }): Promise<void> {
  const storageKey = `imports/${p.org}/${p.key}.${p.format}`;
  p.stored.set(storageKey, p.bytes);
  const [s] = await (await getDb())!.insert(importSessions).values({
    organizationId: p.org, uploadedBy: p.userId, sourceFileId: storageKey, sourceFileName: `oficio-sintetico.${p.format}`, sourceMimeType: MIME[p.format], sourceSize: p.bytes.length,
    checksum: createHash("sha256").update(p.bytes).digest("hex"), procurementProcessId: p.processId, importType: p.importType ?? "document_dfd", parserType: "auto",
    status: "uploaded", stage: "file_stored", correlationId: p.key,
  }).$returningId();
  if (enqueueImport(s.id, p.org, storageKey, { correlationId: p.key }) === null) throw new Error("importação não enfileirada");
  for (let i = 0; i < 200; i++) {
    const cur = await getImportSession(s.id, p.org);
    if (cur && ["awaiting_review", "failed"].includes(cur.status) && cur.stage !== "retry") return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("worker de ingestão não concluiu");
}

/** Fatos EXPLÍCITOS do ofício por documento: variável do catálogo → texto que a minuta precisa mostrar sem digitação. */
export const EXPLICIT_FACTS: Readonly<Record<AssistedKind, Readonly<Record<string, string>>>> = {
  dfd: {
    "processo.secretariaRequisitante": UNIT, "dfd.quantidadePreliminar": QUANTITY, "dfd.baseEstimativaQuantidade": MEMORY,
    "dfd.responsavelNome": PERSON, "dfd.responsavelCargo": PERSON_ROLE, "dfd.responsavelContato": CONTACT,
  },
  etp: { "processo.secretariaRequisitante": UNIT, "etp.memoriaCalculoQuantidades": MEMORY, "processo.quadroItensContratacao": QUANTITY },
  pesquisa_precos: { "processo.secretariaRequisitante": UNIT, "processo.quadroItensContratacao": QUANTITY },
  tr: {
    "processo.secretariaRequisitante": UNIT, "processo.quadroItensContratacao": QUANTITY, "contratacao.formaFornecimento": DELIVERY_FORM,
    "contratacao.prazoExecucao": DELIVERY_TERM, "contratacao.localEntrega": DELIVERY_PLACE,
  },
  edital: {
    "processo.secretariaRequisitante": UNIT, "processo.quadroItensContratacao": QUANTITY, "contratacao.formaFornecimento": DELIVERY_FORM,
    "contratacao.prazoExecucao": DELIVERY_TERM, "contratacao.localEntrega": DELIVERY_PLACE,
  },
};

/** Blocos narrativos ELEGÍVEIS (variável do catálogo ou trecho de IA do modelo). Congelado em 27/12/2026 sobre 60f51cea. */
export const ELIGIBLE_BLOCKS: Readonly<Record<AssistedKind, readonly string[]>> = {
  dfd: ["dfd.justificativaNecessidade", "dfd.interessePublico", "dfd.consequenciasNaoAtendimento"],
  etp: [
    "dfd.consequenciasNaoAtendimento", "etp.descricaoNecessidade", "etp.publicoAtendido", "etp.requisitosContratacao", "etp.resultadosPretendidos", "etp.descricaoSolucao",
    "etp.cicloVidaObjeto", "etp.criteriosSustentabilidade", "etp.impactosAmbientais", "etp.medidasMitigadoras", "etp.providenciasPrevias", "etp.mapaRiscos",
  ],
  pesquisa_precos: ["pesquisaPrecos.analiseEscalaLocal"],
  tr: [
    "etp.descricaoSolucao", "etp.cicloVidaObjeto", "etp.criteriosSustentabilidade", "tr.especificacaoTecnicaDetalhada", "tr.requisitosQualidadeDesempenho",
    "contratacao.obrigacoesEspecificasContratado", "contratacao.obrigacoesEspecificasContratante", "contratacao.rotinaFiscalizacao", "contratacao.criterioMedicao",
    "contratacao.documentosLiquidacao",
  ],
  edital: ["obrigacoes-especificas-contratado", "obrigacoes-especificas-contratante"],
};

export interface DraftMetrics {
  readonly marcadores: number; readonly fatos: number; readonly fatosRecuperados: number; readonly fatosFaltantes: readonly string[];
  readonly blocos: number; readonly blocosComConteudo: number; readonly blocosVazios: readonly string[];
  readonly lacunasUnicas: { readonly dadoAusente: number; readonly decisao: number; readonly celulas: number };
}
/**
 * `suggested`: chaves com sugestão na minuta (M1). O fato conta quando o texto aparece na minuta E a variável deixou de ser lacuna sem conteúdo (o
 * modelo do Edital já traz "15 (quinze) dias" em cláusula fixa); o bloco conta por valor resolvido ou sugestão registrada no M1.
 */
export function measureDraft(kind: AssistedKind, content: string, gaps: { missingValues?: readonly string[]; pendingDecisions?: readonly string[]; missingTableCells?: readonly string[] } | undefined, suggested: readonly string[]): DraftMetrics {
  const missing = new Set(gaps?.missingValues ?? []);
  const has = new Set(suggested.map((s) => s.replace(/^campo:/, "")));
  const facts = Object.entries(EXPLICIT_FACTS[kind]);
  const lost = facts.filter(([name, text]) => !content.includes(text) || (missing.has(name) && !has.has(name))).map(([name]) => name);
  const empty = ELIGIBLE_BLOCKS[kind].filter((b) => !has.has(b) && (missing.has(b) || content.includes(`narrativa "${b}" pendente`)));
  return {
    marcadores: (content.match(/\[REVISAR/g) ?? []).length, fatos: facts.length, fatosRecuperados: facts.length - lost.length, fatosFaltantes: lost,
    blocos: ELIGIBLE_BLOCKS[kind].length, blocosComConteudo: ELIGIBLE_BLOCKS[kind].length - empty.length, blocosVazios: empty,
    lacunasUnicas: { dadoAusente: missing.size, decisao: gaps?.pendingDecisions?.length ?? 0, celulas: gaps?.missingTableCells?.length ?? 0 },
  };
}
