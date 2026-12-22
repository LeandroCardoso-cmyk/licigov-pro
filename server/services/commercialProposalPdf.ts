/**
 * ADMIN-UX-02 (UX-11) — PDF da PROPOSTA COMERCIAL do fornecedor (back-office), pelo motor documental existente
 * (`renderInstitutionalContent` — o mesmo renderizador A4 pt-BR com cabeçalho, paginação e rodapé dos demais documentos).
 *
 * Gerar o PDF é SÓ LEITURA: não altera a situação da proposta, não registra envio nem aceite, não envia e-mail, não
 * publica, não grava arquivo, não concede licença e não constitui ato jurídico. Por isso o arquivo sai sempre marcado
 * como RASCUNHO para conferência, com a situação interna real ao lado.
 *
 * Nada é inventado: campo não cadastrado aparece como "não informado". Módulos ofertados vêm do catálogo canônico;
 * proposta antiga sem seleção estruturada diz isso (nada é inferido do texto). Cláusulas e assinaturas não existem no
 * sistema.
 *
 * ADMIN-UX-03 — identidade do FORNECEDOR (cadastro único do Control Center) e condições comerciais:
 * - rascunho ⇒ dados VIGENTES do cadastro (e o aviso de que serão congelados no envio);
 * - enviada/aceita/recusada/retirada COM snapshot ⇒ dados congelados no envio (replay; editar o cadastro não altera);
 * - sem snapshot fora do rascunho (proposta anterior ao cadastro) ⇒ lacuna explícita, nunca preenchida com dados atuais;
 * - condições: as DESTA proposta (pré-preenchidas pelos padrões na criação); proposta antiga sem condições diz isso.
 */
import { renderInstitutionalContent } from "./documentEngineService";
import { formatBrazilianDateTime } from "../domain/brazilianDateTime";
import { BILLING_PERIOD_LABELS, PROPOSAL_STATUS_LABELS } from "../domain/commercialRecords";
import { getBusinessDomainDefinition, type BusinessDomainCode } from "../domain/businessDomain";
import { formatCNPJ } from "./cnpjValidator";
import { formatCentsBRL } from "@shared/money";
import { proposalGlobalCents, proposalGlobalUnavailableReason } from "@shared/commercialTerms";
import { brazilianStateName } from "@shared/geo/brazilianStates";
import {
  formatSupplierAddress,
  maskPhone,
  SUPPLIER_CONDITION_KEYS,
  SUPPLIER_CONDITION_LABELS,
  type CommercialConditions,
  type SupplierIssuerSnapshot,
} from "@shared/supplierCompanyProfile";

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
  /** ADMIN-UX-03 — identidade do fornecedor a usar (decidida pelo chamador conforme a situação da proposta). */
  readonly issuer: ProposalIssuer;
  /** Condições DESTA proposta; null = proposta anterior às condições estruturadas. */
  readonly conditions: CommercialConditions | null;
  /** Logotipo já lido e conferido (ou o motivo de não estar disponível). */
  readonly logo?: { ok: true; bytes: Buffer } | { ok: false; reason: "missing" | "integrity" | "unavailable" } | null;
  /** Ambiente não produtivo ⇒ dados sintéticos de homologação, marcados no arquivo. */
  readonly syntheticEnvironment: boolean;
  readonly now?: Date;
}

export type ProposalIssuer =
  | { readonly mode: "live"; readonly profile: SupplierIssuerSnapshot["profile"] }
  | { readonly mode: "snapshot"; readonly snapshot: SupplierIssuerSnapshot; readonly sha256: string | null }
  | { readonly mode: "not_recorded" }
  | { readonly mode: "integrity_failed" };

const LOGO_NOTICE: Record<"missing" | "integrity" | "unavailable", string> = {
  missing: "Logotipo registrado não está mais no armazenamento — arquivo gerado sem logotipo.",
  integrity: "Logotipo encontrado não confere com o registrado (integridade) — arquivo gerado sem logotipo.",
  unavailable: "Armazenamento indisponível para ler o logotipo — arquivo gerado sem logotipo.",
};

function supplierLines(profile: NonNullable<SupplierIssuerSnapshot["profile"]>): string[] {
  const v = (x: string | null | undefined) => (x && x.trim() ? escapeMd(x.trim()) : NOT_INFORMED);
  const rep = profile.legalRepName ? `${escapeMd(profile.legalRepName)}${profile.legalRepRole ? ` — ${escapeMd(profile.legalRepRole)}` : ""}` : NOT_INFORMED;
  const address = formatSupplierAddress(profile);
  return [
    `**Razão social:** ${v(profile.legalName)}`, "",
    `**Nome fantasia:** ${v(profile.tradeName)}`, "",
    `**CNPJ:** ${profile.cnpj ? formatCNPJ(profile.cnpj) : NOT_INFORMED}`, "",
    `**Endereço:** ${address ? escapeMd(address) : NOT_INFORMED}`, "",
    `**Representante legal:** ${rep}`, "",
    `**E-mail comercial:** ${v(profile.commercialEmail)}`, "",
    `**Telefone:** ${profile.phone ? escapeMd(maskPhone(profile.phone)) : NOT_INFORMED}`, "",
    `**Site:** ${v(profile.website)}`, "",
  ];
}

function brInstant(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : formatBrazilianDateTime(d);
}

export function supplierSection(issuer: ProposalIssuer): string[] {
  if (issuer.mode === "live") {
    if (!issuer.profile) return [`**Identificação do fornecedor:** ${NOT_INFORMED} (dados da empresa ainda não cadastrados no Control Center).`, ""];
    return [...supplierLines(issuer.profile), "_Dados vigentes do cadastro da empresa; ficam congelados nesta proposta quando ela for enviada._", ""];
  }
  if (issuer.mode === "snapshot") {
    const when = brInstant(issuer.snapshot.capturedAt);
    if (!issuer.snapshot.profile) {
      return [`**Identificação do fornecedor:** ${NOT_INFORMED} (a empresa não estava cadastrada quando a proposta foi enviada, em ${escapeMd(when)}).`, ""];
    }
    const fp = issuer.sha256 ? ` (impressão digital ${issuer.sha256.slice(0, 12)}…)` : "";
    return [...supplierLines(issuer.snapshot.profile), `_Dados congelados no envio da proposta, em ${escapeMd(when)}${fp}; alterações posteriores no cadastro não se aplicam._`, ""];
  }
  if (issuer.mode === "integrity_failed") {
    return [
      "**Identificação do fornecedor:** FALHA DE INTEGRIDADE — os dados congelados no envio não conferem com a impressão digital " +
        "registrada. Nenhum dado substituto foi usado; o registro precisa ser verificado.",
      "",
    ];
  }
  return [
    "**Identificação do fornecedor:** não registrada nesta proposta (anterior ao cadastro empresarial ou não enviada depois dele). " +
      "Os dados atuais da empresa não são aplicados retroativamente.",
    "",
  ];
}

export function conditionsSection(conditions: CommercialConditions | null): string[] {
  const lines: string[] = [];
  if (!conditions) {
    lines.push("Condições comerciais não registradas nesta proposta (anterior às condições estruturadas).", "");
  } else {
    for (const k of SUPPLIER_CONDITION_KEYS) {
      const value = conditions[k];
      lines.push(`**${SUPPLIER_CONDITION_LABELS[k]}:** ${value ? escapeMd(value) : NOT_INFORMED}`, "");
    }
  }
  lines.push(`**Cláusulas contratuais e assinaturas:** ${NOT_INFORMED}`, "");
  return lines;
}

/** Nome exibido no topo do arquivo (nome fantasia, senão razão social); null sem identidade. */
export function issuerDisplayName(issuer: ProposalIssuer): string | null {
  const profile = issuer.mode === "live" ? issuer.profile : issuer.mode === "snapshot" ? issuer.snapshot.profile : null;
  return profile ? (profile.tradeName || profile.legalName || null) : null;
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
    ...supplierSection(input.issuer),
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
    ...conditionsSection(input.conditions),
  ].join("\n");

  const notices = [
    "Rascunho gerado para conferência: não registra envio nem aceite e não constitui ato jurídico.",
  ];
  if (input.logo && !input.logo.ok) notices.push(LOGO_NOTICE[input.logo.reason]);
  const issuerName = issuerDisplayName(input.issuer);
  if (input.syntheticEnvironment || looksSynthetic(c.legalName, c.municipio, p.title, issuerName)) {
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
      organizationName: issuerDisplayName(input.issuer) ?? undefined,
      logo: input.logo && input.logo.ok ? input.logo.bytes : undefined,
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
