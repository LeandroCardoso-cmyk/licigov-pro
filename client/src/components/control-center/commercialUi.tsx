/**
 * ADMIN-2 — utilidades de interface da gestão comercial: formatação de centavos, leitura de arquivo para o upload
 * governado (o servidor revalida tipo por assinatura de bytes, tamanho e calcula o SHA-256) e download por URL assinada.
 */
import { useRef } from "react";
import { toast } from "sonner";
import { Download, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StatusTone } from "@/components/ui/statusStyles";
import { formatCentsBRL } from "@shared/money";
import { formatCentsAsReaisInput, normalizeReaisInput } from "@shared/moneyInput";

export { normalizeReaisInput };

/**
 * Centavos inteiros → "R$ 1.234,56" (apresentação; o valor de verdade é o inteiro do servidor).
 * ADMIN-UX-02 (UX-13): delega ao formatador ÚNICO `formatCentsBRL` (antes duplicava com `Intl`).
 */
export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "—";
  return formatCentsBRL(cents);
}

/**
 * Centavos → texto editável em reais com milhar ("1.234,56"), para pré-preencher formulários sem ponto flutuante.
 * ADMIN-UX-02 (UX-13): antes saía "1234,56"; o servidor aceita as duas formas, a tela passa a mostrar o padrão.
 */
export function centsToReaisInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  return formatCentsAsReaisInput(Math.abs(Math.trunc(cents)));
}

export const GOVERNED_UPLOAD_ACCEPT = "application/pdf,image/png,image/jpeg";
export const GOVERNED_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

export interface SelectedFile {
  fileName: string;
  mimeType: "application/pdf" | "image/png" | "image/jpeg";
  fileBase64: string;
}

const ALLOWED = ["application/pdf", "image/png", "image/jpeg"] as const;

export function readGovernedFile(file: File): Promise<SelectedFile> {
  return new Promise((resolve, reject) => {
    if (!(ALLOWED as readonly string[]).includes(file.type)) {
      reject(new Error("Envie PDF, PNG ou JPEG."));
      return;
    }
    if (file.size > GOVERNED_UPLOAD_MAX_BYTES) {
      reject(new Error("Arquivo acima de 10 MB."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const base64 = result.includes(",") ? result.slice(result.indexOf(",") + 1) : result;
      resolve({ fileName: file.name, mimeType: file.type as SelectedFile["mimeType"], fileBase64: base64 });
    };
    reader.readAsDataURL(file);
  });
}

/** Botão de seleção de arquivo (PDF/PNG/JPEG, até 10 MB). */
export function GovernedFileButton({ label, disabled, onSelected, variant = "outline" }: {
  label: string; disabled?: boolean; onSelected: (f: SelectedFile) => void; variant?: "outline" | "default" | "secondary";
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={GOVERNED_UPLOAD_ACCEPT}
        className="hidden"
        aria-label={label}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          try { onSelected(await readGovernedFile(file)); } catch (err) { toast.error((err as Error).message); }
        }}
      />
      <Button type="button" size="sm" variant={variant} disabled={disabled} onClick={() => ref.current?.click()}>
        <Paperclip className="mr-2 h-4 w-4" /> {label}
      </Button>
    </>
  );
}

/** Abre a URL assinada de curta duração emitida pelo servidor (emissão auditada). */
export function DownloadButton({ disabled, onRequest, label = "Baixar" }: { disabled?: boolean; onRequest: () => Promise<{ url: string }>; label?: string }) {
  return (
    <Button
      type="button" size="sm" variant="ghost" disabled={disabled}
      onClick={async () => {
        try {
          const { url } = await onRequest();
          window.open(url, "_blank", "noopener,noreferrer");
        } catch (err) {
          toast.error((err as Error).message);
        }
      }}
    >
      <Download className="mr-1 h-4 w-4" /> {label}
    </Button>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const PROPOSAL_STATE_TONES: Record<string, StatusTone> = {
  draft: "neutral", sent: "info", accepted: "success", rejected: "danger", withdrawn: "neutral", expired: "warning",
};
export const CONTRACT_STATE_TONES: Record<string, StatusTone> = {
  draft: "neutral", active: "success", scheduled: "info", expiring_soon: "warning", expired: "danger", terminated: "neutral",
};
export const VALIDITY_TONES: Record<string, StatusTone> = {
  no_expiry: "neutral", valid: "success", expiring_soon: "warning", expired: "danger",
};

/** Data de hoje (AAAA-MM-DD) no fuso de São Paulo — padrão dos formulários de data de calendário. */
export function todayInSaoPaulo(): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
