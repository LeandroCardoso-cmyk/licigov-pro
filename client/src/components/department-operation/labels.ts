/**
 * FASE 5 — Centro de Operações: rótulos e estilos compartilhados (pt-BR).
 *
 * V1 Visual Refinement: os status operacionais usam a linguagem CANÔNICA de tons
 * institucionais (statusStyles) — mesma semântica ⇒ mesma cor em todos os módulos —
 * preservando o anel sutil de destaque do Centro.
 */
import { statusTone } from "@/components/ui/statusStyles";
import { STAGE_LABELS as PROCESS_STAGE_LABELS } from "@/lib/processDocumentStatus";
import { STAGE_LABELS as DIRECT_STAGE_LABELS } from "@/components/direct-procurement/labels";
import { STAGE_LABELS as LEGAL_OPINION_STAGE_LABELS } from "@/components/legal-opinion/labels";

export const SITUATION_CLASSES: Record<string, string> = {
  verde: `${statusTone("success")} ring-green-500/20`,
  amarelo: `${statusTone("warning")} ring-amber-500/20`,
  azul: `${statusTone("info")} ring-blue-500/20`,
  vermelho: `${statusTone("danger")} ring-red-500/20`,
  cinza: `${statusTone("neutral")} ring-gray-500/20`,
};

export const SITUATION_LABELS: Record<string, string> = {
  verde: "Concluído", amarelo: "Em andamento", azul: "Evento futuro", vermelho: "Atrasado", cinza: "Não iniciado",
};

export const RECORD_TYPE_LABELS: Record<string, string> = {
  processo_licitatorio_legado: "Processo Licitatório Legado",
  contratacao_direta_legada: "Contratação Direta Legada",
  contrato_externo: "Contrato Externo",
  aditivo_externo: "Aditivo Externo",
  ata_externa: "Ata Externa",
  parecer_externo: "Parecer Externo",
  reuniao: "Reunião", evento: "Evento", tarefa: "Tarefa", outro: "Outro",
};

export const EVENT_TYPE_LABELS: Record<string, string> = {
  sessao_publica: "Sessão Pública", certame: "Certame", reuniao: "Reunião", audiencia: "Audiência",
  visita_tecnica: "Visita Técnica", assinatura: "Assinatura",
  vencimento_contrato: "Vencimento de Contrato", vencimento_aditivo: "Vencimento de Aditivo",
  vencimento_ata: "Vencimento de Ata", tarefa: "Tarefa", manual: "Evento",
};

export const EVENT_TYPE_CLASSES: Record<string, string> = {
  sessao_publica: "bg-indigo-100 dark:bg-indigo-900 text-indigo-800 dark:text-indigo-200", certame: "bg-indigo-100 dark:bg-indigo-900 text-indigo-800 dark:text-indigo-200",
  reuniao: "bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200", audiencia: "bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200", visita_tecnica: "bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200",
  assinatura: "bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200",
  vencimento_contrato: "bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300", vencimento_aditivo: "bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300", vencimento_ata: "bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300",
  tarefa: "bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-200", manual: "bg-muted text-foreground",
};

export const CHANNEL_LABELS: Record<string, string> = {
  pncp: "PNCP", orgao_oficial: "Órgão Oficial", diario_oficial: "Diário Oficial", portal: "Portal", jornal: "Jornal",
};

export function formatDate(value: string): string {
  if (!value) return "—";
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function todayIso(): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * OPERATIONAL-READINESS-02 (C3) — rótulo de domínio da ETAPA FORMAL por origem, reutilizando os mapas existentes de cada módulo
 * (nunca o código técnico cru: `NEW_PROCESS`, `NEW`, `LEGAL_OPINION`…). Registro operacional tem etapa em texto livre ⇒ exibida como está.
 */

const TECHNICAL_CODE = /^[A-Z][A-Z0-9_]+$/;
export function operationalStageLabel(origin: string, stage: string | null | undefined): string {
  if (!stage) return "—";
  const map = origin === "processo_licitatorio" ? PROCESS_STAGE_LABELS
    : origin === "contratacao_direta" ? DIRECT_STAGE_LABELS
    : origin === "parecer" ? LEGAL_OPINION_STAGE_LABELS : null;
  const label = map?.[stage];
  if (label) return label;
  // Código técnico sem rótulo conhecido: nunca exibido cru ao servidor público.
  return TECHNICAL_CODE.test(stage) ? "Etapa não identificada" : stage;
}

/** Progresso de ELABORAÇÃO documental (distinto do marco formal): "4 minutas elaboradas · nenhuma emitida". */
export function documentProgressLabel(p: { drafted: number; emitted: number } | undefined): string | null {
  if (!p || (p.drafted === 0 && p.emitted === 0)) return null;
  const d = p.drafted === 1 ? "1 minuta elaborada" : `${p.drafted} minutas elaboradas`;
  const e = p.emitted === 0 ? "nenhuma emitida" : p.emitted === 1 ? "1 documento emitido" : `${p.emitted} documentos emitidos`;
  return `${d} · ${e}`;
}

/** Situação geral com o marco formal ainda não iniciado mas com elaboração em curso: explicitado, sem alterar o estado. */
export function situationLabel(situation: string, progress: { drafted: number; emitted: number } | undefined): string {
  if (situation === "cinza" && progress && progress.drafted > 0) return "Em elaboração (sem marco formal)";
  return SITUATION_LABELS[situation] ?? situation;
}
