/**
 * DOC-EXCELLENCE-01 — DOC-EXPORT-01 · DOC-PACK-01 · DOC-TRACE-01 (domínio PURO: sem I/O, sem relógio, sem IA).
 *
 * 1. SNAPSHOT EXATO de uma minuta (`generated_documents`): a revisão k é RECUPERADA do ledger append-only
 *    (`generated_document_edits.previous_content` da k-ésima alteração material; a revisão atual é o próprio conteúdo), com a cadeia de
 *    hashes verificada (`assessDraftHistory`) e o sha256 do conteúdo conferido. Nada é recomposto, nada é gravado, nenhuma versão nova.
 *    Histórico não verificável, conteúdo ausente no ledger ou hash divergente ⇒ recusa (fail-closed; nunca "o mais próximo").
 * 2. ORIGEM DE COMPOSIÇÃO: a revisão mais recente ≤ k cujo hash coincide com o `composedOutputHash` de um M1 do rascunho (mesmo algoritmo
 *    sha256 do texto). As referências documentais exatas (preliminares/oficiais) vêm DESSE M1 — nunca "o último TR".
 * 3. CONSOLIDAÇÃO de referências (EMBEDDED na exportação): o parágrafo "Documento de referência: …" de UMA referência é trocado pelo
 *    conteúdo exato referenciado (identificação + conteúdo + linha de integridade). Referência ausente/ambígua ⇒ recusa. AST, M1 e M2
 *    não mudam: EMBEDDED/SEPARATE_ARTIFACT são modos da EXPORTAÇÃO (o AST continua recusando-os — INV do T1).
 * 4. MANIFESTO DO PACOTE (`licigov-doc-package/1`): distingue versão da fonte Modelo-Mestre, pacote da plataforma, revisão do template,
 *    versão lógica (revisão) da minuta, identidade do snapshot, hash semântico do conteúdo, hash binário de cada artefato e a identidade
 *    do próprio pacote. Reutiliza M1/hashes existentes; não cria outro sistema de rastreabilidade.
 */
import { createHash } from "crypto";
import { assessDraftHistory, preliminaryReferenceText, type DraftHistoryState, type PreliminaryDraftStatus } from "./institutionalTemplates/preliminaryReference";
import { embedTrContent } from "./editalConsolidation";
import { templateCanonicalJson } from "./institutionalTemplates/semanticHash";

const sha256 = (s: string): string => createHash("sha256").update(s ?? "").digest("hex");

export const DOC_PACKAGE_FORMAT = "licigov-doc-package/1";

// ─── 1. Snapshot exato ─────────────────────────────────────────────────────────────────────────────────────────────

export interface DraftLedgerRowWithContent {
  readonly previousContentHash: string;
  readonly newContentHash: string;
  /** Conteúdo integral ANTERIOR à alteração (gravado na mesma transação). `null` ⇒ não recuperável. */
  readonly previousContent: string | null;
}

export type SnapshotFailureCode =
  | "DRAFT_HISTORY_NOT_VERIFIABLE"
  | "SNAPSHOT_REVISION_NOT_FOUND"
  | "SNAPSHOT_CONTENT_UNAVAILABLE"
  | "SNAPSHOT_INTEGRITY_FAILURE"
  | "SNAPSHOT_PIN_MISMATCH";

export interface DraftSnapshot {
  readonly revision: number;
  readonly currentRevision: number;
  readonly isCurrent: boolean;
  readonly content: string;
  readonly contentHash: string;
  readonly historyState: DraftHistoryState;
}

export type SnapshotResult =
  | { readonly ok: true; readonly snapshot: DraftSnapshot }
  | { readonly ok: false; readonly code: SnapshotFailureCode; readonly message: string };

function snapFail(code: SnapshotFailureCode, message: string): SnapshotResult {
  return { ok: false, code, message };
}

/** Hashes de TODAS as revisões verificáveis (índice 0 = revisão 1). `null` ⇒ histórico não verificável. */
export function draftRevisionHashes(
  currentContent: string, entries: readonly DraftLedgerRowWithContent[], governedOrigin: boolean,
): readonly string[] | null {
  const currentHash = sha256(currentContent);
  const history = assessDraftHistory(entries, currentHash, { governedOrigin });
  if (history.revision === null) return null;
  const material = entries.filter((e) => e.previousContentHash !== "");
  return [...material.map((e) => e.previousContentHash), currentHash];
}

/**
 * Recupera o conteúdo EXATO da revisão pedida. `expectedContentHash` (pin do chamador) precisa coincidir — nunca se troca a revisão
 * fixada pela "última" (`SNAPSHOT_PIN_MISMATCH`).
 */
export function resolveDraftSnapshot(input: {
  readonly currentContent: string;
  readonly entries: readonly DraftLedgerRowWithContent[];
  readonly governedOrigin: boolean;
  readonly revision: number;
  readonly expectedContentHash?: string;
}): SnapshotResult {
  const currentHash = sha256(input.currentContent);
  const history = assessDraftHistory(input.entries, currentHash, { governedOrigin: input.governedOrigin });
  if (history.revision === null) {
    return snapFail("DRAFT_HISTORY_NOT_VERIFIABLE", `histórico da minuta não verificável (${history.state}) — nenhuma revisão é atribuída por presunção`);
  }
  const currentRevision = history.revision;
  if (!Number.isSafeInteger(input.revision) || input.revision < 1 || input.revision > currentRevision) {
    return snapFail("SNAPSHOT_REVISION_NOT_FOUND", `revisão ${input.revision} inexistente (a minuta está na revisão ${currentRevision})`);
  }
  let content: string;
  let contentHash: string;
  if (input.revision === currentRevision) {
    content = input.currentContent;
    contentHash = currentHash;
  } else {
    const material = input.entries.filter((e) => e.previousContentHash !== "");
    const edit = material[input.revision - 1];
    if (!edit || edit.previousContent === null || edit.previousContent === undefined) {
      return snapFail("SNAPSHOT_CONTENT_UNAVAILABLE", `o conteúdo da revisão ${input.revision} não está preservado no histórico`);
    }
    content = edit.previousContent;
    contentHash = sha256(content);
    if (contentHash !== edit.previousContentHash) {
      return snapFail("SNAPSHOT_INTEGRITY_FAILURE", `o conteúdo preservado da revisão ${input.revision} não confere com o hash registrado`);
    }
  }
  if (input.expectedContentHash !== undefined && input.expectedContentHash !== contentHash) {
    return snapFail("SNAPSHOT_PIN_MISMATCH", "o hash informado não corresponde à revisão fixada — a revisão exata não é substituída por outra");
  }
  return { ok: true, snapshot: { revision: input.revision, currentRevision, isCurrent: input.revision === currentRevision, content, contentHash, historyState: history.state } };
}

// ─── 2. Origem de composição (M1) ──────────────────────────────────────────────────────────────────────────────────

export interface ManifestDigest {
  readonly id: string;
  readonly stage: string;
  readonly composedOutputHash: string;
}

export interface CompositionOrigin<M extends ManifestDigest> {
  readonly manifest: M;
  /** Revisão da minuta cujo conteúdo É a saída composta desse M1. */
  readonly originRevision: number;
  /** A revisão exportada foi alterada (por pessoa ou operação governada) depois da composição. */
  readonly changedAfterComposition: boolean;
}

/**
 * M1 de origem da revisão `revision`: percorre as revisões de `revision` até 1 e devolve o M1 (GENERATION) cuja saída composta é o
 * conteúdo dessa revisão (o mais recente, se houver replay convergente). `null` ⇒ revisão sem composição por modelo (ex.: legado).
 */
export function findCompositionOrigin<M extends ManifestDigest>(
  revisionHashes: readonly string[], revision: number, manifests: readonly M[],
): CompositionOrigin<M> | null {
  const generation = manifests.filter((m) => m.stage === "GENERATION");
  for (let r = Math.min(revision, revisionHashes.length); r >= 1; r--) {
    const hash = revisionHashes[r - 1];
    const hits = generation.filter((m) => m.composedOutputHash === hash);
    if (hits.length > 0) return { manifest: hits[hits.length - 1], originRevision: r, changedAfterComposition: r < revision };
  }
  return null;
}

// ─── 3. Consolidação (EMBEDDED na exportação) ──────────────────────────────────────────────────────────────────────

export type ReferenceStatus = "PRELIMINARY" | "OFFICIAL";

export interface ResolvedReference {
  readonly role: string;
  readonly order: number;
  /** Rótulo institucional do tipo (ex.: "Termo de Referência"). */
  readonly kindLabel: string;
  readonly referenceStatus: ReferenceStatus;
  readonly documentId: string;
  /** PRELIMINARY: revisão da minuta; OFFICIAL: versão técnica na linhagem. */
  readonly revision: number;
  readonly contentHash: string;
  /** Só para PRELIMINARY: estado registrado no M1 (texto institucional da referência). */
  readonly draftStatus?: PreliminaryDraftStatus;
}

export type ConsolidationFailureCode = "REFERENCE_PARAGRAPH_NOT_FOUND" | "REFERENCE_PARAGRAPH_AMBIGUOUS" | "REFERENCED_CONTENT_EMPTY";
export type ReferenceConsolidation =
  | { readonly ok: true; readonly content: string }
  | { readonly ok: false; readonly code: ConsolidationFailureCode; readonly message: string };

const DOC_REF_PREFIX = /^(?:>\s*)?Documento de referência:/;

function paragraphs(text: string): { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  const re = /\n[ \t]*\n/g;
  let start = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push({ start, end: m.index, text: text.slice(start, m.index) });
    start = m.index + m[0].length;
  }
  out.push({ start, end: text.length, text: text.slice(start) });
  return out;
}

/** O parágrafo é a referência institucional EXATA emitida pelo composer para este pin (formato do `composer2` docRef). */
export function isReferenceParagraph(paragraph: string, ref: ResolvedReference): boolean {
  const t = paragraph.trim();
  if (!DOC_REF_PREFIX.test(t)) return false;
  if (ref.referenceStatus === "PRELIMINARY") {
    if (!ref.draftStatus) return false;
    return t.endsWith(`— ${preliminaryReferenceText({ revision: ref.revision, draftStatus: ref.draftStatus })}`);
  }
  return t.endsWith(`(${ref.kindLabel} — versão oficial emitida no processo).`);
}

/** Identificação da peça incorporada (sem id técnico no corpo do documento; o hash completo vai na linha de integridade). */
export function referenceIdentification(ref: ResolvedReference, title: string | null): string {
  const cond = ref.referenceStatus === "PRELIMINARY"
    ? `minuta preliminar, versão ${ref.revision}, ainda não emitida oficialmente`
    : `versão oficial emitida (revisão técnica v${ref.revision})`;
  return `**${title ?? ref.kindLabel}**\n\nConteúdo incorporado integralmente a esta exportação: ${cond}.`;
}

export function referenceIntegrityLine(ref: ResolvedReference): string {
  return `_Controle de integridade do conteúdo incorporado (${ref.kindLabel}, SHA-256): ${ref.contentHash}_`;
}

/**
 * Substitui SOMENTE o parágrafo de referência do pin pelo conteúdo exato referenciado. O restante do documento fica idêntico.
 * Reutiliza `embedTrContent` (aninhamento de títulos abaixo do anexo; preserva tabelas, listas e texto).
 */
export function consolidateReference(principalContent: string, ref: ResolvedReference, referencedContent: string): ReferenceConsolidation {
  const { title, body } = embedTrContent(referencedContent);
  if (!body) return { ok: false, code: "REFERENCED_CONTENT_EMPTY", message: `${ref.kindLabel} referenciado está vazio` };
  const hits = paragraphs(principalContent).filter((p) => isReferenceParagraph(p.text, ref));
  if (hits.length === 0) return { ok: false, code: "REFERENCE_PARAGRAPH_NOT_FOUND", message: `a minuta não contém a referência exata ao ${ref.kindLabel}` };
  if (hits.length > 1) return { ok: false, code: "REFERENCE_PARAGRAPH_AMBIGUOUS", message: `a minuta referencia o ${ref.kindLabel} em mais de um ponto` };
  const [hit] = hits;
  const block = `${referenceIdentification(ref, title)}\n\n${body}\n\n${referenceIntegrityLine(ref)}`;
  return { ok: true, content: principalContent.slice(0, hit.start) + block + principalContent.slice(hit.end) };
}

// ─── 4. Manifesto do pacote ────────────────────────────────────────────────────────────────────────────────────────

/** Disponibilidade de uma dependência referenciada (o pacote nunca substitui a versão fixada nem reconstrói conteúdo). */
export type DependencyAvailability =
  | "INCLUDED"
  | "UNAVAILABLE_NOT_FOUND"
  | "UNAVAILABLE_HISTORY_NOT_VERIFIABLE"
  | "UNAVAILABLE_CONTENT_NOT_PRESERVED"
  | "INTEGRITY_FAILURE"
  | "NOT_EMBEDDABLE";

export interface PackageDependency {
  readonly role: string;
  readonly order: number;
  readonly kindLabel: string;
  readonly referenceStatus: ReferenceStatus;
  readonly documentId: string;
  readonly revision: number;
  readonly contentHash: string;
  readonly availability: DependencyAvailability;
  readonly detail?: string;
  /** Caminho do artefato no ZIP quando incluído como SEPARATE_ARTIFACT. */
  readonly artifactPath?: string;
}

export interface PackageArtifact {
  readonly path: string;
  readonly role: "PRINCIPAL" | "PRINCIPAL_CONSOLIDATED" | "REFERENCED_DOCUMENT";
  readonly format: "pdf" | "docx";
  /** Hash binário (bytes do arquivo). Uma NOVA renderização tem bytes próprios (metadados de criação do PDF/DOCX). */
  readonly sha256: string;
  readonly bytes: number;
  /** Hash do CONTEÚDO documental de que o artefato foi renderizado (identidade estável). */
  readonly renderedFromContentSha256: string;
}

export interface PackagePrincipal {
  readonly kind: string;
  readonly draftId: string;
  readonly processId: string;
  readonly revision: number;
  readonly currentRevision: number;
  readonly isCurrentRevision: boolean;
  /** Estado documental: atual (revisão vigente) ou não registrado por revisão no ledger (revisão histórica). */
  readonly documentState: string;
  readonly contentSha256: string;
  readonly historyState: DraftHistoryState;
  readonly composition: null | {
    readonly generationManifestId: string;
    readonly originRevision: number;
    readonly changedAfterComposition: boolean;
    readonly templateIdentityId: string;
    readonly templateRevisionId: string;
    readonly templateSemanticHash: string;
    readonly catalogVersion: string;
    readonly platformPackage: null | { readonly modelKey: string; readonly sourceLogicalVersion: string; readonly sourceSha256: string; readonly candidate: boolean };
    readonly embeddedAnnexes: readonly { readonly id: string; readonly contentHash: string }[];
    /** OPERATIONAL-CLOSURE-01 (Frente B) — sujeito documental pinado no M1 (contrato/parecer); chave ausente nas minutas sem sujeito. */
    readonly subjects?: { readonly contractId?: string; readonly legalOpinionId?: string };
  };
}

export interface DocPackageManifest {
  readonly format: typeof DOC_PACKAGE_FORMAT;
  readonly condition: string;
  readonly mode: "INDIVIDUAL" | "CONSOLIDATED" | "ZIP";
  readonly organizationId: number;
  readonly principal: PackagePrincipal;
  readonly dependencies: readonly PackageDependency[];
  readonly completeness: "COMPLETE" | "INCOMPLETE";
  readonly pendingDependencies: readonly string[];
  /** Identidade do CONTEÚDO do pacote: sha256 canônico de (principal + dependências fixadas + modo). Mesmo snapshot ⇒ mesma identidade. */
  readonly packageContentId: string;
  readonly artifacts: readonly PackageArtifact[];
  /** Metadado operacional (fora da identidade de conteúdo). */
  readonly exportedAt: string;
  readonly notes: readonly string[];
}

export function completenessOf(deps: readonly PackageDependency[]): { completeness: "COMPLETE" | "INCOMPLETE"; pending: string[] } {
  const pending = deps.filter((d) => d.availability !== "INCLUDED")
    .map((d) => `${d.kindLabel} (${d.referenceStatus === "PRELIMINARY" ? `minuta v${d.revision}` : `oficial v${d.revision}`}): ${d.availability}${d.detail ? ` — ${d.detail}` : ""}`);
  return { completeness: pending.length === 0 ? "COMPLETE" : "INCOMPLETE", pending };
}

/** Identidade estável do conteúdo do pacote (independe de bytes renderizados, horário e URL). */
export function packageContentId(input: {
  readonly mode: DocPackageManifest["mode"]; readonly organizationId: number;
  readonly principal: Pick<PackagePrincipal, "draftId" | "revision" | "contentSha256">;
  readonly dependencies: readonly Pick<PackageDependency, "role" | "referenceStatus" | "documentId" | "revision" | "contentHash" | "availability">[];
}): string {
  return `dpk_${sha256(templateCanonicalJson({
    format: DOC_PACKAGE_FORMAT, mode: input.mode, organizationId: input.organizationId,
    principal: { draftId: input.principal.draftId, revision: input.principal.revision, contentSha256: input.principal.contentSha256 },
    dependencies: [...input.dependencies].map((d) => ({ role: d.role, referenceStatus: d.referenceStatus, documentId: d.documentId, revision: d.revision, contentHash: d.contentHash, availability: d.availability }))
      .sort((a, b) => (a.role < b.role ? -1 : a.role > b.role ? 1 : 0)),
  })).slice(0, 40)}`;
}

/** Verifica um manifesto contra os bytes dos artefatos (para quem recebe o ZIP): divergência ⇒ lista não vazia. */
export function verifyPackageArtifacts(manifest: Pick<DocPackageManifest, "artifacts">, files: ReadonlyMap<string, Buffer>): string[] {
  const out: string[] = [];
  for (const a of manifest.artifacts) {
    const buf = files.get(a.path);
    if (!buf) { out.push(`${a.path}: ausente`); continue; }
    if (buf.length !== a.bytes) out.push(`${a.path}: tamanho divergente`);
    if (createHash("sha256").update(buf).digest("hex") !== a.sha256) out.push(`${a.path}: sha256 divergente`);
  }
  return out;
}

/** LEIA-ME legível (servidor público): o que é o pacote, o que contém, o que falta e como conferir. Determinístico. */
export function renderPackageReadme(m: DocPackageManifest): string {
  const L: string[] = [];
  L.push(`PACOTE DOCUMENTAL — ${m.condition}`);
  L.push("");
  L.push("Este pacote contém a minuta EXATA solicitada (sem recomposição, sem nova versão, sem IA) e as peças a que ela se refere.");
  L.push("Não é documento oficial emitido, não comprova aprovação, assinatura nem revisão jurídica.");
  L.push("");
  L.push(`Minuta: ${m.principal.kind.toUpperCase()} — revisão ${m.principal.revision}${m.principal.isCurrentRevision ? " (vigente)" : ` (histórica; vigente: ${m.principal.currentRevision})`}`);
  L.push(`Situação: ${m.completeness === "COMPLETE" ? "COMPLETO — todas as peças referenciadas estão incluídas" : "INCOMPLETO — há peças referenciadas indisponíveis (abaixo)"}`);
  if (m.pendingDependencies.length) {
    L.push("");
    L.push("PENDÊNCIAS:");
    for (const p of m.pendingDependencies) L.push(`  • ${p}`);
  }
  L.push("");
  L.push("ARQUIVOS:");
  for (const a of m.artifacts) L.push(`  • ${a.path} — ${a.format.toUpperCase()} · ${a.bytes} bytes · sha256 ${a.sha256}`);
  L.push("");
  L.push("CONFERÊNCIA: o arquivo manifest.json registra a identidade de cada peça (revisão e SHA-256 do conteúdo) e o SHA-256 de cada");
  L.push("arquivo. O SHA-256 do arquivo muda a cada nova renderização (metadados de criação do PDF/DOCX); o SHA-256 do CONTEÚDO não muda.");
  L.push(`Identidade do conteúdo do pacote: ${m.packageContentId}`);
  return L.join("\n");
}
