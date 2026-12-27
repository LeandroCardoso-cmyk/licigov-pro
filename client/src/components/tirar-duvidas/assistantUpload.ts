import { browserStorage } from "@/_core/sessionState";
import { workspaceRequestHeaders } from "@/lib/workspaceContext";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";

export type Attachment = inferRouterOutputs<AppRouter>["assistant"]["open"]["attachments"][number];
export const ATTACHMENT_ACCEPT = ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Envia o arquivo para leitura. O servidor devolve a cobertura; o arquivo em si não é guardado. */
export async function uploadAttachment(file: File): Promise<Attachment> {
  const form = new FormData();
  form.append("file", file, file.name);
  const res = await fetch("/api/assistant/attachments", { method: "POST", body: form, credentials: "include", headers: workspaceRequestHeaders(browserStorage()) });
  const body = (await res.json().catch(() => null)) as { attachment?: Attachment; error?: string } | null;
  if (!res.ok || !body?.attachment) throw new Error(body?.error ?? "Não consegui enviar o anexo. Tente de novo.");
  return body.attachment;
}

export function attachmentCoverageText(a: Attachment): string {
  if (a.status === "unreadable") return `Não foi lido: ${a.statusDetail}`;
  const pages = a.pagesTotal ? `${a.pagesWithText ?? 0} de ${a.pagesTotal} página(s) com texto` : "Texto extraído";
  return a.statusDetail ? `${pages}. ${a.statusDetail}` : pages;
}
