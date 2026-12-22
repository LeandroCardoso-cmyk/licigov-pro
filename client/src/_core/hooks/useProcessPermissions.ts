import { useOrgRole } from "./useOrgRole";
import { processPermissions, type ProcessPermissions } from "@/utils/orgPermissions";

/**
 * PROMPT 11 / Frente E — permissões de experiência do Processo Licitatório (ocultar ações que o backend recusaria).
 * Enquanto o papel carrega, nada é concedido (evita "piscar" botões para o Visualizador). Não é controle de segurança:
 * cada mutation continua autorizada no servidor (orgRoleProcedure / institutionalProcedure).
 */
export function useProcessPermissions(): ProcessPermissions & { loading: boolean } {
  const { role, isLoading } = useOrgRole();
  const p = processPermissions(isLoading ? null : role);
  // Durante o carregamento não mostramos o aviso de somente leitura (ainda não sabemos o papel).
  return { ...p, readOnly: !isLoading && p.readOnly, loading: isLoading };
}
