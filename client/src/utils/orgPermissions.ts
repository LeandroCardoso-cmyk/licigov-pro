/**
 * PR A.1 (refinamento de homologação) — Helper CENTRAL de permissões organizacionais no frontend.
 *
 * ESPELHA o RBAC do backend (`ORG_ROLE_RANK` em server/_core/trpc.ts) — é a fonte única para
 * decidir o que mostrar na UI (menu, rotas, ações). NÃO substitui a autorização do backend: toda
 * procedure de gestão continua protegida por `orgRoleProcedure("admin")` (fail-closed). O frontend
 * só decide EXPERIÊNCIA (ocultar/gatear), nunca segurança.
 *
 * Não duplicar estas regras em componentes — importar daqui.
 */

export type OrgRole = "owner" | "admin" | "manager" | "operator" | "viewer";

/** Idêntico ao ORG_ROLE_RANK do backend (server/_core/trpc.ts). */
export const ORG_ROLE_RANK: Record<OrgRole, number> = {
  viewer: 1,
  operator: 2,
  manager: 3,
  admin: 4,
  owner: 5,
};

/** true se `role` tem rank >= `minRole` (mesma comparação do backend). */
export function hasOrgRole(role: OrgRole | null | undefined, minRole: OrgRole): boolean {
  if (!role) return false;
  return ORG_ROLE_RANK[role] >= ORG_ROLE_RANK[minRole];
}

/**
 * Gestão de usuários (convidar/listar/alterar papel/ativar/desativar/remover) exige papel mínimo
 * `admin` — igual ao backend (todas essas procedures usam `orgRoleProcedure("admin")`). Ou seja:
 * apenas `admin` e `owner`. `manager`, `operator` e `viewer` NÃO têm acesso administrativo.
 */
export function canManageOrgUsers(role: OrgRole | null | undefined): boolean {
  return hasOrgRole(role, "admin");
}

/**
 * F1 (homologação H5) — Perfil institucional de Licitações (papéis, políticas, perfil da plataforma e padrões do órgão). ESPELHA o piso da
 * ação `govern` do backend (`TEMPLATE_ACTION_MIN_ROLE.govern = "manager"`, que grava pelo `institutionalTemplates.governed.*` e exige ainda a
 * membership REAL do órgão — SECURITY-02). Ou seja: `manager`, `admin` e `owner`. NÃO concede gestão de usuários nem a identidade
 * institucional/documental (`canManageOrgUsers`, admin+), que continuam separadas. Só experiência: o backend reautoriza cada escrita.
 */
export function canGovernLicitacoesProfile(role: OrgRole | null | undefined): boolean {
  return hasOrgRole(role, "manager");
}

/** Rota dedicada do Perfil de Licitações (a mesma tela de Configurações, sem exigir papel administrativo). */
export const LICITACOES_PROFILE_PATH = "/perfil-licitacoes";

/**
 * PROMPT 11 / Frente E — permissões de EXPERIÊNCIA do Processo Licitatório, espelhando os pisos reais do backend:
 *  - `canAuthor` (operator+): criar processo, editar/salvar documentos, elaborar por IA, itens/lotes, pesquisa, decidir item;
 *  - `canEmit` (manager+): emissão/promoção oficial e governança institucional (o serviço ainda exige membership real).
 * Visualizador (viewer) ⇒ somente leitura: consulta e exportação continuam disponíveis. Papel desconhecido ⇒ nada concedido.
 */
export interface ProcessPermissions { canAuthor: boolean; canEmit: boolean; readOnly: boolean }
export function processPermissions(role: OrgRole | null | undefined): ProcessPermissions {
  const canAuthor = hasOrgRole(role, "operator");
  return { canAuthor, canEmit: hasOrgRole(role, "manager"), readOnly: !canAuthor };
}

/** Texto único do modo somente leitura (mesma frase em todas as telas do processo). */
export const READ_ONLY_PROCESS_NOTICE = "Somente leitura — seu perfil permite consultar e exportar. Elaboração, edição e decisões são feitas por operadores.";
