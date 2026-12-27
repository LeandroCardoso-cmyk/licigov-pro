/**
 * EXP-V21 B1 — acesso tipado ao router `mcpConnections`.
 *
 * O registro em `server/routers.ts` é feito na integração (arquivo da C1). Até lá o `AppRouter` não conhece o nome; este é o único ponto de
 * adaptação de tipo. Depois do registro, basta trocar por `trpc.mcpConnections`.
 */
import type { CreateTRPCReact, inferReactQueryProcedureOptions } from "@trpc/react-query";
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { mcpConnectionsRouter } from "../../../../server/routers/mcpConnectionsRouter";
import { trpc } from "@/lib/trpc";

type McpRouter = typeof mcpConnectionsRouter;
export type McpInputs = inferRouterInputs<McpRouter>;
export type McpOutputs = inferRouterOutputs<McpRouter>;
export type McpOptions = inferReactQueryProcedureOptions<McpRouter>;

export const mcpTrpc = (trpc as unknown as { mcpConnections: CreateTRPCReact<McpRouter, unknown> }).mcpConnections;
/** `useUtils()` devolve o proxy da raiz: desce para o router. */
export function useMcpUtils() {
  return (trpc.useUtils() as unknown as { mcpConnections: { invalidate: () => Promise<void> } }).mcpConnections;
}
