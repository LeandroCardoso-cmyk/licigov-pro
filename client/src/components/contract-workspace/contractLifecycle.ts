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

/**
 * OPERATIONAL-READINESS-02 (C2 · HF-P2-03) — situação jurídica REAL da minuta vigente, só a partir do estado registrado
 * (`contractLifecycleState`). Substitui o texto fixo "Enviado ao setor jurídico", que aparecia sem solicitação nem parecer. Puro, só
 * apresentação: nenhum estado jurídico é alterado ou presumido.
 */
export type ContractLegalSituation = "SEM_MINUTA" | "NAO_SOLICITADO" | "SOLICITACAO_REGISTRADA" | "EM_ANALISE" | "PARECER_DISPONIVEL" | "CONTROLE_REGISTRADO" | "DISPENSA_REGISTRADA" | "VINCULADO_VERSAO_ANTERIOR";
export interface ContractLegalStateInput {
  readonly term: { readonly version: number } | null;
  readonly legalControl: { readonly current: { readonly outcome: string; readonly reference: string; readonly correspondence: string } | null };
  readonly internalOpinions: readonly { readonly status: string; readonly conclusion: string | null; readonly governed: boolean; readonly binding: string; readonly termVersion: number | null }[];
}
const CONCLUSION_LABEL: Record<string, string> = { favoravel: "favorável", com_ressalvas: "favorável com ressalvas", desfavoravel: "desfavorável" };
const IN_ANALYSIS = new Set(["RECEIVED", "IN_PROGRESS", "WAITING_INFORMATION"]);

export function contractLegalSituation(s: ContractLegalStateInput): { situation: ContractLegalSituation; text: string } {
  if (!s.term) return { situation: "SEM_MINUTA", text: "Ainda não há minuta gerada: não existe versão para análise jurídica." };
  const v = s.term.version;
  const c = s.legalControl.current;
  if (c && c.correspondence === "corresponde") {
    return c.outcome === "analise_dispensada"
      ? { situation: "DISPENSA_REGISTRADA", text: `Dispensa fundamentada da análise jurídica registrada para a versão ${v} (${c.reference}).` }
      : { situation: "CONTROLE_REGISTRADO", text: `Parecer jurídico registrado para a versão ${v} (${c.reference}).` };
  }
  const current = s.internalOpinions.filter((o) => o.binding === "corresponde");
  const answered = current.find((o) => o.governed);
  if (answered) return { situation: "PARECER_DISPONIVEL", text: `Parecer jurídico disponível para a versão ${v}${answered.conclusion ? ` — conclusão ${CONCLUSION_LABEL[answered.conclusion] ?? answered.conclusion}` : ""}.` };
  if (current.some((o) => IN_ANALYSIS.has(o.status))) return { situation: "EM_ANALISE", text: `Solicitação de parecer sobre a versão ${v} em análise no setor jurídico.` };
  if (current.length > 0) return { situation: "SOLICITACAO_REGISTRADA", text: `Solicitação de parecer registrada para a versão ${v}, aguardando análise do setor jurídico.` };
  const older = s.internalOpinions.find((o) => o.binding === "outra_versao") ?? (c ? { termVersion: null } : undefined);
  if (older) return { situation: "VINCULADO_VERSAO_ANTERIOR", text: `Há solicitação ou parecer vinculado a outra versão da minuta${older.termVersion ? ` (versão ${older.termVersion})` : ""}; a versão vigente ${v} ainda não tem controle jurídico.` };
  return { situation: "NAO_SOLICITADO", text: `Não solicitado: nenhuma solicitação, parecer ou dispensa registrado para a versão vigente ${v}.` };
}
