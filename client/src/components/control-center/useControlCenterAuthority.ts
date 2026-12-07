import { trpc } from "@/lib/trpc";

export type PlatformCapabilityCode =
  | "platform.owner"
  | "commercial.manage"
  | "finance.manage"
  | "licensing.manage"
  | "tenant.support";

/**
 * ADMIN-1 — autoridade efetiva da conta no Control Center (`controlCenter.me`). Serve APENAS para navegação e para
 * ocultar ações sem efeito; o servidor revalida toda operação (ocultar no cliente não é controle de acesso).
 */
export function useControlCenterAuthority() {
  const me = trpc.controlCenter.me.useQuery(undefined, { retry: false, staleTime: 60_000, refetchOnWindowFocus: false });
  const authority = me.data?.authority;
  const can = (capability: PlatformCapabilityCode): boolean =>
    Boolean(authority?.isPlatformAdmin && (authority.capabilities as readonly string[]).includes(capability));
  return {
    me,
    authority,
    isOwner: Boolean(authority?.isOwner),
    governed: authority?.mode === "governed",
    /** Gestão da equipe: no modo de transição qualquer admin (comportamento atual); no governado, só o Owner. */
    canManageStaff: Boolean(authority?.isPlatformAdmin && (authority.mode === "transition" || authority.isOwner)),
    can,
  };
}
