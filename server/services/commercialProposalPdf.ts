/**
 * ADMIN-UX-02 (UX-11) — PDF da PROPOSTA COMERCIAL do fornecedor (back-office), pelo motor documental existente
 * (`renderInstitutionalContent` — o mesmo renderizador A4 pt-BR com cabeçalho, paginação e rodapé dos demais documentos).
 *
 * Gerar o PDF é SÓ LEITURA: não altera a situação da proposta, não registra envio nem aceite, não envia e-mail, não
 * publica, não grava arquivo, não concede licença e não constitui ato jurídico. Por isso o arquivo sai sempre marcado
 * como RASCUNHO para conferência, com a situação interna real ao lado.
 *
 * Nada é inventado: dados da empresa fornecedora (CNPJ, endereço, representante, contatos), condições de pagamento e
 * de suporte, cláusulas e assinaturas NÃO existem no sistema — aparecem como "não informado" (decisão pendente do Owner).
 * Módulos ofertados vêm do catálogo canônico; proposta antiga sem seleção estruturada diz isso (nada é inferido do texto).
 */
import { renderInstitutionalContent } from "./documentEngineService";
import { formatBrazilianDateTime } from "../domain/brazilianDateTime";
import { BILLING_PERIOD_LABELS, PROPOSAL_STATUS_LABELS } from "../domain/commercialRecords";
import { getBusinessDomainDefinition, type BusinessDomainCode } from "../domain/businessDomain";
import { formatCNPJ } from "./cnpjValidator";
import { formatCentsBRL } from "@shared/money";
import { proposalGlobalCents, proposalGlobalUnavailableReason } from "@shared/commercialTerms";
import { brazilianStateName } from "@shared/geo/brazilianStates";

export const NOT_INFORMED = "não informado";
export const PROPOSAL_PDF_MARKING = "RASCUNHO — PROPOSTA COMERCIAL PARA CONFERÊNCIA";

export interface ProposalPdfInput {
  readonly proposal: {
    readonly sequenceNo: number;
    readonly title: string;
    readonly scope: string | null;
    readonly modules: readonly string[];
    readonly amountCents: number;
    readonly billingPeriod: string;
    readonly termMonths: number | null;
    readonly validUntil: string | null;
    readonly displayState: string;
    readonly rowVersion: number;
  };
  readonly client: {
    readonly legalName: string;
    readonly cnpj: string | null;
    readonly uf: string | null;
    readonly municipio: string | null;
  };
  /** Ambiente não produtivo ⇒ dados sintéticos de homologação, marcados no arquivo. */
  readonly syntheticEnvironment: boolean;
  readonly now?: Date;
}

/** Heurística conservadora de origem sintética (nomes de homologação). */
export function looksSynthetic(...values: Array<string | null | undefined>): boolean {
  return values.some((v) => typeof v === "string" && /sint[eé]tic|fict[ií]ci|homologa[cç][aã]o/i.test(v));
}

export function escapeMd(text: string): string {
  // Conteúdo livre do usuário: neutraliza marcação que mudaria a estrutura (títulos, listas, tabelas, HTML,
  // blocos de código indentados ou cercados e sublinhados setext), para que nenhum trecho suma do PDF.
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/\\/g, "\\\\")
    .replace(/([*_`#|<>[\]~])/g, "\\$1")
    .split("\n")
    .map((line) => line.replace(/^[ \t]+/, ""))
    .map((line) => line.replace(/^([-+=])/, "\\$1").replace(/^(\d+)([.)])/, "$1\\$2"))
    .join("\n");
}

function brDate(iso: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return NOT_INFORMED;
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export function buildProposalPdfMarkdown(input: ProposalPdfInput): { markdown: string; notices: string[]; statusLabel: string } {
  const { proposal: p, client: c } = input;
  const statusLabel = (PROPOSAL_STATUS_LABELS as Record<string, string>)[p.displayState] ?? p.displayState;
  const periodLabel = (BILLING_PERIOD_LABELS as Record<string, string>)[p.billingPeriod] ?? p.billingPeriod;
  const global = proposalGlobalCents(p);
  const globalText = global === null
    ? `não calculado — ${proposalGlobalUnavailableReason(p) ?? ""}`.replace(/ — $/, "")
    : formatCentsBRL(global);
  const location = [c.municipio, c.uf ? `${c.uf}${brazilianStateName(c.uf) ? ` (${brazilianStateName(c.uf)})` : ""}` : null]
    .filter(Boolean).join(" — ");
  const moduleLines = p.modules.length
    ? p.modules.map((code) => {
        const def = getBusinessDomainDefinition(code as BusinessDomainCode);
        return `- ${escapeMd(def?.name ?? code)}`;
      })
    : ["- Seleção estruturada de módulos não registrada nesta proposta (ver escopo)."];

  const md = [
    `## Proposta comercial nº ${p.sequenceNo}`,
    "",
    `**Título:** ${escapeMd(p.title)}`,
    "",
    "## Cliente (órgão)",
    "",
    `**Razão social / órgão:** ${escapeMd(c.legalName)}`,
    "",
    `**CNPJ:** ${c.cnpj ? formatCNPJ(c.cnpj) : NOT_INFORMED}`,
    "",
    `**Município/UF:** ${location ? escapeMd(location) : NOT_INFORMED}`,
    "",
    "## Empresa fornecedora",
    "",
    `**Razão social, CNPJ, endereço, representante e contatos:** ${NOT_INFORMED} (dados da empresa ainda não cadastrados no sistema).`,
    "",
    "## Módulos ofertados",
    "",
    ...moduleLines,
    "",
    "Módulo ofertado não é módulo licenciado: o acesso do órgão depende de licença concedida separadamente.",
    "",
    "## Escopo",
    "",
    p.scope && p.scope.trim() ? escapeMd(p.scope.trim()) : NOT_INFORMED,
    "",
    "## Valores",
    "",
    `**Valor (${periodLabel.toLowerCase()}):** ${formatCentsBRL(p.amountCents)}`,
    "",
    `**Prazo:** ${p.termMonths ? `${p.termMonths} ${p.termMonths === 1 ? "mês" : "meses"}` : NOT_INFORMED}`,
    "",
    `**Valor global estimado:** ${globalText}`,
    "",
    `**Validade da proposta:** ${brDate(p.validUntil)}`,
    "",
    "## Condições",
    "",
    `**Condições de pagamento:** ${NOT_INFORMED}`,
    "",
    `**Suporte e atendimento:** ${NOT_INFORMED}`,
    "",
    `**Cláusulas contratuais e assinaturas:** ${NOT_INFORMED}`,
    "",
  ].join("\n");

  const notices = [
    "Rascunho gerado para conferência: não registra envio nem aceite e não constitui ato jurídico.",
  ];
  if (input.syntheticEnvironment || looksSynthetic(c.legalName, c.municipio, p.title)) {
    notices.push("DADOS SINTÉTICOS de homologação — não correspondem a órgão ou contratação real.");
  }
  return { markdown: md, notices, statusLabel };
}

export async function renderProposalPdf(input: ProposalPdfInput): Promise<{ fileName: string; mimeType: "application/pdf"; base64: string }> {
  const { markdown, notices, statusLabel } = buildProposalPdfMarkdown(input);
  const buffer = await renderInstitutionalContent({
    content: markdown,
    format: "pdf",
    meta: {
      documentTitle: `Proposta comercial nº ${input.proposal.sequenceNo}`,
      processNumber: undefined,
      object: input.proposal.title.slice(0, 200),
      statusLabel,
      isDraft: true,
      draftMarking: PROPOSAL_PDF_MARKING,
      version: input.proposal.rowVersion,
      exportedAtLabel: formatBrazilianDateTime(input.now ?? new Date()),
      notices,
    },
  });
  return {
    fileName: `proposta-comercial-${input.proposal.sequenceNo}.pdf`,
    mimeType: "application/pdf",
    base64: buffer.toString("base64"),
  };
}
