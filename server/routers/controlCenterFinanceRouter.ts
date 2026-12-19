/**
 * ADMIN-3 — financeiro do FORNECEDOR no LiciGov Control Center: empenhos recebidos (reforço/anulação/saldo), faturamento
 * por competência (nota emitida FORA do sistema, retenções, bruto/líquido) e recebimentos. Somente procedures de
 * PLATAFORMA com `finance.manage` (nunca dependem do tenant selecionado). Valores chegam como TEXTO em reais e viram
 * centavos inteiros no servidor. Sem emissão de nota, sem cálculo de tributo, sem integração bancária, sem cobrança.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router } from "../_core/trpc";
import { platformCapabilityProcedure } from "../_core/platformProcedures";
import {
  COMMITMENT_MOVEMENT_LABELS,
  INVOICE_PAYMENT_STATE_LABELS,
  INVOICE_WITHHOLDING_FIELDS,
  INVOICE_WITHHOLDING_LABELS,
  RECEIPT_STATUS_LABELS,
  type InvoiceWithholdingField,
} from "../domain/commercialFinance";
import { COMMERCIAL_CONTRACT_STATE_LABELS } from "../domain/commercialRecords";
import {
  adjustCommitment,
  cancelInvoice,
  createCommitment,
  createInvoice,
  getContractFinance,
  listFinanceContracts,
  registerReceipt,
  reverseReceipt,
} from "../db/commercialFinance";
import { actorOf, calendarDate, cents, guard, id, idempotencyKey, reaisText } from "./controlCenterCommercialRouter";

const finance = platformCapabilityProcedure("finance.manage");
const optionalReais = reaisText.nullish();
const reason = z.string().min(5).max(500);

/** Retenção opcional: vazio ⇒ zero; valor informado ⇒ centavos (zero permitido). */
function withholdingCents(text: string | null | undefined, field: InvoiceWithholdingField): number {
  if (text === null || text === undefined || text.trim() === "") return 0;
  return cents(text, INVOICE_WITHHOLDING_LABELS[field], { allowZero: true });
}

export const controlCenterFinanceRouter = router({
  catalog: finance.query(() => ({
    movementLabels: COMMITMENT_MOVEMENT_LABELS,
    withholdings: INVOICE_WITHHOLDING_FIELDS.map((code) => ({ code, label: INVOICE_WITHHOLDING_LABELS[code] })),
    paymentStateLabels: INVOICE_PAYMENT_STATE_LABELS,
    receiptStatusLabels: RECEIPT_STATUS_LABELS,
    contractStateLabels: COMMERCIAL_CONTRACT_STATE_LABELS,
  })),

  contracts: router({
    list: finance.query(async () => guard(() => listFinanceContracts())),
    get: finance.input(z.object({ contractId: id })).query(async ({ input }) => {
      const data = await guard(() => getContractFinance(input.contractId));
      if (!data) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
      return data;
    }),
  }),

  commitments: router({
    create: finance
      .input(z.object({
        contractId: id, commitmentNumber: z.string().min(1).max(64), issuedOn: calendarDate, originalReais: reaisText,
        notes: z.string().max(500).nullish(), idempotencyKey,
      }))
      .mutation(async ({ ctx, input }) => guard(() => createCommitment({
        contractId: input.contractId, commitmentNumber: input.commitmentNumber, issuedOn: input.issuedOn,
        originalCents: cents(input.originalReais, "Valor do empenho"), notes: input.notes ?? null,
        idempotencyKey: input.idempotencyKey, ...actorOf(ctx),
      }))),
    adjust: finance
      .input(z.object({
        commitmentId: id, kind: z.enum(["reinforcement", "annulment"]), amountReais: reaisText, occurredOn: calendarDate,
        reason: z.string().max(500).nullish(), idempotencyKey,
      }))
      .mutation(async ({ ctx, input }) => guard(() => adjustCommitment({
        commitmentId: input.commitmentId, kind: input.kind,
        amountCents: cents(input.amountReais, input.kind === "annulment" ? "Valor da anulação" : "Valor do reforço"),
        occurredOn: input.occurredOn, reason: input.reason ?? null, idempotencyKey: input.idempotencyKey, ...actorOf(ctx),
      }))),
  }),

  invoices: router({
    create: finance
      .input(z.object({
        commitmentId: id,
        competence: z.string().regex(/^\d{4}-\d{2}$/, "Competência no formato AAAA-MM"),
        invoiceNumber: z.string().min(1).max(64),
        issuedOn: calendarDate,
        dueOn: calendarDate.nullish().or(z.literal("")),
        grossReais: reaisText,
        issReais: optionalReais, irrfReais: optionalReais, inssReais: optionalReais, csrfReais: optionalReais, otherWithholdingReais: optionalReais,
        idempotencyKey,
      }))
      .mutation(async ({ ctx, input }) => guard(() => createInvoice({
        commitmentId: input.commitmentId, competence: input.competence, invoiceNumber: input.invoiceNumber, issuedOn: input.issuedOn,
        dueOn: input.dueOn || null, grossCents: cents(input.grossReais, "Valor bruto da nota"),
        withholdings: {
          issCents: withholdingCents(input.issReais, "issCents"),
          irrfCents: withholdingCents(input.irrfReais, "irrfCents"),
          inssCents: withholdingCents(input.inssReais, "inssCents"),
          csrfCents: withholdingCents(input.csrfReais, "csrfCents"),
          otherWithholdingCents: withholdingCents(input.otherWithholdingReais, "otherWithholdingCents"),
        },
        idempotencyKey: input.idempotencyKey, ...actorOf(ctx),
      }))),
    cancel: finance
      .input(z.object({ id, reason, expectedRowVersion: z.number().int().min(0) }))
      .mutation(async ({ ctx, input }) => {
        await guard(() => cancelInvoice({ ...input, ...actorOf(ctx) }));
        return { success: true as const };
      }),
  }),

  receipts: router({
    create: finance
      .input(z.object({ invoiceId: id, receivedOn: calendarDate, amountReais: reaisText, reference: z.string().max(100).nullish(), idempotencyKey }))
      .mutation(async ({ ctx, input }) => guard(() => registerReceipt({
        invoiceId: input.invoiceId, receivedOn: input.receivedOn, amountCents: cents(input.amountReais, "Valor recebido"),
        reference: input.reference ?? null, idempotencyKey: input.idempotencyKey, ...actorOf(ctx),
      }))),
    reverse: finance
      .input(z.object({ id, reason }))
      .mutation(async ({ ctx, input }) => {
        await guard(() => reverseReceipt({ ...input, ...actorOf(ctx) }));
        return { success: true as const };
      }),
  }),
});
