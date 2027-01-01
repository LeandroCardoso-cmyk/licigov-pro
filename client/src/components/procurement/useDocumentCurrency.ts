import { trpc } from "../../lib/trpc";
import type { DocumentCurrencyView } from "@/lib/documentWorkbench";

/** LICIGOV-FAST-DOC-JOURNEY-01 — atualidade das cinco minutas do processo: uma única leitura, compartilhada pela jornada, pela minuta e pela exportação. */
export function useProcessCurrency(processId: string, enabled = true) {
  const query = trpc.procurementProcess.documentCurrency.useQuery({ processId }, { enabled: enabled && !!processId, retry: false });
  return { documents: (query.data ?? null) as readonly DocumentCurrencyView[] | null, error: !!query.error, loading: query.isLoading, refetch: query.refetch };
}
