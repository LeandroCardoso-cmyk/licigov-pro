import { eq, and, or, desc, inArray } from "drizzle-orm";
import { getDb } from "./connection";
import { organizations, organizationMembers, users } from "../../drizzle/schema";
import type { InsertOrganization, InsertOrganizationMember, OrgRole } from "../../drizzle/schema";

export async function getOrganizationById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const rows = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, id))
    .limit(1);

  return rows[0] ?? null;
}

/**
 * Perfil institucional (esfera/UF/município) para resolução do corpus — SELECT ESTREITO (apenas as
 * colunas necessárias, evitando timestamps/colunas que possam divergir em bancos legados) e TOLERANTE
 * A FALHAS: retorna null se a organização não puder ser carregada, para que o chamador degrade em vez
 * de quebrar. Nunca lança.
 */
export async function getOrganizationInstitutionalProfile(
  id: number,
): Promise<{ esfera: string | null; uf: string | null; municipio: string | null } | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const rows = await db
      .select({ esfera: organizations.esfera, uf: organizations.uf, municipio: organizations.municipio })
      .from(organizations)
      .where(eq(organizations.id, id))
      .limit(1);
    return rows[0] ?? null;
  } catch (e) {
    console.warn("[organizations] getOrganizationInstitutionalProfile falhou (schema legado?):", e instanceof Error ? e.message : String(e));
    return null;
  }
}

export async function getOrganizationBySlug(slug: string) {
  const db = await getDb();
  if (!db) return null;

  const rows = await db
    .select()
    .from(organizations)
    .where(eq(organizations.slug, slug))
    .limit(1);

  return rows[0] ?? null;
}

/** PR A.1 — todas as organizações (admin de plataforma — tela /admin/organizacoes). */
export async function getAllOrganizations() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(organizations).orderBy(desc(organizations.createdAt));
}

export async function createOrganization(data: InsertOrganization) {
  const db = await getDb();
  if (!db) throw new Error("DB indisponível");

  const result = await db.insert(organizations).values(data);
  return result;
}

export async function updateOrganization(
  id: number,
  data: Partial<Pick<InsertOrganization, "nome" | "cnpj" | "esfera" | "uf" | "municipio" | "ativo">>,
) {
  const db = await getDb();
  if (!db) throw new Error("DB indisponível");

  await db.update(organizations).set(data).where(eq(organizations.id, id));
}

export async function getMembersOfOrg(organizationId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(organizationMembers)
    .where(and(
      eq(organizationMembers.organizationId, organizationId),
      eq(organizationMembers.ativo, true),
    ));
}

export async function addMemberToOrg(data: InsertOrganizationMember) {
  const db = await getDb();
  if (!db) throw new Error("DB indisponível");

  await db.insert(organizationMembers).values(data);
}

/** Executor de escrita: a conexão ou a transação corrente (a mutação do guard de "último admin" roda na transação do guard). */
export type OrgWriteExecutor = NonNullable<Awaited<ReturnType<typeof getDb>>> | Parameters<Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]>[0];

export async function updateMemberRole(
  organizationId: number,
  userId: number,
  role: InsertOrganizationMember["role"],
  executor?: OrgWriteExecutor,
) {
  const db = executor ?? await getDb();
  if (!db) throw new Error("DB indisponível");

  await db
    .update(organizationMembers)
    .set({ role })
    .where(and(
      eq(organizationMembers.organizationId, organizationId),
      eq(organizationMembers.userId, userId),
    ));
}

export async function removeMemberFromOrg(organizationId: number, userId: number, executor?: OrgWriteExecutor) {
  const db = executor ?? await getDb();
  if (!db) throw new Error("DB indisponível");

  await db
    .update(organizationMembers)
    .set({ ativo: false })
    .where(and(
      eq(organizationMembers.organizationId, organizationId),
      eq(organizationMembers.userId, userId),
    ));
}

/**
 * PR A.1 — TODOS os membros (ativos e inativos), para a tela de gestão de usuários (C10) poder
 * mostrar/reativar quem foi desativado. `getMembersOfOrg` continua retornando só ativos — não
 * alterado, mantém o comportamento de todos os consumers existentes.
 */
export async function getAllMembersOfOrg(organizationId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(organizationMembers)
    .where(eq(organizationMembers.organizationId, organizationId));
}

/**
 * PR A.1 — membros (ativos e inativos) COM dados do usuário (nome/e-mail/último acesso), para a
 * tela de gestão de usuários. `getAllMembersOfOrg` continua enxuto (só a linha de membership) —
 * usado pelas checagens internas do router, que não precisam de nome/e-mail.
 */
export async function getMembersWithUserInfo(organizationId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select({ member: organizationMembers, user: users })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .where(eq(organizationMembers.organizationId, organizationId));
}

/** O alvo é o ÚLTIMO administrador institucional ativo do órgão (relido sob a trava do órgão). */
export class LastActiveAdminError extends Error {
  constructor() { super("last_active_admin"); this.name = "LastActiveAdminError"; }
}

/**
 * COMMERCIAL-GOVERNANCE-FAST-01 — proteção "último admin" SEM corrida. Antes a contagem era feita FORA da transação da mutação
 * (verificar-depois-agir): dois admins se desativando/rebaixando ao mesmo tempo viam "2 admins" e ambos passavam, deixando o órgão
 * sem administrador (reproduzido em teste: 12/12 tentativas). Agora a linha do ÓRGÃO é travada (a mesma trava da recuperação
 * excepcional de acesso), o papel/estado do alvo e a contagem são relidos SOB a trava e a mutação roda na MESMA transação.
 */
export async function mutateMemberGuardingLastAdmin(
  organizationId: number, targetUserId: number, mutate: (tx: OrgWriteExecutor) => Promise<void>,
  /** Papel resultante do alvo, quando a mutação é uma troca de papel (manter `admin`/`owner` não reduz a contagem). */
  resultingRole?: string,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("DB indisponível");
  await db.transaction(async (tx) => {
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, organizationId)).for("update");
    const admins = await tx.select({ userId: organizationMembers.userId }).from(organizationMembers)
      .where(and(
        eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.ativo, true),
        or(eq(organizationMembers.role, "admin"), eq(organizationMembers.role, "owner")),
      )).for("update");
    const targetIsActiveAdmin = admins.some((a) => a.userId === targetUserId);
    const staysAdmin = resultingRole === "admin" || resultingRole === "owner";
    if (targetIsActiveAdmin && !staysAdmin && admins.length <= 1) throw new LastActiveAdminError();
    await mutate(tx);
  });
}

/** PR A.1 — conta membros ATIVOS com papel admin OU owner — base da proteção "último admin". */
export async function countActiveAdmins(organizationId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;

  const rows = await db
    .select()
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.ativo, true),
        or(eq(organizationMembers.role, "admin"), eq(organizationMembers.role, "owner"))
      )
    );
  return rows.length;
}

/**
 * PR A.1 — liga/desliga o membership (usado por activateMember/deactivateMember). Também é o
 * caminho de reativação de um convite aceito para um e-mail que já foi membro e foi desativado
 * (ver invitationService — `.onDuplicateKeyUpdate` reaplica o papel do convite E reativa).
 */
export async function setMemberAtivo(organizationId: number, userId: number, ativo: boolean, role?: OrgRole, executor?: OrgWriteExecutor): Promise<void> {
  const db = executor ?? await getDb();
  if (!db) throw new Error("DB indisponível");

  await db
    .update(organizationMembers)
    .set(role ? { ativo, role } : { ativo })
    .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, userId)));
}

/**
 * R1 / SEM-001 — resolução TENANT-SCOPED do usuário-alvo de uma colaboração (adicionar membro, atribuir etapa).
 * O usuário só é resolvido se tiver membership ATIVA em `organization_members` na organização do contexto
 * (modelo N:N — um usuário de A e B é resolvido em A quando a sessão está em A). Inexistente, de outro órgão ou
 * com membership inativa ⇒ `undefined` (o chamador responde com o MESMO erro — anti-enumeração). Retorna só o
 * mínimo necessário (id + nome), nunca e-mail.
 */
export async function getActiveOrganizationUserByEmail(email: string, organizationId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .where(and(
      eq(organizationMembers.organizationId, organizationId),
      eq(organizationMembers.ativo, true),
      eq(users.email, email.trim().toLowerCase()),
    ))
    .limit(1);
  return rows[0];
}

/** R1 / SEM-001 — mesmo contrato de `getActiveOrganizationUserByEmail`, pelo id do usuário. */
export async function getActiveOrganizationUserById(userId: number, organizationId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .where(and(
      eq(organizationMembers.organizationId, organizationId),
      eq(organizationMembers.ativo, true),
      eq(users.id, userId),
    ))
    .limit(1);
  return rows[0];
}

export async function getUserOrganizations(userId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select({ org: organizations, membership: organizationMembers })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(and(
      eq(organizationMembers.userId, userId),
      eq(organizationMembers.ativo, true),
      eq(organizations.ativo, true),
    ));
}

/**
 * ACCESS-UX-01 — vínculos ATIVOS do usuário para o seletor de ambiente, INCLUINDO órgãos desativados (LR-06: o membro
 * mantém acesso somente leitura; o servidor recusa mutações). Projeção mínima (sem CNPJ/dados do órgão).
 */
export async function getUserWorkspaceMemberships(userId: number) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({ id: organizations.id, nome: organizations.nome, ativo: organizations.ativo, role: organizationMembers.role })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(and(eq(organizationMembers.userId, userId), eq(organizationMembers.ativo, true)));
}

/** Papel da membership ATIVA do usuário NESTA organização (tenant-scoped, somente leitura); sem membership ativa ⇒ `null`. */
export async function getActiveMemberRole(organizationId: number, userId: number): Promise<OrgRole | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select({ role: organizationMembers.role }).from(organizationMembers).where(and(
    eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, userId), eq(organizationMembers.ativo, true))).limit(1);
  return rows[0]?.role ?? null;
}

/**
 * M8 (homologação visual) — nomes de usuários que são (ou foram) membros da organização, em lote. Só resolve ids com
 * associação NESTA organização (isolamento): id de outro tenant fica sem nome. Usado para exibir autoria registrada.
 */
export async function getOrganizationMemberNames(organizationId: number, userIds: readonly number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const ids = [...new Set(userIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) return out;
  const db = await getDb();
  if (!db) return out;
  const rows = await db
    .select({ id: users.id, name: users.name })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .where(and(eq(organizationMembers.organizationId, organizationId), inArray(users.id, ids)));
  for (const r of rows) if (r.name) out.set(r.id, r.name);
  return out;
}
