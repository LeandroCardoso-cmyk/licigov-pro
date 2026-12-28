/** Liberação da Central por órgão. Sem linha na tabela de flags, a Central fica desligada (inclusive para leitura). */
import { TRPCError } from "@trpc/server";
import { middleware } from "../../_core/trpc";
import { isFeatureEnabled } from "../featureFlagService";

export const FF_JUDGMENT_CENTRAL = "FF_JUDGMENT_CENTRAL";
export const isJudgmentCentralEnabled = (organizationId: number): Promise<boolean> => isFeatureEnabled(FF_JUDGMENT_CENTRAL, organizationId);
export const requireJudgmentCentral = middleware(async ({ ctx, next }) => {
  const { organizationId } = ctx as { organizationId?: number | null };
  if (!organizationId || !(await isJudgmentCentralEnabled(organizationId))) throw new TRPCError({ code: "FORBIDDEN", message: "JUDGMENT_CENTRAL_DISABLED: A Central de Julgamento ainda não está liberada para este órgão." });
  return next();
});
