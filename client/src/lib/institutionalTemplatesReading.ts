/**
 * DOC-UX-01 — apoio PURO (sem React/rede) da leitura documental de revisões de Modelos Institucionais.
 * Tipos inferidos do contrato tRPC (`institutionalTemplates.revisions.reading`): fonte única, sem cópia manual do domínio.
 */
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

type RouterOutputs = inferRouterOutputs<AppRouter>;
export type RevisionReadingResult = RouterOutputs["institutionalTemplates"]["revisions"]["reading"];
export type ReadingBlockView = RevisionReadingResult["view"]["blocks"][number];
export type ReadingInlineView = Extract<ReadingBlockView, { k: "paragraph" }>["text"][number];

/** Aviso fixo: o que a leitura é — e o que não é (A ≠ prévia composta ≠ minuta elaborada ≠ documento oficial). */
export const READING_NOTICE =
  "Leitura do MODELO (revisão registrada): não é documento oficial, nem minuta composta para um processo. Campos entre colchetes são preenchidos na elaboração; condições e alternativas são explicadas, não escolhidas. Nada é gravado e nenhuma IA é chamada.";

/** Marcador legível de campo variável: `[Prazo de entrega]`. */
export const readingFieldPlaceholder = (label: string): string => `[${label}]`;

/** Id de âncora HTML estável para seções, parágrafos ancorados e anexos (só caracteres seguros). */
export const readingAnchorId = (anchor: string): string => `leitura-${anchor.replace(/[^A-Za-z0-9_-]/g, "_")}`;
