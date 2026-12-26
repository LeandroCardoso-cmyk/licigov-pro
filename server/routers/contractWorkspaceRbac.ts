/**
 * NEW-006 — Matriz RBAC CONGELADA do `contractWorkspaceRouter` (Contratos, operacional).
 *
 * Antes: TODAS as procedures usavam `tenantProcedure` ⇒ um `viewer` criava contratos, aditivos e
 * apostilamentos, editava o contrato, mudava o status, gerava minutas (com IA), registrava
 * ocorrências e solicitava parecer jurídico.
 *
 * Regra do dono (NEW-006): READ → `tenantProcedure`; DRAFT_CREATE / DRAFT_EDIT / OCCURRENCE /
 * REQUEST / DOCUMENT_GENERATION (minuta, status "gerado") → `orgRoleProcedure("operator")`;
 * STATE_CHANGE / INSTRUMENT_CREATION que também muda o status institucional do contrato /
 * OFFICIAL_DECISION → `orgRoleProcedure("manager")`.
 *
 * IMPORTANTE — "manager" é APENAS um PISO TÉCNICO de RBAC. NÃO afirma que o papel `manager` seja a
 * autoridade legalmente competente para celebrar aditivo, apostilar, rescindir ou dar vigência a um
 * contrato. Regras de competência / ratificação / segregação de funções estão FORA do escopo desta
 * correção (PR-07 / PR-18 / PR-20).
 *
 * Esta constante é a fonte de verdade do teste de congelamento
 * (`server/__tests__/integration/new006-contract-workspace-rbac.test.ts`), que confere a matriz
 * contra o código-fonte do router e contra o comportamento real por papel. Qualquer procedure nova
 * ou mudança de piso quebra o CI até a matriz ser atualizada deliberadamente.
 */
import type { OrgRole } from "../../drizzle/schema";

export type ContractWorkspaceProcedureClass =
  | "READ"
  | "DRAFT_CREATE"
  | "DRAFT_EDIT"
  | "DOCUMENT_GENERATION"
  | "OCCURRENCE"
  | "REQUEST"
  | "STATE_CHANGE"
  | "INSTRUMENT_CREATION"
  | "OFFICIAL_DECISION";

export interface ContractWorkspaceRbacEntry {
  /** Classe(s) do efeito. A primeira define o piso; as demais documentam efeitos adicionais. */
  readonly classes: readonly ContractWorkspaceProcedureClass[];
  /** Builder anterior à NEW-006; `null` = procedure criada depois da NEW-006 (já nasceu com piso). */
  readonly oldBuilder: "tenantProcedure" | null;
  /** Piso de papel na organização. `null` = qualquer membro ativo (tenantProcedure). */
  readonly minRole: Extract<OrgRole, "operator" | "manager"> | null;
  /**
   * Piso ADICIONAL checado dentro do handler, por condição de entrada (só `updateContract`:
   * `status` diferente do atual ⇒ manager). Checado ANTES de qualquer escrita.
   */
  readonly conditionalMinRole?: { readonly when: string; readonly minRole: Extract<OrgRole, "manager"> };
  /**
   * SECURITY-02 — ato institucional: além do piso, exige membership REAL, ativa e persistida (`institutionalProcedure`;
   * em `updateContract`, só quando o status muda). A projeção sintética do admin de plataforma não satisfaz.
   */
  readonly requiresRealMembership?: true;
  readonly rationale: string;
  readonly sideEffects: readonly string[];
}

export const CONTRACT_WORKSPACE_RBAC_MATRIX = {
  createFromProcurement: {
    classes: ["DRAFT_CREATE"], oldBuilder: "tenantProcedure", minRole: "operator",
    rationale: "Nasce MINUTA (status default do domínio). Não decide nada. Obs.: id determinístico + upsert pode sobrescrever contrato existente (SEM-006/007) — defeito tratado pela PR-06, não por RBAC.",
    sideEffects: ["contract_workspaces (upsert)", "process_timeline"],
  },
  createFromDirectProcurement: {
    classes: ["DRAFT_CREATE"], oldBuilder: "tenantProcedure", minRole: "operator",
    rationale: "Idem createFromProcurement (origem: contratação direta). Nasce MINUTA.",
    sideEffects: ["contract_workspaces (upsert)", "process_timeline"],
  },
  createManual: {
    classes: ["DRAFT_CREATE"], oldBuilder: "tenantProcedure", minRole: "operator",
    rationale: "Contrato avulso nasce MINUTA explícita; idempotência + unicidade por número já existentes.",
    sideEffects: ["idempotency_keys", "contract_workspaces", "process_timeline"],
  },
  importExternalContract: {
    classes: ["DRAFT_CREATE"], oldBuilder: "tenantProcedure", minRole: "operator",
    rationale: "Reconstrução assistida determinística (sem IA) — nasce MINUTA pendente de revisão do servidor.",
    sideEffects: ["contract_workspaces (upsert)", "imported_contracts", "process_timeline"],
  },
  registerInForceContract: {
    classes: ["STATE_CHANGE", "DRAFT_CREATE"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "LICIGOV-FAST — contrato JÁ FORMALIZADO fora do sistema (processo anterior) registrado por declaração: nasce VIGENTE (informação declarada, não verificada). PISO TÉCNICO manager por nascer vigente; não transiciona minuta.",
    sideEffects: ["contract_workspaces (insert-only)", "process_timeline", "operational_events (se término informado)", "operational_timeline (se término informado)", "idempotency_keys"],
  },
  loadContract: {
    classes: ["READ"], oldBuilder: "tenantProcedure", minRole: null,
    rationale: "Leitura escopada por organização.", sideEffects: [],
  },
  listContracts: {
    classes: ["READ"], oldBuilder: "tenantProcedure", minRole: null,
    rationale: "Leitura escopada por organização.", sideEffects: [],
  },
  listImported: {
    classes: ["READ"], oldBuilder: "tenantProcedure", minRole: null,
    rationale: "Leitura escopada por organização.", sideEffects: [],
  },
  proposeInheritance: {
    classes: ["READ"], oldBuilder: "tenantProcedure", minRole: null,
    rationale: "SEM-062: leitura escopada por organização (proposta de contratado/valor com procedência; nunca grava nem decide).", sideEffects: [],
  },
  updateContract: {
    classes: ["DRAFT_EDIT", "STATE_CHANGE"], oldBuilder: "tenantProcedure", minRole: "operator", requiresRealMembership: true,
    conditionalMinRole: { when: "input.status presente e diferente do status atual", minRole: "manager" },
    rationale: "Mistura edição de campos (operator) e transição de status (vigente/encerrado/rescindido/arquivado — efeito institucional). Checagem DIVIDIDA no handler: operator edita campos; manager exigido só quando o status muda (o cliente — ContractEditor — nunca envia status). Checada sobre o MESMO snapshot usado na transição e antes de qualquer escrita.",
    sideEffects: ["contract_workspaces (upsert)"],
  },
  generateDocuments: {
    classes: ["DOCUMENT_GENERATION"], oldBuilder: "tenantProcedure", minRole: "operator",
    rationale: "Gera MINUTA revisável: contract_ws_documents + official_documents com status 'gerado' (nunca 'emitido'); não muda status do contrato. Consome IA (AIExecutionEngine) — por isso viewer negado.",
    sideEffects: ["AI (orchestrateMultiCopilot → AIExecutionEngine)", "contract_ws_documents", "official_documents (status gerado)", "official_document_timeline", "process_timeline"],
  },
  createAddendum: {
    classes: ["INSTRUMENT_CREATION"], oldBuilder: "tenantProcedure", minRole: "manager", requiresRealMembership: true,
    rationale: "PROMPT 08 / D-2 — PREPARATÓRIO: registra o aditivo em minuta (ou aguardando parecer) e gera o termo; NÃO muda status, vigência, valores nem alertas do contrato (efeitos só em formalizeAddendum). Piso manager mantido (sem afrouxar o piso vigente).",
    sideEffects: ["contract_addenda (minuta/aguardando_parecer)", "AI (minuta do aditivo)", "contract_ws_documents", "official_documents", "process_timeline", "idempotency_keys"],
  },
  adoptComposedAddendumTerm: {
    classes: ["INSTRUMENT_CREATION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "CONTRACTUAL-CLOSURE-01 (Frente C) — PREPARATÓRIO: adota a minuta EXATA composta por modelo institucional (pin rascunho + hash, M1 do MESMO aditivo, revalidação STRICT da emissão) como nova versão 'gerado' do termo do aditivo. NÃO formaliza, não assina e não muda status/vigência/valores; mesmo piso de createAddendum/formalizeAddendum.",
    sideEffects: ["official_documents (status gerado, linhagem do instrumento)", "template_manifests (M2)", "process_timeline", "idempotency_keys"],
  },
  adoptComposedContractTerm: {
    classes: ["INSTRUMENT_CREATION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "INTEGRATION-FINAL-02 — PREPARATÓRIO: adota a minuta EXATA do contrato composta por modelo institucional (pin rascunho + hash, M1 do MESMO contrato, revalidação STRICT da emissão) como nova versão 'gerado' da linhagem do contrato (a que a formalização pina e o parecer examina). Só com o contrato em minuta. NÃO formaliza, não assina e não ativa; mesmo piso do aditivo.",
    sideEffects: ["official_documents (status gerado, linhagem do contrato)", "template_manifests (M2)", "process_timeline", "idempotency_keys"],
  },
  adoptComposedApostilleTerm: {
    classes: ["INSTRUMENT_CREATION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "ADOPTION-FAST-01 — PREPARATÓRIO: adota a minuta EXATA do apostilamento composta por modelo institucional (pin rascunho + hash, M1 do MESMO apostilamento, revalidação STRICT da emissão) como nova versão 'gerado' da linhagem do instrumento (a que formalizeApostille pina). Só enquanto não formalizado. NÃO formaliza, não assina e não muda status/vigência/valores; mesmo piso do aditivo.",
    sideEffects: ["official_documents (status gerado, linhagem do instrumento)", "template_manifests (M2)", "process_timeline", "idempotency_keys"],
  },
  adoptComposedExtinctionTerm: {
    classes: ["INSTRUMENT_CREATION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "INTEGRATION-FINAL-02 — PREPARATÓRIO: adota o termo de extinção composto por modelo (pin rascunho + hash, M1 do MESMO contrato, revalidação STRICT) como versão 'gerado' da linhagem do termo de extinção. NÃO registra o ato de extinção (extinguishContract), não muda status/vigência.",
    sideEffects: ["official_documents (status gerado, linhagem do termo de extinção)", "template_manifests (M2)", "process_timeline", "idempotency_keys"],
  },
  formalizeAddendum: {
    classes: ["STATE_CHANGE", "OFFICIAL_DECISION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "PROMPT 08 / D-2 — REGISTRO da formalização (termo assinado fora do sistema: data + referência; parecer governado quando exigido; termo gerado). Único ponto que aplica efeitos: contrato → 'aditado' (máquina de estados) e, no prazo, vencimento/alertas. CAS do aditivo e do status, idempotente, auditado.",
    sideEffects: ["contract_addenda (→ finalizado, documentReference, legalOpinionRequestId)", "contract_workspaces.status → aditado", "process_timeline", "operational_events/operational_timeline (aditivo de prazo)", "idempotency_keys"],
  },
  createApostille: {
    classes: ["INSTRUMENT_CREATION", "STATE_CHANGE"], oldBuilder: "tenantProcedure", minRole: "manager", requiresRealMembership: true,
    rationale: "Além da minuta, MUDA o status institucional do contrato para 'apostilado' e, nos apostilamentos de gestor/fiscal (SEM-062), APLICA a designação em manager/inspector. Piso manager até draft e decisão serem separados.",
    sideEffects: ["contract_ws_apostilles", "AI (minuta do apostilamento)", "contract_ws_documents", "official_documents", "contract_workspaces.status → apostilado", "contract_workspaces.manager/inspector (apostilamento gestor/fiscal)", "process_timeline"],
  },
  registerOccurrence: {
    classes: ["OCCURRENCE"], oldBuilder: "tenantProcedure", minRole: "operator",
    rationale: "Registro simples de ocorrência; não muda status nem decide.",
    sideEffects: ["contract_occurrences", "process_timeline"],
  },
  requestLegalOpinion: {
    classes: ["REQUEST"], oldBuilder: "tenantProcedure", minRole: "operator",
    rationale: "Abre solicitação ao domínio Parecer Jurídico (Institutional Request Engine); não decide nem muda o contrato.",
    sideEffects: ["institutional_requests", "request_timelines", "request_assignments", "document_references", "request_notifications", "process_timeline"],
  },
  getLegalOpinion: {
    classes: ["READ"], oldBuilder: "tenantProcedure", minRole: null,
    rationale: "Leitura escopada por organização.", sideEffects: [],
  },
  addendumComposedTerm: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "CONTRACTUAL-READINESS-01 (Frente D) — leitura da minuta composta EXATA do aditivo (id, hash, revisão do modelo), das pendências da MESMA revalidação da emissão e da versão vigente do termo; escopo do tenant e do contrato; sem efeitos.", sideEffects: [],
  },
  apostilleComposedTerm: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "ADOPTION-FAST-01 — leitura da minuta composta EXATA do apostilamento (id, hash, revisão do modelo, trechos pendentes), das pendências da MESMA revalidação da emissão e da versão vigente do termo; escopo do tenant e do contrato; sem efeitos.", sideEffects: [],
  },
  contractComposedTerm: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "INTEGRATION-FINAL-02 — leitura da minuta composta do contrato (ou do termo de extinção): id, hash, revisão do modelo, pendências da MESMA revalidação da emissão e versão vigente do termo; escopo do tenant e do contrato; sem efeitos.", sideEffects: [],
  },
  contractFieldsState: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "LG-OVERNIGHT-C3-FAST-DOMAINS-01 — leitura dos dados da minuta do contrato (ou do termo de extinção) e do que já está registrado sobre eles, com origem e revisão; escopo do tenant e do contrato; sem efeitos (a escrita segue nas procedures governadas, piso manager).", sideEffects: [],
  },
  instrumentFieldsState: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "CONTRACTUAL-READINESS-01 (complemento) — leitura dos campos a registrar de UM termo (aditivo/apostilamento) e do contrato, do mesmo modelo da composição, com valores e revisão dos registros governados; escopo do tenant e do contrato; sem efeitos (a escrita segue nas procedures governadas, piso manager).", sideEffects: [],
  },
  templateComposition: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "HOM-MODEL-JOURNEY-01 — leitura do estado da minuta do contrato pelo modelo institucional da natureza declarada no processo de origem (modelo/revisão exata, pendências sem escrita, minuta vigente); escopo do tenant e do contrato; sem efeitos (a composição segue na rota comum, piso próprio).", sideEffects: [],
  },
  listAddendumLegalOpinions: {
    classes: ["READ"], oldBuilder: "tenantProcedure", minRole: null,
    rationale: "PROMPT 09 — leitura dos pareceres solicitados para um aditivo (seleção na formalização); escopo do tenant e do contrato.", sideEffects: [],
  },
  recordAddendumExternalLegalOpinion: {
    classes: ["REQUEST"], oldBuilder: null, minRole: "operator", requiresRealMembership: true,
    rationale: "PROMPT 16 / LICIGOV-MODULAR — registra parecer jurídico EXTERNO (anexo real ou referência) ou dispensa fundamentada (piso manager no handler, papel PERSISTIDO) para um aditivo, sobre a versão vigente do termo. Registro de ato externo, não parecer do sistema; não formaliza nada.",
    sideEffects: ["S3 (parecer anexado)", "institutional_decisions (INSERT append-only, CAS, idempotência)", "process_timeline"],
  },
  getAddendumExternalLegalOpinion: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "PROMPT 16 — registro externo corrente do aditivo, histórico e correspondência com o termo vigente; escopo do tenant e do contrato.", sideEffects: [],
  },
  contractLifecycleState: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "CONTRACTUAL-OPERATIONAL-FINAL-01 — leitura do estado de formalização, controle jurídico, divulgação, eficácia (indicador derivado) e extinção do contrato; tenant/contrato verificados; sem efeitos.", sideEffects: [],
  },
  recordContractExternalLegalOpinion: {
    classes: ["REQUEST"], oldBuilder: null, minRole: "operator", requiresRealMembership: true,
    rationale: "CONTRACTUAL-OPERATIONAL-FINAL-01 (ACT-D06/D07) — parecer jurídico EXTERNO ou dispensa fundamentada (piso manager no handler, papel PERSISTIDO) sobre a VERSÃO EXATA da minuta do contrato; vínculo gravado no registro, minuta não alterada. Registro de ato externo, não parecer do sistema.",
    sideEffects: ["S3 (parecer anexado)", "institutional_decisions (INSERT append-only, CAS, idempotência)", "process_timeline"],
  },
  getContractExternalLegalOpinionDownload: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "CONTRACTUAL-OPERATIONAL-FINAL-01 — URL assinada do parecer externo anexado à minuta do contrato (tenant/contrato verificados).", sideEffects: [],
  },
  activateContract: {
    classes: ["STATE_CHANGE", "OFFICIAL_DECISION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "CONTRACTUAL-OPERATIONAL-FINAL-01 (ACT-D01..D05/D08) — REGISTRO da formalização (contrato interno: versão exata da minuta, assinatura externa declarada, controle jurídico da versão) ou do ingresso de contrato EXTERNO (instrumento e controle jurídico declarados): minuta → vigente por CAS. Não assina, não publica, não declara eficácia; piso técnico, não competência legal.",
    sideEffects: ["contract_workspaces.status (minuta → vigente, CAS)", "institutional_decisions (contract.activation, revisão única)", "process_timeline"],
  },
  registerContractPublication: {
    classes: ["OFFICIAL_DECISION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "CONTRACTUAL-OPERATIONAL-FINAL-01 (ACT-D05) — registro da divulgação no PNCP (art. 94) ou da urgência (§ 1º) como ato externo declarado; o sistema não publica; eficácia vira indicador derivado.",
    sideEffects: ["institutional_decisions (contract.publication, CAS por revisão)", "process_timeline"],
  },
  extinguishContract: {
    classes: ["STATE_CHANGE", "OFFICIAL_DECISION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "CONTRACTUAL-OPERATIONAL-FINAL-01 (ACT-D12) — registro da extinção por hipótese suportada (arts. 137 a 139) com autoridade, motivação e referências exigidas pela hipótese: → encerrado/rescindido por CAS. Não decide a extinção, não indeniza, não paga.",
    sideEffects: ["contract_workspaces.status (→ encerrado/rescindido, CAS)", "institutional_decisions (contract.extinction, revisão única)", "process_timeline"],
  },
  formalizeApostille: {
    classes: ["OFFICIAL_DECISION"], oldBuilder: null, minRole: "manager", requiresRealMembership: true,
    rationale: "CONTRACTUAL-OPERATIONAL-FINAL-01 (ACT-D11) — formalização do apostilamento (art. 136) sobre a versão exata do seu termo; hipóteses suportadas; reajuste sem valor registrado é bloqueado (sem cálculo, sem presunção).",
    sideEffects: ["institutional_decisions (contract_apostille.formalization)", "contract_ws_apostilles.document_reference", "process_timeline"],
  },
  getAddendumExternalLegalOpinionDownload: {
    classes: ["READ"], oldBuilder: null, minRole: null,
    rationale: "PROMPT 16 — URL assinada de curta duração do parecer externo anexado ao aditivo (tenant/contrato verificados).", sideEffects: [],
  },
} as const satisfies Record<string, ContractWorkspaceRbacEntry>;

export type ContractWorkspaceProcedureName = keyof typeof CONTRACT_WORKSPACE_RBAC_MATRIX;
