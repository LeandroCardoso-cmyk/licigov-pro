import { canonicalJson } from "./canonicalJson";
import { createHash } from "crypto";
import { documentReferenceSnapshot } from "./documentReference";

/**
 * PROMPT 13 / Frente F — situação REAL da solicitação de parecer jurídico vista pela Contratação Direta, derivada da fonte
 * única (solicitação institucional + classificação de proveniência do parecer). Não cria estado novo nem duplica auditoria.
 */
export type DirectLegalOpinionState =
  | "nao_solicitado" | "encaminhado" | "recebido" | "em_analise" | "aguardando_complementacao"
  | "parecer_disponivel" | "resposta_sem_parecer_governado" | "devolvido" | "arquivado"
  /** PROMPT 14.1 — parecer governado cujo estado material analisado DIVERGE do estado atual (preservado; não satisfaz o gate). */
  | "parecer_desatualizado"
  /** PROMPT 14.1 — parecer governado anterior à verificação material (sem vínculo registrado): não satisfaz o gate automaticamente. */
  | "parecer_sem_vinculo_material";

/** Status em que a solicitação ainda está ATIVA no Parecer Jurídico (um novo pedido seria redundante). */
export const ACTIVE_REQUEST_STATUSES: ReadonlySet<string> = new Set(["NEW", "PENDING", "RECEIVED", "IN_PROGRESS", "WAITING_INFORMATION"]);

export function directLegalOpinionState(requestStatus: string | null, governedOpinion: boolean): DirectLegalOpinionState {
  if (!requestStatus) return "nao_solicitado";
  if (governedOpinion) return "parecer_disponivel";
  switch (requestStatus) {
    case "NEW": case "PENDING": return "encaminhado";
    case "RECEIVED": return "recebido";
    case "IN_PROGRESS": return "em_analise";
    case "WAITING_INFORMATION": return "aguardando_complementacao";
    case "COMPLETED": return "resposta_sem_parecer_governado";
    case "RETURNED": return "devolvido";
    case "ARCHIVED": return "arquivado";
    default: return "encaminhado";
  }
}

export const DIRECT_LEGAL_OPINION_LABELS: Record<DirectLegalOpinionState, string> = {
  nao_solicitado: "Ainda não solicitado",
  encaminhado: "Encaminhado ao Parecer Jurídico (aguardando recebimento)",
  recebido: "Recebido pelo Parecer Jurídico",
  em_analise: "Em análise jurídica",
  aguardando_complementacao: "Aguardando complementação de informações",
  parecer_disponivel: "Parecer jurídico disponível (assinado e devolvido)",
  resposta_sem_parecer_governado: "Respondido, mas sem parecer jurídico assinado e devolvido",
  devolvido: "Devolvido pelo Parecer Jurídico",
  arquivado: "Solicitação arquivada",
  parecer_desatualizado: "Parecer anterior preservado, mas a contratação mudou depois do pedido — nova manifestação jurídica necessária",
  parecer_sem_vinculo_material: "Parecer anterior sem registro do estado analisado — confirme por nova manifestação jurídica",
};

/**
 * PROMPT 14.1 / Frente C — CORRESPONDÊNCIA MATERIAL do parecer. O parecer analisa a contratação no estado em que foi
 * pedido; ele continua íntegro no histórico, mas só fundamenta a contratação ATUAL se o estado material for o mesmo.
 * O sistema verifica correspondência (não validade jurídica — essa é da autoridade competente).
 *
 * Material: modalidade (dispensa/inexigibilidade), fundamento legal, objeto, contratado (documento, nome, proposta) e preço
 * (situação + valor em centavos). Formal (fora do fingerprint): caixa, acentos, espaços e pontuação final; situação do
 * checklist, prazos, finalidade do pedido, metadados. Sem percentual financeiro arbitrário: qualquer mudança de valor é material.
 * Evidências: cada evidência referenciada no pedido carrega o hash do arquivo; troca/remoção posterior é divergência.
 */
export const MATERIAL_FP_DOCUMENT_ID = "dp-material-fp";
export const MATERIAL_FP_VERSION = 1;
/**
 * PROMPT 15.1 / Frente A — versão CORRENTE do vínculo material (pedidos novos). v2 = v1 + quantidade PREVISTA (Contexto Canônico,
 * `items.<id>.plannedQuantity`) e lote de cada item ativo. Pedidos v1 continuam comparados pela fórmula v1 (nada é recalculado
 * nem reinterpretado retroativamente); a correspondência v1 informa que quantidades/lotes não integravam o vínculo registrado.
 */
export const MATERIAL_FP_VERSION_CURRENT = 3;
/** PROMPT 15.2 / Frente F — v3 = v2 + VALOR da proposta selecionada (o preço contratado; antes só a identidade da proposta). */
export const MATERIAL_FP_VERSION_PROPOSAL_VALUE = 3;
export const MATERIAL_FP_V1_LIMITATION = "o vínculo registrado no pedido (fórmula v1) não incluía quantidades previstas nem lotes dos itens — alterações desses dados depois do pedido não são verificáveis para este parecer";
export const MATERIAL_FP_V2_LIMITATION = "o vínculo registrado no pedido (fórmula anterior à v3) não incluía o valor da proposta selecionada — alteração desse valor depois do pedido não é verificável para este parecer";

/** Limitações declaradas de um vínculo registrado em fórmula anterior à corrente (nada é recalculado retroativamente). */
export function materialLinkLimitations(version: number): string[] {
  const out: string[] = [];
  if (version < 2) out.push(MATERIAL_FP_V1_LIMITATION);
  if (version < MATERIAL_FP_VERSION_PROPOSAL_VALUE) out.push(MATERIAL_FP_V2_LIMITATION);
  return out;
}
export const EVIDENCE_SNAPSHOT_PREFIX = "evidence:v1:";

const foldText = (s: string | null | undefined): string =>
  (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim().replace(/[.;:,]+$/, "").trim();

export interface DirectMaterialState {
  readonly procurementType: string;
  readonly legalBasis: string | null;
  readonly object: string | null;
  readonly contractor: {
    readonly name: string | null; readonly document: string | null; readonly selectedProposalId: string | null;
    /** PROMPT 15.2 — valor da proposta selecionada (só a partir da fórmula v3; null = sem proposta/valor). */
    readonly proposalValue?: number | null;
  } | null;
  readonly price: { readonly status: string; readonly value: number | null };
  /**
   * PROMPT 15 — documentos preparatórios (DFD/ETP/TR do motor compartilhado) e Itens da contratação da Contratação Direta:
   * digest MATERIAL de cada um (conteúdo normalizado; itens ativos por identidade/fingerprint/unidade). Ausentes (null) não
   * entram na fonte: o fingerprint de contratações sem esses artefatos é BYTE A BYTE o da fórmula anterior — pareceres já
   * emitidos não passam a divergir por mudança de fórmula; só por mudança real de estado.
   */
  readonly preparatory?: { readonly dfd: string | null; readonly etp: string | null; readonly tr: string | null; readonly items: string | null };
}

/** PROMPT 15 — digest material de um documento preparatório: formatação (caixa, acentos, espaços) não é material. */
export function preparatoryContentDigest(content: string | null | undefined): string | null {
  const folded = foldText(content);
  return folded ? createHash("sha256").update(folded).digest("hex") : null;
}

/** PROMPT 15 — digest material dos Itens da contratação ativos (identidade + fingerprint de descrição/unidade). */
export function contractItemsDigest(items: ReadonlyArray<{ id: string; status: string; fingerprint: string; unit: string }>): string | null {
  const active = items.filter((i) => i.status === "active").map((i) => [i.id, i.fingerprint, foldText(i.unit)]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return active.length ? createHash("sha256").update(JSON.stringify(active)).digest("hex") : null;
}

/**
 * PROMPT 15.1 / Frente A — digest material v2 dos Itens da contratação ativos: identidade + fingerprint (descrição/unidade) +
 * QUANTIDADE PREVISTA (valor do Contexto Canônico; desconhecida = null) + LOTE. Ordem visual (ordinal) NÃO é material.
 */
export function contractItemsDigestV2(items: ReadonlyArray<{ id: string; status: string; fingerprint: string; unit: string; lotId: string | null; plannedQuantity: number | string | null }>): string | null {
  const qty = (q: number | string | null): string | null => {
    if (q === null || q === undefined || q === "") return null;
    const n = Number(q);
    return Number.isFinite(n) ? String(n) : String(q).trim();
  };
  const active = items.filter((i) => i.status === "active")
    .map((i) => [i.id, i.fingerprint, foldText(i.unit), qty(i.plannedQuantity), i.lotId ?? null] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return active.length ? createHash("sha256").update(JSON.stringify(active)).digest("hex") : null;
}

/** Fonte canônica do fingerprint material (determinística; formal normalizado; valor em centavos inteiros). */
export function directMaterialFingerprintSource(m: DirectMaterialState, version: number = MATERIAL_FP_VERSION): string {
  return canonicalJson({
    v: version,
    procurementType: foldText(m.procurementType),
    legalBasis: foldText(m.legalBasis),
    object: foldText(m.object),
    contractor: m.contractor ? {
      document: (m.contractor.document ?? "").replace(/\D/g, ""),
      name: foldText(m.contractor.name),
      selectedProposalId: m.contractor.selectedProposalId ?? null,
      ...(version >= MATERIAL_FP_VERSION_PROPOSAL_VALUE
        ? { proposalValueCents: m.contractor.proposalValue == null ? null : Math.round(m.contractor.proposalValue * 100) } : {}),
    } : null,
    price: { status: m.price.status, valueCents: m.price.value === null ? null : Math.round(m.price.value * 100) },
    ...(preparatoryOf(m) ? { preparatory: preparatoryOf(m) } : {}),
  });
}

function preparatoryOf(m: DirectMaterialState): Record<string, string> | null {
  const p = m.preparatory;
  if (!p) return null;
  const out: Record<string, string> = {};
  for (const k of ["dfd", "etp", "tr", "items"] as const) if (p[k]) out[k] = p[k]!;
  return Object.keys(out).length ? out : null;
}

export type MaterialCorrespondence =
  | { readonly kind: "matches"; readonly limitations?: readonly string[] }
  | { readonly kind: "diverges"; readonly reasons: readonly string[] }
  | { readonly kind: "no_material_link" };

/**
 * Compara as referências gravadas no pedido com o estado atual. `currentEvidence` = hash atual de cada documento do
 * checklist (por id). Referências de evidência sem hash (pedidos anteriores) não são comparadas — nada é fabricado.
 */
export function assessMaterialCorrespondence(p: {
  references: ReadonlyArray<{ documentId: string; version: number; snapshot: string }>;
  originDomain: string;
  currentMaterialSource: string;
  /** PROMPT 15.1 — fonte atual calculada em CADA versão de fórmula conhecida; o pedido é comparado pela SUA versão. */
  currentMaterialSourceByVersion?: ReadonlyMap<number, string>;
  currentEvidence: ReadonlyMap<string, string | null>;
}): MaterialCorrespondence {
  const material = p.references.find((r) => r.documentId === MATERIAL_FP_DOCUMENT_ID);
  if (!material) return { kind: "no_material_link" };
  const currentSource = p.currentMaterialSourceByVersion ? p.currentMaterialSourceByVersion.get(material.version) : p.currentMaterialSource;
  // Versão de fórmula desconhecida: o vínculo não é verificável (nunca "corresponde" por presunção).
  if (currentSource === undefined) return { kind: "no_material_link" };
  const reasons: string[] = [];
  if (material.snapshot !== documentReferenceSnapshot(p.originDomain, MATERIAL_FP_DOCUMENT_ID, material.version, currentSource)) {
    reasons.push("fundamento legal, objeto, contratado ou preço (referência ou proposta selecionada) — ou documentos preparatórios (DFD/ETP/TR) e itens (descrição, unidade, quantidade prevista, lote, inclusão ou retirada) — alterados depois do pedido");
  }
  for (const r of p.references) {
    if (r.documentId === MATERIAL_FP_DOCUMENT_ID) continue;
    // Referência sem hash de evidência (fórmula antiga / documento informado pelo solicitante) ⇒ não comparável.
    if (r.snapshot === documentReferenceSnapshot(p.originDomain, r.documentId, r.version, undefined)) continue;
    const hash = p.currentEvidence.get(r.documentId) ?? null;
    if (!hash || r.snapshot !== documentReferenceSnapshot(p.originDomain, r.documentId, r.version, `${EVIDENCE_SNAPSHOT_PREFIX}${hash}`)) {
      reasons.push("evidência documental analisada foi substituída ou removida");
      break;
    }
  }
  if (reasons.length) return { kind: "diverges", reasons };
  return p.currentMaterialSourceByVersion && material.version < MATERIAL_FP_VERSION_CURRENT
    ? { kind: "matches", limitations: materialLinkLimitations(material.version) } : { kind: "matches" };
}

/** Nome do item do checklist que representa a autorização da autoridade competente (art. 72, VIII). */
export const AUTHORIZATION_CHECKLIST_ITEM = "Autorização da autoridade competente";
