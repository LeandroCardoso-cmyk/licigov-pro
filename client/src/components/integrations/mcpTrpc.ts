/** EXP-V21 B1 — acesso tipado ao router `mcpConnections`. */
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { mcpConnectionsRouter } from "../../../../server/routers/mcpConnectionsRouter";
import { trpc } from "@/lib/trpc";

export type McpInputs = inferRouterInputs<typeof mcpConnectionsRouter>;
export type McpOutputs = inferRouterOutputs<typeof mcpConnectionsRouter>;

export const mcpTrpc = trpc.mcpConnections;
export const useMcpUtils = () => trpc.useUtils().mcpConnections;
