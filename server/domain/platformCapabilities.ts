/**
 * ADMIN-1 — Autoridade da plataforma (LiciGov Control Center). Puro, sem I/O.
 *
 * Distingue: Owner da empresa fornecedora (`platform.owner`), administrador de plataforma (`users.role = 'admin'`,
 * porta de entrada) e capacidades delegáveis (comercial, financeiro, licenciamento, suporte técnico). Nenhuma
 * autoridade INSTITUCIONAL decorre daqui: atos dos órgãos continuam exigindo membership real (`institutionalProcedure`).
 *
 * Modos (determinados pelos DADOS, não por flag):
 *  - `transition` — nenhum Owner designado. Preserva o acesso administrativo legítimo existente SEM ampliá-lo:
 *    todo admin de plataforma mantém o que já podia fazer (capacidades delegáveis equivalentes ao `adminProcedure`
 *    atual), mas NINGUÉM tem `platform.owner` — a gestão de capacidades fica indisponível até o bootstrap governado.
 *  - `governed` — há ao menos um Owner ativo. Cada admin só exerce as capacidades concedidas; `platform.owner`
 *    implica todas.
 */

export const PLATFORM_CAPABILITIES = [
  "platform.owner",
  "commercial.manage",
  "finance.manage",
  "licensing.manage",
  "tenant.support",
] as const;

export type PlatformCapability = (typeof PLATFORM_CAPABILITIES)[number];

export const DELEGABLE_PLATFORM_CAPABILITIES = PLATFORM_CAPABILITIES.filter(
  (c): c is Exclude<PlatformCapability, "platform.owner"> => c !== "platform.owner",
);

export type DelegablePlatformCapability = (typeof DELEGABLE_PLATFORM_CAPABILITIES)[number];

export const PLATFORM_CAPABILITY_LABELS: Readonly<Record<PlatformCapability, { label: string; description: string }>> = {
  "platform.owner": {
    label: "Owner da plataforma",
    description: "Controle estratégico: gerencia a equipe e as capacidades da plataforma.",
  },
  "commercial.manage": { label: "Comercial", description: "Clientes, solicitações e propostas." },
  "finance.manage": { label: "Financeiro", description: "Empenhos recebidos, faturamento e recebimentos." },
  "licensing.manage": { label: "Licenciamento", description: "Concessão, vigência, suspensão e reativação de licenças." },
  "tenant.support": { label: "Suporte técnico", description: "Acesso técnico auditado a órgãos, sem autoridade institucional." },
};

export type PlatformAuthorityMode = "transition" | "governed";

export interface PlatformAuthority {
  readonly isPlatformAdmin: boolean;
  readonly mode: PlatformAuthorityMode;
  readonly isOwner: boolean;
  readonly capabilities: readonly PlatformCapability[];
}

export function isPlatformCapability(value: unknown): value is PlatformCapability {
  return typeof value === "string" && (PLATFORM_CAPABILITIES as readonly string[]).includes(value);
}

export function isDelegablePlatformCapability(value: unknown): value is DelegablePlatformCapability {
  return typeof value === "string" && (DELEGABLE_PLATFORM_CAPABILITIES as readonly string[]).includes(value);
}

/** Chave da concessão VIGENTE (UNIQUE no banco; NULL após revogação). */
export function capabilityActiveKey(userId: number, capability: PlatformCapability): string {
  return `${userId}:${capability}`;
}

/**
 * Resolve a autoridade efetiva. `activeOwnerCount` conta Owners ATIVOS (concessão vigente E conta ainda admin).
 * Fail-closed: quem não é admin de plataforma não tem capacidade alguma, qualquer que seja a concessão gravada.
 */
export function resolvePlatformAuthority(input: {
  role: string | null | undefined;
  grantedCapabilities: readonly string[];
  activeOwnerCount: number;
}): PlatformAuthority {
  const mode: PlatformAuthorityMode = input.activeOwnerCount > 0 ? "governed" : "transition";
  if (input.role !== "admin") return { isPlatformAdmin: false, mode, isOwner: false, capabilities: [] };
  const granted = new Set(input.grantedCapabilities.filter(isPlatformCapability));
  const isOwner = mode === "governed" && granted.has("platform.owner");
  let capabilities: PlatformCapability[];
  if (isOwner) capabilities = [...PLATFORM_CAPABILITIES];
  else if (mode === "transition") capabilities = [...DELEGABLE_PLATFORM_CAPABILITIES];
  else capabilities = DELEGABLE_PLATFORM_CAPABILITIES.filter((c) => granted.has(c));
  return { isPlatformAdmin: true, mode, isOwner, capabilities };
}

export function hasPlatformCapability(authority: PlatformAuthority, capability: PlatformCapability): boolean {
  return authority.isPlatformAdmin && authority.capabilities.includes(capability);
}

/**
 * Gestão da equipe (promover/rebaixar admin de plataforma). No modo `transition` mantém-se o comportamento atual
 * (qualquer admin, com proteção do último admin); no modo `governed` exige `platform.owner`.
 */
export function canManagePlatformStaff(authority: PlatformAuthority): boolean {
  if (!authority.isPlatformAdmin) return false;
  return authority.mode === "transition" ? true : authority.isOwner;
}
