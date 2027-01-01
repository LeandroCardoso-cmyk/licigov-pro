/**
 * Entrada das referências documentais escolhidas para o Edital (uma só forma para todas as rotas): o documento que define o objeto é o Termo de
 * Referência ou, no modelo que o admite (PORT-04), o Projeto Básico. O servidor valida o pino e só usa o do ramo registrado no processo.
 */
import { z } from "zod";

export const TR_PIN = z.object({ documentId: z.string().min(1).max(40), version: z.number().int().min(1), contentHash: z.string().length(64) }).strict();
/** PROMPT 14.3 — minuta EXATA do documento (rascunho canônico: id + versão do ledger + hash), validada no servidor. Disjunta do documento oficial. */
// PROMPT 14.3.1 (Frente C) — `acknowledgeReturnedForAdjustments`: ciência explícita de minuta devolvida para ajustes (não é aprovação).
export const TR_DRAFT_PIN = z.object({ documentId: z.string().min(1).max(40), revision: z.number().int().min(1), contentHash: z.string().length(64), acknowledgeReturnedForAdjustments: z.boolean().optional() }).strict();
export const PRELIMINARY_PINS = z.object({ TR: TR_DRAFT_PIN.optional(), PROJETO_BASICO: TR_DRAFT_PIN.optional() }).strict().optional();
export const EDITAL_OFFICIAL_PINS = z.object({ TR: TR_PIN.optional(), PROJETO_BASICO: TR_PIN.optional() }).strict().optional();
type EditalPinsInput = { readonly officialPins?: z.infer<typeof EDITAL_OFFICIAL_PINS>; readonly preliminaryPins?: z.infer<typeof PRELIMINARY_PINS> };
export const projetoBasicoPins = (i: EditalPinsInput) => ({ official: i.officialPins?.PROJETO_BASICO, preliminary: i.preliminaryPins?.PROJETO_BASICO });
