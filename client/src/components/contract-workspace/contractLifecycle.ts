/**
 * CONTRACTUAL-OPERATIONAL-FINAL-01 — apresentação PURA do ciclo de vida do contrato (formalização, controle jurídico, divulgação, eficácia,
 * extinção, apostilamento). O servidor é a autoridade (RBAC, vínculo real, CAS, idempotência, versão exata); aqui só rótulos e montagem de pedidos.
 */
export type Effectiveness = "SEM_FORMALIZACAO" | "PENDENTE_DIVULGACAO_PNCP" | "DIVULGACAO_PNCP_REGISTRADA" | "URGENCIA_DIVULGACAO_DEVIDA" | "DECLARADO_FORA_DO_SISTEMA";

/** Assinatura, formalização, divulgação, vigência e eficácia NÃO se confundem (ACT-D05): cada rótulo diz o que foi registrado. */
export const EFFECTIVENESS_LABEL: Record<Effectiveness, string> = {
  SEM_FORMALIZACAO: "Minuta — sem formalização registrada (não produz efeitos).",
  PENDENTE_DIVULGACAO_PNCP: "Formalizado. Eficácia pendente: a divulgação no PNCP (art. 94) ainda não foi registrada.",
  DIVULGACAO_PNCP_REGISTRADA: "Formalizado e com divulgação no PNCP registrada (informada por quem registrou; não verificada no PNCP pelo sistema).",
  URGENCIA_DIVULGACAO_DEVIDA: "Urgência registrada (art. 94, § 1º): eficácia desde a assinatura; a divulgação no PNCP continua devida.",
  DECLARADO_FORA_DO_SISTEMA: "Contrato registrado como em vigor: atos anteriores informados (declarados), não verificados pelo sistema.",
};

export type ExtinctionHypothesis = "conclusao_objeto" | "termino_vigencia" | "extincao_unilateral" | "extincao_consensual" | "extincao_judicial_arbitral";
export type ExtinctionRef = "authorizationReference" | "dueProcessReference" | "agreementReference" | "decisionReference" | "completionReference" | "legalBasis";
/** Espelho das hipóteses suportadas (arts. 137 a 139) — o servidor revalida; rótulos para a pessoa. */
export const EXTINCTION_OPTIONS: ReadonlyArray<{ value: ExtinctionHypothesis; label: string; requires: readonly ExtinctionRef[] }> = [
  { value: "conclusao_objeto", label: "Conclusão do objeto (recebimento definitivo)", requires: ["completionReference"] },
  { value: "termino_vigencia", label: "Término do prazo de vigência", requires: ["completionReference"] },
  { value: "extincao_unilateral", label: "Extinção unilateral pela Administração (art. 138, I)", requires: ["legalBasis", "authorizationReference", "dueProcessReference"] },
  { value: "extincao_consensual", label: "Extinção consensual (art. 138, II)", requires: ["authorizationReference", "agreementReference"] },
  { value: "extincao_judicial_arbitral", label: "Decisão judicial ou arbitral (art. 138, III)", requires: ["decisionReference"] },
];
export const EXTINCTION_REF_LABEL: Record<ExtinctionRef, string> = {
  completionReference: "Termo de recebimento / declaração de término (nº e data)",
  legalBasis: "Fundamento (inciso do art. 137)",
  authorizationReference: "Autorização escrita e fundamentada da autoridade competente (nº)",
  dueProcessReference: "Processo com contraditório e ampla defesa (nº)",
  agreementReference: "Termo de acordo entre as partes (nº)",
  decisionReference: "Decisão judicial ou arbitral (nº do processo)",
};

export interface SignatoryRow { name: string; role: string }
/** Pedido de formalização — só o que a pessoa informa; o resto (contrato, versão exata, ator) é do servidor/estado carregado. */
export function signaturePayload(f: { signedOn: string; reference: string; signatories: readonly SignatoryRow[]; fileSha256?: string }) {
  const sha = (f.fileSha256 ?? "").trim().toLowerCase();
  return {
    signedOn: f.signedOn, signedInstrumentReference: f.reference.trim(),
    signatories: f.signatories.map((s) => ({ name: s.name.trim(), role: s.role.trim() })).filter((s) => s.name || s.role),
    ...(sha ? { signedFileSha256: sha } : {}),
  };
}

/** Pendência local (orientação): o servidor recusa de qualquer modo. Nunca bloqueia elaboração ou leitura. */
export function activationGaps(f: { authorityName: string; authorityRole: string; signedOn: string; reference: string; signatories: readonly SignatoryRow[] }): string[] {
  const gaps: string[] = [];
  if (f.authorityName.trim().length < 3 || f.authorityRole.trim().length < 2) gaps.push("autoridade que assinou pela Administração");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.signedOn)) gaps.push("data da assinatura");
  if (f.reference.trim().length < 3) gaps.push("identificação do instrumento assinado");
  if (f.signatories.filter((s) => s.name.trim().length >= 3 && s.role.trim().length >= 2).length < 2) gaps.push("signatários (Administração e contratado)");
  return gaps;
}

export const shortHash = (h: string): string => h.slice(0, 12);
