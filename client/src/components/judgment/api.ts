/** Acesso da tela à Central de Julgamento: rotas tipadas e envio de arquivo pela importação comum. */
import type { CreateTRPCReact } from "@trpc/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { JudgmentAppRouter } from "../../../../server/services/bidJudgment/routerContract";
import { trpc } from "@/lib/trpc";
import { newIdempotencyKey, sha256HexOfBlob } from "@/lib/ingestion/sha256";

/** Mesmo cliente tRPC da aplicação, com o contrato da Central. */
const client = trpc as unknown as CreateTRPCReact<JudgmentAppRouter, unknown>;
export const judgmentApi = client.judgment;
export const useJudgmentUtils = () => client.useUtils().judgment;
type Out = inferRouterOutputs<JudgmentAppRouter>["judgment"];
export type CentralState = Out["state"];
export type BidderState = Out["bidder"];
export type FindingRow = BidderState["findings"][number];
export type DocumentView = CentralState["documents"][number];
export type RequirementView = NonNullable<CentralState["matrix"]>["value"]["requirements"][number];
export type ItemPreview = Out["previewItems"];
export type SettingsSuggestion = Out["settingsSuggestions"][number];
export type SheetFactsView = Out["sheetFacts"];
export type ReadProgress = Out["readDocument"];
export type PhaseSequenceView = Out["sequence"];

export interface UploadDeps { createSession: ReturnType<typeof trpc.ingestion.createSession.useMutation>["mutateAsync"] }
/** Mesmo caminho de qualquer importação: sessão com hash declarado e envio dos bytes, conferidos pelo servidor. */
export async function uploadJudgmentFile(file: File, processId: string, deps: UploadDeps): Promise<number> {
  const s = await deps.createSession({ importType: "generic", sourceFileName: file.name, sourceMimeType: file.type || "application/octet-stream", sourceSize: file.size, checksum: await sha256HexOfBlob(file), idempotencyKey: newIdempotencyKey(), procurementProcessId: processId, importPurpose: "julgamento" });
  const form = new FormData(); form.append("file", file, file.name);
  const res = await fetch(s.uploadPath, { method: "POST", body: form, credentials: "include" });
  // Sessão repetida que já recebeu os mesmos bytes responde conflito: nada a reenviar.
  if (!res.ok && !(s.duplicate && res.status === 409)) { const b = (await res.json().catch(() => null)) as { error?: string } | null; throw new Error(b?.error ?? "Não foi possível enviar o arquivo."); }
  return s.sessionId;
}
