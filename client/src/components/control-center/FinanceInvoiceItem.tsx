/**
 * ADMIN-UX-02 (UX-16 / UX-17 / UX-18) — uma nota fiscal do contrato com o histórico de recebimentos, legível nos dois
 * temas e sem misturar conteúdo e ações.
 *
 * - Nota cancelada: selo "Cancelada", contraste normal (antes a nota inteira ficava com opacidade 60%), justificativa em
 *   área própria e histórico preservado; nenhuma operação sobre ela (recebimento, cancelamento ou anexo). A nota
 *   substituta continua sendo registrada pelo botão "Nota fiscal" da competência.
 * - Recebimento estornado: selo "Estornado", riscado SÓ no valor (antes o item inteiro, inclusive a justificativa, ficava
 *   riscado), justificativa em área própria, sem novo estorno. O valor estornado não entra em nenhum total (o servidor
 *   soma apenas recebimentos confirmados).
 * - Recebimentos: data do crédito, valor, referência/ordem bancária (quebra linha quando longa), situação, anexos e,
 *   numa linha separada, as ações (anexar comprovante, estornar).
 */
import React from "react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { StatusTone } from "@/components/ui/statusStyles";
import { formatCalendarDate } from "@/components/control-center/ControlCenterPage";
import { DownloadButton, formatCents } from "@/components/control-center/commercialUi";

export const PAYMENT_TONES: Record<string, StatusTone> = { cancelled: "neutral", open: "info", overdue: "danger", partially_paid: "warning", paid: "success" };
const RECEIPT_TONES: Record<string, StatusTone> = { confirmed: "success", reversed: "warning" };
const RECEIPT_FALLBACK: Record<string, string> = { confirmed: "Confirmado", reversed: "Estornado" };

type FileRef = { id: number; fileName: string };

export interface FinanceInvoiceView {
  id: number;
  competence: string;
  invoiceNumber: string;
  issuedOn: string;
  dueOn: string | null;
  grossCents: number;
  netCents: number;
  status: string;
  statusReason: string | null;
  receivedCents: number;
  outstandingCents: number;
  paymentState: string;
  receipts: Array<{ id: number; receivedOn: string; amountCents: number; reference: string | null; status: string; statusReason: string | null; files: FileRef[] }>;
  files: FileRef[];
}

function Files({ files, onDownload }: { files: FileRef[]; onDownload: (id: number) => Promise<{ url: string }> }) {
  if (files.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground">
      {files.map((f) => <DownloadButton key={f.id} label={f.fileName} onRequest={() => onDownload(f.id)} />)}
    </div>
  );
}

function Amount({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={`tabular-nums ${strong ? "font-semibold text-foreground" : "text-foreground"}`}>{value}</dd>
    </div>
  );
}

export function FinanceInvoiceItem({
  invoice: i,
  paymentLabel,
  receiptLabel,
  onDownload,
  renderAttach,
  onRegisterReceipt,
  onCancel,
  onReverseReceipt,
}: {
  invoice: FinanceInvoiceView;
  paymentLabel: (state: string) => string;
  receiptLabel?: (status: string) => string | undefined;
  onDownload: (id: number) => Promise<{ url: string }>;
  renderAttach: (entityType: "commercial_invoice" | "commercial_receipt", id: number) => React.ReactNode;
  onRegisterReceipt: () => void;
  onCancel: () => void;
  onReverseReceipt: (receipt: FinanceInvoiceView["receipts"][number]) => void;
}) {
  const cancelled = i.status === "cancelled";
  const rLabel = (s: string) => receiptLabel?.(s) ?? RECEIPT_FALLBACK[s] ?? s;
  return (
    <div
      className={`rounded-md border p-3 text-sm ${cancelled ? "border-dashed border-border bg-muted/30" : "border-border"}`}
      data-testid={`invoice-${i.id}`}
      data-invoice-status={i.status}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words font-medium text-foreground">
          Competência {i.competence.slice(5)}/{i.competence.slice(0, 4)} · NF {i.invoiceNumber}
        </p>
        <StatusBadge label={paymentLabel(i.paymentState)} tone={PAYMENT_TONES[i.paymentState] ?? "neutral"} />
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Emitida em {formatCalendarDate(i.issuedOn)}{i.dueOn ? ` · vence em ${formatCalendarDate(i.dueOn)}` : " · sem vencimento informado"}
      </p>

      <dl className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
        <Amount label="Bruto" value={formatCents(i.grossCents)} />
        <Amount label="Retenções" value={formatCents(i.grossCents - i.netCents)} />
        <Amount label="Líquido" value={formatCents(i.netCents)} strong />
        {!cancelled && <Amount label="Recebido" value={formatCents(i.receivedCents)} />}
        {!cancelled && <Amount label="A receber" value={formatCents(i.outstandingCents)} strong={i.outstandingCents > 0} />}
      </dl>

      {cancelled && (
        <div
          className="mt-2 rounded-md border-l-4 border-amber-500 bg-amber-50 px-2 py-1.5 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
          data-testid={`invoice-${i.id}-cancel-reason`}
        >
          <p className="font-medium">Nota cancelada — não entra no faturado nem no saldo a receber.</p>
          {i.statusReason && <p className="mt-0.5 whitespace-pre-line break-words">Justificativa: {i.statusReason}</p>}
          <p className="mt-0.5">Para corrigir, registre a nota substituta da competência em “Nota fiscal”.</p>
        </div>
      )}

      {i.receipts.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-xs font-medium text-muted-foreground">Recebimentos</p>
          <ul className="space-y-2" data-testid={`invoice-${i.id}-receipts`}>
            {i.receipts.map((r) => {
              const reversed = r.status === "reversed";
              return (
                <li key={r.id} className="rounded-md border border-border bg-background/60 p-2 text-xs" data-testid={`receipt-${r.id}`} data-receipt-status={r.status}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 text-foreground">
                      <span className="text-muted-foreground">Crédito em </span>{formatCalendarDate(r.receivedOn)}
                      <span className="text-muted-foreground"> · </span>
                      <span className={`font-semibold tabular-nums ${reversed ? "text-muted-foreground line-through" : ""}`} data-testid={`receipt-${r.id}-amount`}>
                        {formatCents(r.amountCents)}
                      </span>
                    </p>
                    <StatusBadge label={rLabel(r.status)} tone={RECEIPT_TONES[r.status] ?? "neutral"} />
                  </div>
                  <p className="mt-1 break-all text-muted-foreground">
                    Referência / ordem bancária: <span className="text-foreground">{r.reference || "não informada"}</span>
                  </p>
                  {reversed && (
                    <div
                      className="mt-1 rounded border-l-4 border-amber-500 bg-amber-50 px-2 py-1 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
                      data-testid={`receipt-${r.id}-reverse-reason`}
                    >
                      <span className="font-medium">Estorno — valor desconsiderado nos totais.</span>
                      {r.statusReason && <span className="block whitespace-pre-line break-words">Justificativa: {r.statusReason}</span>}
                    </div>
                  )}
                  {r.files.length > 0 && <div className="mt-1"><Files files={r.files} onDownload={onDownload} /></div>}
                  {r.status === "confirmed" && !cancelled && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2">
                      {renderAttach("commercial_receipt", r.id)}
                      <Button size="sm" variant="outline" onClick={() => onReverseReceipt(r)} data-testid={`receipt-${r.id}-reverse`}>Estornar</Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {i.files.length > 0 && <div className="mt-2"><Files files={i.files} onDownload={onDownload} /></div>}
      {!cancelled && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-2">
          {i.outstandingCents > 0 && <Button size="sm" onClick={onRegisterReceipt}>Registrar recebimento</Button>}
          {renderAttach("commercial_invoice", i.id)}
          <Button size="sm" variant="outline" onClick={onCancel}>Cancelar nota</Button>
        </div>
      )}
    </div>
  );
}
