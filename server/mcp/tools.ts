/**
 * EXP-V21 B1–B3 — ferramentas do MCP Gateway (lista FECHADA).
 *
 * Cada ferramenta chama UMA ou mais procedures nomeadas, as mesmas da tela, com a identidade da pessoa. Não há ferramenta genérica, nem
 * SQL, arquivo, segredo ou Control Center. Nenhuma ferramenta emite, aprova, assina, habilita, julga, ratifica, ativa ou publica: essas
 * procedures não são importadas nem chamadas aqui (ver o teste estrutural `exp-v21-b-gateway-contract`).
 */
import { z } from "zod";
import type { TrpcContext } from "../_core/context";
import type { BusinessDomainCode } from "../domain/businessDomain";
import { DATA_NOTICE, paginate, safeText, taskVersion } from "../domain/mcp/output";
import type { McpScope } from "../domain/mcp/scopes";
import { calendarDateInSaoPaulo } from "../domain/licenseResolution";
import { judgmentRouter } from "../routers/bidJudgmentRouter";
import { contractWorkspaceRouter } from "../routers/contractWorkspaceRouter";
import { departmentOperationRouter } from "../routers/departmentOperationRouter";
import { departmentTasksRouter } from "../routers/departmentTasksRouter";
import { directProcurementRouter } from "../routers/directProcurementRouter";
import { operationRecordRouter } from "../routers/operationRecordRouter";
import { procurementProcessRouter } from "../routers/procurementProcessRouter";
import { taskRouter } from "../routers/taskRouter";
import { RATE_LIMITS, checkRateLimit } from "../services/rateLimiter";

/** Recusa explicável ao assistente (vira resultado com `isError`, não erro de protocolo). */
export class McpToolError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "McpToolError"; }
}

export interface ToolCall<A> {
  readonly args: A;
  readonly ctx: TrpcContext;
  readonly userId: number;
  readonly clientName: string;
  /** Escopos em vigor: ferramenta que mostra dado de outra área confere aqui antes. */
  readonly scopes: readonly McpScope[];
  /** Chave derivada, para procedures que têm idempotência própria. Só em ferramentas de escrita. */
  readonly innerKey: string;
}
export interface ToolOutput { readonly data: Record<string, unknown>; readonly objectRef?: string }

export interface McpTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly scope: McpScope;
  readonly write: boolean;
  /** Módulo contratado exigido quando a procedure chamada não faz a checagem por conta própria. */
  readonly licenseModule?: BusinessDomainCode;
  readonly input: z.ZodObject;
  readonly run: (call: ToolCall<Record<string, unknown>>) => Promise<ToolOutput>;
}

function tool<S extends z.ZodRawShape>(def: Omit<McpTool, "input" | "run"> & {
  input: z.ZodObject<S>; run: (call: ToolCall<z.infer<z.ZodObject<S>>>) => Promise<ToolOutput>;
}): McpTool {
  return { ...def, input: def.input as unknown as z.ZodObject, run: def.run as unknown as McpTool["run"] };
}

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use AAAA-MM-DD.");
const PAGE = { pagina: z.string().max(40).optional().describe("Valor de `proxima_pagina` da resposta anterior."), limite: z.number().int().min(1).max(50).default(20) };
const IDEMPOTENCY = { chave_idempotencia: z.string().trim().min(8).max(100).describe("Identificador único desta operação. Repita o MESMO valor ao tentar de novo; vale por 24 horas.") };
const TASK_STATUS = z.enum(["pendente", "em_andamento", "pausada", "atrasada", "aguardando_informacao", "concluida", "cancelada"]);
const PRIORITY = z.enum(["baixa", "media", "alta", "urgente"]);
const ID = z.string().trim().min(1).max(64);
/** As consolidações da plataforma leem até este número de registros por origem. */
const SOURCE_CAP = 200;

/** Dia no fuso da plataforma: o prazo é gravado como fim do dia em São Paulo, que em UTC já é o dia seguinte. */
const day = (d: Date | null | undefined): string | null => (d ? calendarDateInSaoPaulo(d) : null);
const matches = (needle: string | undefined, ...fields: Array<string | null | undefined>): boolean =>
  !needle || fields.some((f) => normalize(f ?? "").includes(normalize(needle)));
const normalize = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const provenance = (client: string): string => `Registrado por assistente conectado (${client}), a pedido da pessoa titular.`;
const notFound = (what: string): McpToolError => new McpToolError("NOT_FOUND", `${what} não encontrado neste órgão.`);

type TaskRow = Awaited<ReturnType<ReturnType<typeof departmentTasksRouter.createCaller>["list"]>>[number];
const taskView = (t: TaskRow) => ({
  id: t.id, titulo: safeText(t.title, 200), situacao: t.status, prioridade: t.priority, prazo: day(t.deadline), responsavel_id: t.assignedTo, versao: taskVersion(t),
});

// ─── B1: consulta ───────────────────────────────────────────────────────────

const buscarProcessos = tool({
  name: "buscar_processos", title: "Buscar processos", scope: "processos:ler", write: false,
  description: "Lista processos licitatórios, contratações diretas e registros acompanhados do órgão, com filtro por texto, origem e situação.",
  input: z.object({
    texto: z.string().trim().max(100).optional().describe("Parte do número ou do objeto."),
    origem: z.enum(["processo_licitatorio", "contratacao_direta", "registro"]).optional(), ...PAGE,
  }),
  async run({ args, ctx }) {
    const { rows } = await departmentOperationRouter.createCaller(ctx).monitoringPanel();
    const isCore = (o: string) => o === "processo_licitatorio" || o === "contratacao_direta";
    const filtered = rows
      .filter((r) => !args.origem || (args.origem === "registro" ? !isCore(r.origin) : r.origin === args.origem))
      .filter((r) => matches(args.texto, r.processNumber, r.object))
      .sort((a, b) => a.processNumber.localeCompare(b.processNumber, "pt-BR", { numeric: true }) || a.processId.localeCompare(b.processId));
    const page = paginate(filtered, [args.texto ?? "", args.origem ?? ""], args.pagina, args.limite);
    const capped = ["processo_licitatorio", "contratacao_direta"].some((o) => rows.filter((r) => r.origin === o).length >= SOURCE_CAP);
    return { data: {
      ...page,
      itens: page.itens.map((r) => ({
        id: r.processId, numero: safeText(r.processNumber, 60), objeto: safeText(r.object, 240), modalidade: r.modality || null, origem: r.origin, etapa: r.currentStage,
        evento: r.eventDate ?? null, minutas: r.documentProgress?.drafted ?? null, documentos_emitidos: r.documentProgress?.emitted ?? null,
      })),
      ...(capped ? { cobertura: `Parcial: a consolidação considera os ${SOURCE_CAP} registros mais recentes por origem.` } : {}),
    } };
  },
});

const consultarProcesso = tool({
  name: "consultar_processo", title: "Consultar processo", scope: "processos:ler", write: false,
  description: "Mostra etapa, situação, documentos (só tipo e situação, sem o texto) e últimos eventos de um processo licitatório ou contratação direta.",
  input: z.object({ id: ID, origem: z.enum(["processo_licitatorio", "contratacao_direta"]) }),
  async run({ args, ctx, scopes }) {
    if (args.origem === "contratacao_direta") {
      const r = await directProcurementRouter.createCaller(ctx).loadProcess({ workspaceId: args.id });
      if (!r.workspace) throw notFound("Processo");
      const w = r.workspace;
      return { objectRef: `direta:${w.id}`, data: {
        id: w.id, numero: safeText(w.processNumber, 60), objeto: safeText(w.object, 1000), tipo: w.procurementType, etapa: w.currentStage, situacao: w.status,
        base_legal: safeText(w.legalBasis, 200), propostas: r.proposals.length,
        ...(scopes.includes("contratos:ler") ? { contratos_vinculados: r.linkedContracts.map((c) => ({ id: c.id, numero: c.contractNumber, situacao: c.status })) } : {}),
        ultimos_eventos: lastEvents(r.timeline),
      } };
    }
    const r = await procurementProcessRouter.createCaller(ctx).loadProcess({ processId: args.id });
    if (!r.process) throw notFound("Processo");
    const p = r.process;
    const official = r.officialVersions as Record<string, unknown>;
    return { objectRef: `licitacao:${p.id}`, data: {
      id: p.id, numero: safeText(p.processNumber, 60), objeto: safeText(p.object, 1000), modalidade: p.modality || null, etapa: p.currentStage, situacao: p.status,
      itens: r.items.length,
      documentos: r.documents.map((d) => ({ tipo: d.kind, rascunho: true, possui_versao_emitida: official[d.kind] !== undefined })),
      ultimos_eventos: lastEvents(r.timeline),
    } };
  },
});

function lastEvents(timeline: ReadonlyArray<{ summary?: string; createdAt?: string }>) {
  return [...timeline].sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? ""))).slice(0, 5)
    .map((e) => ({ data: e.createdAt ?? null, resumo: safeText(e.summary, 200) }));
}

const listarPrazos = tool({
  name: "listar_prazos", title: "Listar prazos e eventos", scope: "processos:ler", write: false,
  description: "Eventos do calendário operacional do órgão em um período de até 92 dias (sessões, vencimentos, reuniões).",
  input: z.object({ de: DATE, ate: DATE, ...PAGE }),
  async run({ args, ctx }) {
    const span = Date.parse(args.ate) - Date.parse(args.de);
    if (!(span >= 0) || span > 92 * 86_400_000) throw new McpToolError("BAD_REQUEST", "Informe um período válido de até 92 dias.");
    const { events } = await departmentOperationRouter.createCaller(ctx).calendar({ from: args.de, to: args.ate });
    const sorted = [...events].sort((a, b) => a.eventDate.localeCompare(b.eventDate) || a.id.localeCompare(b.id));
    const page = paginate(sorted, [args.de, args.ate], args.pagina, args.limite);
    return { data: { ...page, itens: page.itens.map((e) => ({ data: e.eventDate, hora: e.eventTime || null, tipo: e.eventType, titulo: safeText(e.title, 200), referencia: e.referenceId || null })) } };
  },
});

const listarPendencias = tool({
  name: "listar_pendencias", title: "Listar pendências", scope: "processos:ler", write: false,
  description: "Caixa de entrada da pessoa conectada: pareceres, solicitações institucionais e registros aguardando providência.",
  input: z.object({}),
  async run({ ctx }) {
    const box = await departmentOperationRouter.createCaller(ctx).inbox();
    return { data: {
      pareceres: { total: box.legalOpinions.length, itens: box.legalOpinions.slice(0, 20).map((o) => ({ id: o.id, tipo: o.requestType, etapa: o.currentStage, prioridade: o.priority })) },
      solicitacoes: { total: box.institutionalRequests.length, itens: box.institutionalRequests.slice(0, 20).map((s) => ({ id: s.id, titulo: safeText(s.title, 200), prioridade: s.priority, situacao: s.status })) },
      registros: { total: box.records.length, itens: box.records.slice(0, 20).map((r) => ({ id: r.id, tipo: r.recordType, objeto: safeText(r.object, 200), data: r.eventDate || null })) },
    } };
  },
});

const resumoDepartamento = tool({
  name: "resumo_departamento", title: "Resumo do departamento", scope: "processos:ler", write: false,
  description: "Indicadores do departamento: processos ativos, contratos (inclui minutas) e vencimentos, pareceres e solicitações. Para tarefas, use `listar_tarefas`.",
  input: z.object({}),
  async run({ ctx }) {
    const { indicators: i } = await departmentOperationRouter.createCaller(ctx).indicators();
    return { data: {
      processos_ativos: i.activeProcesses, processos_concluidos: i.concludedProcesses, contratos_incluindo_minutas: i.activeContracts, contratos_a_vencer: i.contractsExpiring,
      pareceres_aguardando: i.legalOpinionsAwaiting, solicitacoes_pendentes: i.pendingRequests, registros_acompanhados: i.trackedRecords,
    } };
  },
});

const listarTarefas = tool({
  name: "listar_tarefas", title: "Listar tarefas", scope: "tarefas:ler", write: false,
  description: "Tarefas do departamento, com filtro por situação, prioridade, texto e só as da pessoa conectada. `versao` é exigida para atualizar.",
  input: z.object({ texto: z.string().trim().max(100).optional(), situacao: TASK_STATUS.optional(), prioridade: PRIORITY.optional(), somente_minhas: z.boolean().default(false), ...PAGE }),
  async run({ args, ctx, userId }) {
    const rows = await departmentTasksRouter.createCaller(ctx).list();
    const filtered = rows
      .filter((t) => (!args.situacao || t.status === args.situacao) && (!args.prioridade || t.priority === args.prioridade)
        && (!args.somente_minhas || t.assignedTo === userId) && matches(args.texto, t.title, t.description))
      .sort((a, b) => (a.deadline?.getTime() ?? Infinity) - (b.deadline?.getTime() ?? Infinity) || a.id - b.id);
    const page = paginate(filtered, [args.texto ?? "", args.situacao ?? "", args.prioridade ?? "", args.somente_minhas], args.pagina, args.limite);
    return { data: { ...page, itens: page.itens.map(taskView) } };
  },
});

async function loadTask(ctx: TrpcContext, id: number): Promise<TaskRow> {
  return taskRouter.createCaller(ctx).getById({ id }) as Promise<TaskRow>;
}

const consultarTarefa = tool({
  name: "consultar_tarefa", title: "Consultar tarefa", scope: "tarefas:ler", write: false,
  description: "Detalhe de uma tarefa com os comentários mais recentes.",
  input: z.object({ id: z.number().int().positive() }),
  async run({ args, ctx }) {
    const t = await loadTask(ctx, args.id);
    const comments = await departmentTasksRouter.createCaller(ctx).listComments({ taskId: args.id });
    return { objectRef: `tarefa:${t.id}`, data: {
      ...taskView(t), descricao: safeText(t.description, 1000),
      comentarios: comments.slice(-10).map((c) => ({ data: day(c.createdAt), autor_id: c.userId, texto: safeText(c.content, 400) })),
    } };
  },
});

// ─── B2: preparação ─────────────────────────────────────────────────────────

const criarTarefa = tool({
  name: "criar_tarefa", title: "Criar tarefa", scope: "tarefas:escrever", write: true, licenseModule: "gestao_departamento",
  description: "Cria uma tarefa no departamento em nome da pessoa conectada, que fica como responsável.",
  input: z.object({ ...IDEMPOTENCY, titulo: z.string().trim().min(1).max(200), descricao: z.string().trim().max(4000).optional(), prioridade: PRIORITY.default("media"), prazo: DATE.optional() }),
  async run({ args, ctx, clientName }) {
    const { taskId } = await departmentTasksRouter.createCaller(ctx).create({
      title: args.titulo, description: [args.descricao, provenance(clientName)].filter(Boolean).join("\n\n"), type: "geral", priority: args.prioridade, deadline: args.prazo,
    });
    // Releitura só para devolver a versão: a tarefa já existe, então uma falha aqui não pode parecer falha da criação.
    const created = await loadTask(ctx, taskId).catch(() => null);
    return { objectRef: `tarefa:${taskId}`, data: { tarefa: created ? taskView(created) : { id: taskId } } };
  },
});

/** Serializa, NESTE processo, a conferência e a gravação do mesmo alvo (tarefa ou documento). */
const locks = new Map<string, Promise<unknown>>();
async function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const previous = locks.get(id) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(fn);
  locks.set(id, current);
  try { return await current; } finally { if (locks.get(id) === current) locks.delete(id); }
}

const atualizarTarefa = tool({
  name: "atualizar_tarefa", title: "Atualizar tarefa", scope: "tarefas:escrever", write: true,
  description: "Altera situação, prioridade, prazo ou título de uma tarefa. Exige a `versao` lida antes; se a tarefa mudou desde então, a alteração é recusada.",
  input: z.object({
    ...IDEMPOTENCY, id: z.number().int().positive(), versao_esperada: z.string().regex(/^[0-9a-f]{16}$/),
    titulo: z.string().trim().min(1).max(200).optional(), situacao: TASK_STATUS.optional(), prioridade: PRIORITY.optional(), prazo: DATE.nullable().optional(),
  }),
  async run({ args, ctx }) {
    if ([args.titulo, args.situacao, args.prioridade, args.prazo].every((v) => v === undefined)) throw new McpToolError("BAD_REQUEST", "Informe o que deve mudar.");
    return withLock(`tarefa:${args.id}`, async () => {
      const before = await loadTask(ctx, args.id);
      if (taskVersion(before) !== args.versao_esperada) throw new McpToolError("CONFLICT", "A tarefa mudou desde a última leitura. Consulte de novo antes de atualizar.");
      await departmentTasksRouter.createCaller(ctx).update({ id: args.id, title: args.titulo, status: args.situacao, priority: args.prioridade, deadline: args.prazo });
      // Já gravou: falha na releitura não pode parecer falha da alteração.
      const after = await loadTask(ctx, args.id).catch(() => null);
      return { objectRef: `tarefa:${args.id}`, data: { tarefa: after ? taskView(after) : { id: args.id } } };
    });
  },
});

const comentarTarefa = tool({
  name: "comentar_tarefa", title: "Comentar tarefa", scope: "tarefas:escrever", write: true,
  description: "Acrescenta um comentário a uma tarefa.",
  input: z.object({ ...IDEMPOTENCY, id: z.number().int().positive(), texto: z.string().trim().min(1).max(2000) }),
  async run({ args, ctx, clientName }) {
    await departmentTasksRouter.createCaller(ctx).addComment({ taskId: args.id, content: `${args.texto}\n\n${provenance(clientName)}` });
    return { objectRef: `tarefa:${args.id}`, data: { comentario_registrado: true, tarefa_id: args.id } };
  },
});

const criarProcesso = tool({
  name: "criar_processo", title: "Abrir processo licitatório", scope: "processos:preparar", write: true,
  description: "Abre um processo licitatório na etapa inicial. Não gera documento nem pratica ato. Número já existente não é alterado.",
  input: z.object({ ...IDEMPOTENCY, numero: z.string().trim().min(1).max(60), objeto: z.string().trim().min(10).max(2000), modalidade: z.string().trim().max(60).optional(), setor_demandante: z.string().trim().max(200).optional() }),
  async run({ args, ctx }) {
    const r = await procurementProcessRouter.createCaller(ctx).createProcess({
      processNumber: args.numero, object: args.objeto, startOption: "criar_dfd", modality: args.modalidade, requestingUnit: args.setor_demandante,
    });
    return { objectRef: `licitacao:${r.process.id}`, data: { criado: r.created, processo: { id: r.process.id, numero: r.process.processNumber, etapa: r.process.currentStage } } };
  },
});

const prepararDocumento = tool({
  name: "preparar_documento", title: "Preparar rascunho de documento", scope: "processos:preparar", write: true,
  description: "Prepara o PRIMEIRO rascunho de DFD, ETP ou TR de um processo licitatório. Não substitui rascunho existente e não emite documento. ETP e TR usam a IA da plataforma. O texto precisa ser revisado por uma pessoa na plataforma.",
  input: z.object({ ...IDEMPOTENCY, processo_id: ID, tipo: z.enum(["dfd", "etp", "tr"]) }),
  // Um de cada vez por documento: dois pedidos juntos não geram (nem cobram) duas vezes.
  run: ({ args, ctx, userId, innerKey }) => withLock(`documento:${args.processo_id}:${args.tipo}`, async () => {
    const caller = procurementProcessRouter.createCaller(ctx);
    const loaded = await caller.loadProcess({ processId: args.processo_id });
    if (!loaded.process) throw notFound("Processo");
    if (loaded.documents.some((d) => d.kind === args.tipo)) {
      throw new McpToolError("CONFLICT", "Já existe rascunho deste documento. Abra-o na plataforma para revisar ou gerar de novo; o conteúdo existente não é substituído por aqui.");
    }
    if (args.tipo !== "dfd" && !checkRateLimit(`user:${userId}`, "documentGeneration").allowed) throw new McpToolError("TOO_MANY_REQUESTS", RATE_LIMITS.documentGeneration.message);
    const base = { processId: args.processo_id, subjectKind: "licitacao" as const, idempotencyKey: innerKey };
    const { document } = args.tipo === "dfd" ? await caller.generateDFD(base)
      : args.tipo === "etp" ? await caller.generateETP({ ...base, object: loaded.process.object })
        : await caller.generateTR({ ...base, object: loaded.process.object });
    return { objectRef: `licitacao:${args.processo_id}:${args.tipo}`, data: {
      tipo: args.tipo, situacao: "rascunho", caracteres: document.content.length, pontos_a_revisar: (document.content.match(/\[REVISAR/g) ?? []).length,
      orientacao: "Rascunho preparado. Abra o processo na plataforma para revisar; nenhum documento oficial foi emitido.",
    } };
  }),
});

// ─── Central de Julgamento: situação da verificação e minuta de diligência ──
// A Central precisa estar liberada para o órgão; a própria rota recusa quando não está.

const LICITANTE = z.string().regex(/^L\d{14}$/).describe("Valor de `licitante` devolvido por consultar_analise.");
const consultarAnalise = tool({
  name: "consultar_analise", title: "Consultar verificação de habilitação", scope: "processos:ler", write: false,
  description: "Mostra a situação da verificação dos licitantes na Central de Julgamento: contagem por resultado, pendências e páginas sem leitura. É apoio, não decisão. Não mostra o conteúdo dos documentos.",
  input: z.object({ processo_id: z.string().trim().min(1).max(20), licitante: LICITANTE.optional() }),
  async run({ args, ctx }) {
    const s = await judgmentRouter.createCaller(ctx).summary({ processId: args.processo_id });
    if (!s.exists) throw notFound("Central de Julgamento deste processo");
    const bidders = s.bidders.filter((b) => !args.licitante || b.key === args.licitante);
    if (args.licitante && bidders.length === 0) throw notFound("Licitante");
    return { objectRef: `julgamento:${args.processo_id}`, data: {
      aviso: s.notice, requisitos_conferidos_por_pessoa: s.matrixReviewed, edital_mudou_depois_da_matriz: s.matrixOutdated, paginas_do_edital_sem_leitura: s.noticeUnreadPages, documentos_do_edital_deixados_de_fora: s.noticeSkippedDocuments,
      licitantes: bidders.slice(0, 50).map((b) => ({
        licitante: b.key, nome: safeText(b.name, 200), resultados: b.results, sem_conferencia_de_pessoa: b.toConfirm, analises_desatualizadas: b.outdated, paginas_sem_leitura: b.unreadPages, documentos_sem_leitura_completa: b.pendingDocuments,
        total_de_pendencias: b.pendings.length, pendencias: b.pendings.slice(0, 50).map((x) => ({ codigo: x.code, titulo: safeText(x.title, 200), situacao: x.state })),
        pontos_na_proposta: b.proposalPoints, pontos_na_planilha: b.engineeringPoints,
      })), total_de_licitantes: bidders.length,
    } };
  },
});

const prepararDiligencia = tool({
  name: "preparar_diligencia", title: "Preparar minuta de diligência", scope: "processos:preparar", write: true,
  description: "Monta a PRIMEIRA minuta de diligência de um licitante com as pendências abertas na Central de Julgamento. Pendência de regularidade fiscal fica fora e vem listada na resposta, para uma pessoa decidir na plataforma. Não envia, não decide e não substitui minuta existente. O texto precisa ser revisado por uma pessoa na plataforma.",
  input: z.object({ ...IDEMPOTENCY, processo_id: z.string().trim().min(1).max(20), licitante: LICITANTE }),
  async run({ args, ctx }) {
    const central = judgmentRouter.createCaller(ctx);
    const { workspaceId } = await central.find({ processId: args.processo_id });
    if (!workspaceId) throw notFound("Central de Julgamento deste processo");
    if ((await central.bidder({ workspaceId, bidderKey: args.licitante })).drafts.some((d) => d.value.kind === "diligencia")) {
      throw new McpToolError("CONFLICT", "Já existe minuta de diligência deste licitante. Abra-a na plataforma; o conteúdo existente não é substituído por aqui.");
    }
    // Revisão zero: se outra pessoa criar a minuta neste instante, o servidor recusa em vez de sobrescrever.
    const { draft, fiscalHeld } = await central.generateDraft({ workspaceId, bidderKey: args.licitante, kind: "diligencia", codes: null, expectedRevision: 0, replaceEdited: false });
    return { objectRef: `julgamento:${args.processo_id}`, data: {
      situacao: "minuta", licitante: args.licitante, pendencias_incluidas: draft.pendingCodes,
      // A regra e o texto vêm da Central; aqui só se avisa o que ficou de fora.
      ...(fiscalHeld ? { pendencias_fiscais_fora: fiscalHeld.codes, aviso_regularidade_fiscal: safeText(fiscalHeld.note, 2500) } : {}),
      pontos_a_revisar: (draft.full.match(/\[REVISAR/g) ?? []).length,
      orientacao: `Minuta preparada.${fiscalHeld ? " Há pendência fiscal fora dela: informe isso a quem pediu." : ""} Abra a Central de Julgamento para revisar; nada foi enviado ao licitante.`,
    } };
  },
});

// ─── B3: contratos, contratações diretas e legados ──────────────────────────

const buscarContratos = tool({
  name: "buscar_contratos", title: "Buscar contratos", scope: "contratos:ler", write: false,
  description: "Lista contratos do órgão (inclusive os cadastrados de fora) por número, contratado, objeto ou situação.",
  input: z.object({ texto: z.string().trim().max(100).optional(), situacao: z.string().trim().max(30).optional(), ...PAGE }),
  async run({ args, ctx }) {
    const { contracts } = await contractWorkspaceRouter.createCaller(ctx).listContracts({ limit: 100 });
    const filtered = contracts.filter((c) => (!args.situacao || c.status === args.situacao) && matches(args.texto, c.contractNumber, c.contractor, c.object));
    const page = paginate(filtered, [args.texto ?? "", args.situacao ?? ""], args.pagina, args.limite);
    return { data: {
      ...page,
      itens: page.itens.map((c) => ({ id: c.id, numero: safeText(c.contractNumber, 60), contratado: safeText(c.contractor, 160), objeto: safeText(c.object, 240), valor: c.value > 0 ? c.value : null, situacao: c.status, origem: c.originType })),
      ...(contracts.length >= 100 ? { cobertura: "Parcial: considera os 100 contratos atualizados mais recentemente." } : {}),
    } };
  },
});

const consultarContrato = tool({
  name: "consultar_contrato", title: "Consultar contrato", scope: "contratos:ler", write: false,
  description: "Situação, vigência acompanhada, aditivos, apostilamentos e ocorrências de um contrato.",
  input: z.object({ id: ID }),
  async run({ args, ctx }) {
    const r = await contractWorkspaceRouter.createCaller(ctx).loadContract({ contractId: args.id });
    if (!r.workspace) throw notFound("Contrato");
    const w = r.workspace;
    return { objectRef: `contrato:${w.id}`, data: {
      id: w.id, numero: safeText(w.contractNumber, 60), contratado: safeText(w.contractor, 160), objeto: safeText(w.object, 1000), situacao: w.status, origem: w.originType,
      valor_cadastrado: w.value > 0 ? w.value : null, observacao_valor: "Valor do cadastro do contrato; aditivos e apostilamentos não o atualizam.",
      prazo: safeText(w.term, 200), fim_da_vigencia: r.expiration?.endDate ?? null,
      aditivos: r.addenda.length, apostilamentos: r.apostilles.length, ocorrencias: r.occurrences.length, ultimos_eventos: lastEvents(r.timeline),
    } };
  },
});

const buscarDiretas = tool({
  name: "buscar_contratacoes_diretas", title: "Buscar contratações diretas", scope: "contratos:ler", write: false,
  description: "Lista dispensas, inexigibilidades e credenciamentos do órgão.",
  input: z.object({ texto: z.string().trim().max(100).optional(), ...PAGE }),
  async run({ args, ctx }) {
    const { workspaces } = await directProcurementRouter.createCaller(ctx).listProcesses({ limit: 100 });
    const page = paginate(workspaces.filter((w) => matches(args.texto, w.processNumber, w.object)), [args.texto ?? ""], args.pagina, args.limite);
    return { data: {
      ...page,
      itens: page.itens.map((w) => ({ id: w.id, numero: safeText(w.processNumber, 60), objeto: safeText(w.object, 240), tipo: w.procurementType, etapa: w.currentStage, situacao: w.status })),
      ...(workspaces.length >= 100 ? { cobertura: "Parcial: considera as 100 contratações atualizadas mais recentemente." } : {}),
    } };
  },
});

const cadastrarMinuta = tool({
  name: "cadastrar_minuta_contrato", title: "Cadastrar minuta de contrato", scope: "contratos:preparar", write: true,
  description: "Cadastra um contrato na situação de minuta. Não ativa, não assina e não publica.",
  input: z.object({
    ...IDEMPOTENCY, numero: z.string().trim().min(1).max(60), contratado: z.string().trim().max(200).optional(), objeto: z.string().trim().max(2000).optional(),
    valor: z.number().nonnegative().max(1e12).optional().describe("Em reais."), prazo: z.string().trim().max(200).optional(),
  }),
  async run({ args, ctx, innerKey }) {
    const { workspace: w } = await contractWorkspaceRouter.createCaller(ctx).createManual({
      idempotencyKey: innerKey, contractNumber: args.numero, contractor: args.contratado, object: args.objeto, value: args.valor, term: args.prazo,
    });
    return { objectRef: `contrato:${w.id}`, data: { id: w.id, numero: w.contractNumber, situacao: w.status, orientacao: "Minuta cadastrada. A ativação é feita por pessoa autorizada, na plataforma." } };
  },
});

const registrarLegado = tool({
  name: "registrar_legado", title: "Registrar processo ou contrato legado", scope: "contratos:preparar", write: true,
  description: "Registra, só para acompanhamento, algo que nasceu fora da plataforma. A informação fica como declarada, não como verificada, e nenhum documento anterior é recriado.",
  input: z.object({
    ...IDEMPOTENCY, tipo: z.enum(["processo_licitatorio_legado", "contratacao_direta_legada", "contrato_externo", "aditivo_externo", "ata_externa", "parecer_externo"]),
    numero: z.string().trim().min(1).max(60), objeto: z.string().trim().min(1).max(2000), modalidade: z.string().trim().max(60).optional(),
    fim_da_vigencia: DATE.optional().describe("Só para contrato, aditivo ou ata."),
  }),
  async run({ args, ctx, clientName, innerKey }) {
    // O id do registro deriva da correlação: usar a chave desta operação impede um segundo registro se a gravação parar no meio e for repetida.
    const { record } = await operationRecordRouter.createCaller({ ...ctx, correlationId: innerKey.slice(0, 60) }).createRecord({
      recordType: args.tipo, origin: "externa", number: args.numero, object: args.objeto, modality: args.modalidade, expirationDate: args.fim_da_vigencia,
      notes: `Informação declarada, não verificada. ${provenance(clientName)}`,
    });
    return { objectRef: `registro:${record.id}`, data: { id: record.id, tipo: record.recordType, numero: record.number, situacao_da_informacao: "declarada" } };
  },
});

export const MCP_TOOLS: readonly McpTool[] = [
  buscarProcessos, consultarProcesso, listarPrazos, listarPendencias, resumoDepartamento, listarTarefas, consultarTarefa,
  criarTarefa, atualizarTarefa, comentarTarefa, criarProcesso, prepararDocumento, consultarAnalise, prepararDiligencia,
  buscarContratos, consultarContrato, buscarDiretas, cadastrarMinuta, registrarLegado,
];

export const findTool = (name: unknown): McpTool | undefined => MCP_TOOLS.find((t) => t.name === name);

/** Descrição pública da ferramenta no formato do protocolo. */
export function describeTool(t: McpTool): Record<string, unknown> {
  const { $schema: _schema, ...inputSchema } = z.toJSONSchema(t.input, { io: "input" }) as Record<string, unknown>;
  return {
    name: t.name, title: t.title, description: t.description, inputSchema,
    annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  };
}

export const withNotice = (data: Record<string, unknown>): Record<string, unknown> => ({ aviso: DATA_NOTICE, ...data });
