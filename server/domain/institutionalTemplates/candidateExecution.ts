/**
 * Regras PURAS da EXECUÇÃO controlada do registro de candidato (Domain Layer, sem IO).
 *
 * 1. Guarda de execução INDEPENDENTE de variáveis de ambiente: `APP_ENV`/`NODE_ENV` são rótulos e podem estar errados; por isso TODA execução
 *    (qualquer ambiente) exige (a) a confirmação exata dos identificadores, (b) `--allow-production` e (c) o nome do banco esperado, conferido contra
 *    o banco efetivamente conectado. Os rótulos de ambiente nunca dispensam nenhuma delas.
 * 2. Atribuição: o ator registrado é o usuário AUTENTICADO (credencial do próprio sistema), nunca um id digitado; a autoridade declarada em arquivo
 *    é amarrada a esse usuário (um `decidedByUserId` divergente é recusado).
 */
import { decidedByMatchesRecorder } from "../institutionalDecision";

/** Autoridade declarada (forma estrutural idêntica à do ledger institucional; o domínio não importa serviços). */
export interface DeclaredAuthorityShape {
  readonly decidedByName: string;
  readonly decidedByRole: string;
  readonly decidedByUserId?: number | null;
  readonly decidedAt: string;
  readonly basisReference: string;
  readonly reason: string;
}

export type ExecutionRole = "viewer" | "operator" | "manager" | "admin" | "owner";
export const ROLE_RANK: Readonly<Record<ExecutionRole, number>> = Object.freeze({ viewer: 0, operator: 1, manager: 2, admin: 3, owner: 4 });
/** Piso técnico de papel para registrar (mesmo de `TEMPLATE_ACTION_MIN_ROLE.register`). */
export const EXECUTION_MIN_ROLE: ExecutionRole = "operator";
export const roleAtLeast = (role: string | null | undefined, min: ExecutionRole = EXECUTION_MIN_ROLE): boolean => role != null && role in ROLE_RANK && ROLE_RANK[role as ExecutionRole] >= ROLE_RANK[min];

export interface ExecutionGuardInput {
  readonly confirm: string | undefined;
  readonly confirmExpected: string;
  readonly allowProduction: boolean;
  readonly expectDatabase: string | undefined;
  /** Rótulos de ambiente — informativos; NUNCA relaxam uma guarda. */
  readonly appEnv?: string | undefined;
  readonly nodeEnv?: string | undefined;
}

/** Guardas que independem do banco. Devolve os motivos de recusa (vazio = pode seguir para a conferência do banco). */
export function executionGuardFailures(g: ExecutionGuardInput): readonly string[] {
  const out: string[] = [];
  if (g.confirm !== g.confirmExpected) out.push(`--confirm deve ser exatamente: ${g.confirmExpected}`);
  if (!g.allowProduction) out.push("RECUSADO: toda execução exige --allow-production (decisão humana explícita); APP_ENV/NODE_ENV são rótulos e nunca dispensam esta guarda");
  if (!g.expectDatabase || !/^[A-Za-z0-9_$-]{1,64}$/.test(g.expectDatabase)) out.push("--expect-database=<nome do banco> é obrigatório (o nome é conferido contra o banco realmente conectado)");
  return out;
}

export function databaseMatches(expected: string, actual: string | null | undefined): boolean {
  return !!actual && expected === actual;
}

/** Amarra a autoridade declarada ao usuário autenticado. `decidedByUserId` informado e diferente ⇒ recusa. */
export function bindAuthorityToExecutor(authority: Record<string, unknown>, authenticatedUserId: number): DeclaredAuthorityShape {
  for (const k of ["decidedByName", "decidedByRole", "decidedAt", "basisReference", "reason"]) {
    if (typeof authority[k] !== "string" || !(authority[k] as string).trim()) throw new Error(`authority-file: campo obrigatório ausente: ${k}`);
  }
  const declared = authority.decidedByUserId;
  // Mesma regra do ledger (`decidedByMatchesRecorder`, institutionalDecision.ts) — uma só definição do vínculo autoridade × executor.
  const bound = declared === undefined || declared === null || (typeof declared === "number" && decidedByMatchesRecorder(declared, authenticatedUserId));
  if (!bound) {
    throw new Error("authority-file: decidedByUserId difere do usuário autenticado (a autoridade declarada precisa ser a de quem executa)");
  }
  return { ...(authority as unknown as DeclaredAuthorityShape), decidedByUserId: authenticatedUserId };
}

/** Prefixo do correlationId de toda execução do registro de candidato (`cand-reg-<runId>`). */
export const CANDIDATE_CORRELATION_PREFIX = "cand-reg-";
/**
 * Capacidade de `correlation_id` (varchar(64)) nas tabelas que recebem o correlationId do registro — o ledger `institutional_decisions` (procedência)
 * grava o valor INTEGRAL; truncar mudaria a rastreabilidade. Conferido contra o schema em teste.
 */
export const CORRELATION_ID_MAX_LENGTH = 64;
export const CANDIDATE_RUN_ID_MAX_LENGTH = CORRELATION_ID_MAX_LENGTH - CANDIDATE_CORRELATION_PREFIX.length;

/**
 * correlationId EFETIVO da execução, validado ANTES de qualquer lock ou escrita (MODEL-PROVENANCE-INTEGRITY-01): identificador final acima da
 * capacidade do schema ⇒ recusa explícita (nunca truncamento silencioso — a procedência falharia depois de a revisão já existir).
 */
export function candidateCorrelationId(runId: string): string {
  if (!runId) throw new Error("--run-id vazio: o identificador da execução é obrigatório (nada foi alterado)");
  const id = `${CANDIDATE_CORRELATION_PREFIX}${runId}`;
  if (id.length > CORRELATION_ID_MAX_LENGTH) {
    throw new Error(`RECUSADO: --run-id com ${runId.length} caracteres gera correlationId de ${id.length} (máximo ${CORRELATION_ID_MAX_LENGTH}; --run-id até ${CANDIDATE_RUN_ID_MAX_LENGTH}). Nada foi alterado`);
  }
  return id;
}

export interface ExecutorCredentials { readonly email: string; readonly password: string }
/** Credenciais SÓ de variáveis de ambiente (nunca argv: não vão para histórico de shell nem lista de processos). */
export function executorCredentialsFromEnv(env: Readonly<Record<string, string | undefined>>): ExecutorCredentials {
  const email = env.CANDIDATE_EXECUTOR_EMAIL?.trim();
  const password = env.CANDIDATE_EXECUTOR_PASSWORD;
  if (!email || !password) throw new Error("autenticação do executor: defina CANDIDATE_EXECUTOR_EMAIL e CANDIDATE_EXECUTOR_PASSWORD (credenciais do próprio sistema; nunca por argumento)");
  return { email, password };
}
