/**
 * DOC-EXCELLENCE-01 — exportação EXATA de snapshot preliminar (DOC-EXPORT-01), pacote com anexos (DOC-PACK-01) e manifesto de
 * rastreabilidade (DOC-TRACE-01).
 *
 * Somente LEITURA do domínio documental: não compõe, não chama IA, não grava versão, não altera estado, não emite. O único efeito é o
 * artefato de exportação no Storage (chave por tenant) e o registro de auditoria feito pelo chamador. Reutiliza o renderer institucional
 * (`renderInstitutionalContent` — mesma marca de minuta, cabeçalho, rodapé e paginação da exportação existente), o ledger append-only
 * das minutas, os M1 persistidos e o documento oficial do Document Engine. Domínio puro em `domain/draftSnapshotPackage.ts`.
 *
 * Segurança: tenant-scoped em todas as leituras (outro órgão ≡ inexistente); o rascunho precisa ser DESTE processo e DESTE tipo; a
 * referência preliminar precisa ser do MESMO processo; a oficial, do mesmo processo e com hash/versão idênticos ao pin do M1. Falha de
 * integridade ⇒ recusa da peça (fail-closed), nunca substituição por "latest".
 */
import { createHash, randomBytes } from "crypto";
import archiver from "archiver";
import { getDraftById, listDraftEditsWithContent, listDraftsByProcessKind } from "../db/draftRevisions";
import { listManifestsForGeneratedDocument } from "../db/institutionalTemplates/manifests";
import { getOfficialDocument } from "../db/officialDocuments";
import {
  DOC_PACKAGE_FORMAT, completenessOf, consolidateReference, draftRevisionHashes, findCompositionOrigin, packageContentId,
  renderPackageReadme, resolveDraftSnapshot,
  type DependencyAvailability, type DocPackageManifest, type DraftSnapshot, type PackageArtifact, type PackageDependency,
  type PackagePrincipal, type ResolvedReference, type SnapshotFailureCode,
} from "../domain/draftSnapshotPackage";
import { DOC_REF_KIND_LABEL } from "../domain/institutionalTemplates/composer2";
import { PRELIMINARY_DRAFT_KIND } from "../domain/institutionalTemplates/preliminaryReference";
import type { CompositionManifest } from "../domain/institutionalTemplates/manifest";
import { displayLateBoundForDraft } from "../domain/institutionalTemplates/lifecycleLateBound";
import { UNISSUED_DRAFT_MARKING } from "@shared/documentMarkers";
import { MODEL_PACKAGES } from "./institutionalTemplates/modelPackages";
import { renderInstitutionalContent } from "./documentEngineService";
import type { InstitutionalMeta } from "./documentConverter";
import { resolveInstitutionalIdentity } from "./institutionalIdentityService";
import { assertStorageUsable, storagePut, storageSignedUrl } from "../storage";
import { sanitizeExportBaseName } from "./documentExportService";
import { draftSubjectKeyOf } from "./institutionalTemplates/adapters/draftAdapter";

export type SnapshotKind = "dfd" | "etp" | "tr" | "edital" | "pesquisa_precos" | "projeto_basico"
  // Frente E — demais macrogrupos do motor compartilhado (mesmo renderer institucional; nenhum renderer por tipo).
  | "contrato" | "aditivo" | "apostilamento" | "rescisao" | "parecer_inicial" | "instrucao_direta";
export type SnapshotMode = "INDIVIDUAL" | "CONSOLIDATED" | "ZIP";
export type SnapshotFormat = "pdf" | "docx";

export const SNAPSHOT_DOC_TITLES: Readonly<Record<SnapshotKind, string>> = {
  dfd: "DFD — Documento de Formalização da Demanda",
  etp: "ETP — Estudo Técnico Preliminar",
  tr: "TR — Termo de Referência",
  edital: "Edital",
  pesquisa_precos: "Relatório de Pesquisa de Preços",
  projeto_basico: "Projeto Básico",
  contrato: "Contrato",
  aditivo: "Termo Aditivo",
  apostilamento: "Termo de Apostilamento",
  rescisao: "Termo de Extinção Contratual",
  parecer_inicial: "Parecer Jurídico",
  instrucao_direta: "Instrução da Contratação Direta",
};
/** Tipos exportáveis em ordem de apresentação (fonte única para a rota e a tela). */
export const SNAPSHOT_KINDS: readonly SnapshotKind[] = Object.keys(SNAPSHOT_DOC_TITLES) as SnapshotKind[];
const STATUS_LABEL: Readonly<Record<string, string>> = { rascunho: "RASCUNHO", em_revisao: "EM REVISÃO", aprovado: "APROVADO", rejeitado: "REJEITADO" };
/** Tipo oficial do Document Engine → rótulo institucional da referência (o mesmo que o composer usa no texto). */
const OFFICIAL_TYPE_LABEL: Readonly<Record<string, string>> = {
  tr: DOC_REF_KIND_LABEL.TR, etp: DOC_REF_KIND_LABEL.ETP, dfd: DOC_REF_KIND_LABEL.DFD, edital: DOC_REF_KIND_LABEL.EDITAL, pesquisa_precos: DOC_REF_KIND_LABEL.PESQUISA, projeto_basico: DOC_REF_KIND_LABEL.PROJETO_BASICO,
  contrato: DOC_REF_KIND_LABEL.CONTRATO, parecer_inicial: DOC_REF_KIND_LABEL.PARECER, parecer_final: DOC_REF_KIND_LABEL.PARECER,
};
const MIME: Readonly<Record<SnapshotFormat | "zip", string>> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  zip: "application/zip",
};
/** Limite defensivo do pacote (bytes somados dos artefatos) — documentos textuais; nunca uploads binários. */
export const SNAPSHOT_PACKAGE_MAX_BYTES = 40 * 1024 * 1024;

/** Recusa governada (o router traduz para TRPCError). */
export class SnapshotExportError extends Error {
  constructor(readonly code: "NOT_FOUND" | "PRECONDITION_FAILED" | "CONFLICT", readonly reason: string, message: string) {
    super(message);
    this.name = "SnapshotExportError";
  }
}

const SNAPSHOT_FAILURE_STATUS: Readonly<Record<SnapshotFailureCode, SnapshotExportError["code"]>> = {
  DRAFT_HISTORY_NOT_VERIFIABLE: "PRECONDITION_FAILED",
  SNAPSHOT_REVISION_NOT_FOUND: "NOT_FOUND",
  SNAPSHOT_CONTENT_UNAVAILABLE: "PRECONDITION_FAILED",
  SNAPSHOT_INTEGRITY_FAILURE: "PRECONDITION_FAILED",
  SNAPSHOT_PIN_MISMATCH: "CONFLICT",
};
const SNAPSHOT_FAILURE_AVAILABILITY: Readonly<Record<SnapshotFailureCode, DependencyAvailability>> = {
  DRAFT_HISTORY_NOT_VERIFIABLE: "UNAVAILABLE_HISTORY_NOT_VERIFIABLE",
  SNAPSHOT_REVISION_NOT_FOUND: "UNAVAILABLE_NOT_FOUND",
  SNAPSHOT_CONTENT_UNAVAILABLE: "UNAVAILABLE_CONTENT_NOT_PRESERVED",
  SNAPSHOT_INTEGRITY_FAILURE: "INTEGRITY_FAILURE",
  SNAPSHOT_PIN_MISMATCH: "INTEGRITY_FAILURE",
};

/** Portas de efeito (substituíveis em teste). Produção: renderer institucional + Storage Service. */
export interface SnapshotExportPorts {
  render(content: string, meta: InstitutionalMeta, format: SnapshotFormat): Promise<Buffer>;
  store(key: string, data: Buffer, mime: string, downloadFileName: string, disposition: "attachment" | "inline"): Promise<string>;
  institutionalFooter(organizationId: number): Promise<string>;
  now(): Date;
}

export const DEFAULT_SNAPSHOT_PORTS: SnapshotExportPorts = {
  render: (content, meta, format) => renderInstitutionalContent({ content, meta, format }),
  async store(key, data, mime, downloadFileName, disposition) {
    assertStorageUsable();
    await storagePut(key, data, mime);
    return (await storageSignedUrl(key, 3600, downloadFileName, disposition)).url;
  },
  institutionalFooter: (orgId) => resolveInstitutionalIdentity(orgId).then((i) => i.footerText ?? "").catch(() => ""),
  now: () => new Date(),
};

export interface SnapshotExportInput {
  readonly organizationId: number;
  readonly processId: string;
  readonly kind: SnapshotKind;
  readonly pin: { readonly documentId: string; readonly revision: number; readonly contentHash: string };
  readonly mode: SnapshotMode;
  /** INDIVIDUAL/CONSOLIDATED: formato do arquivo; ZIP: formatos incluídos (default PDF e DOCX). */
  readonly formats: readonly SnapshotFormat[];
  readonly disposition?: "attachment" | "inline";
  /** Dados de apresentação já resolvidos pelo chamador (órgão, processo). */
  readonly presentation: { readonly organizationName?: string; readonly processNumber: string; readonly object?: string; readonly notices?: readonly string[] };
  readonly exportedAtLabel: string;
}

export interface SnapshotExportResult {
  readonly url: string;
  readonly fileName: string;
  readonly mode: SnapshotMode;
  readonly format: SnapshotFormat | "zip";
  /** sha256 dos bytes entregues (arquivo único ou ZIP). */
  readonly artifactHash: string;
  readonly manifest: DocPackageManifest;
}

interface LoadedSnapshot {
  readonly draft: NonNullable<Awaited<ReturnType<typeof getDraftById>>>;
  readonly snapshot: DraftSnapshot;
  readonly revisionHashes: readonly string[];
}

async function loadSnapshot(
  organizationId: number, processId: string, kind: string, pin: { documentId: string; revision: number; contentHash: string },
): Promise<LoadedSnapshot | { failure: SnapshotFailureCode | "NOT_FOUND"; message: string }> {
  const draft = await getDraftById(organizationId, pin.documentId);
  if (!draft || draft.processId !== processId || draft.kind !== kind) return { failure: "NOT_FOUND", message: "minuta não encontrada neste processo" };
  const entries = await listDraftEditsWithContent(organizationId, draft.id);
  const governedOrigin = draft.authorUserId !== null;
  const res = resolveDraftSnapshot({ currentContent: draft.content, entries, governedOrigin, revision: pin.revision, expectedContentHash: pin.contentHash });
  if (!res.ok) return { failure: res.code, message: res.message };
  return { draft, snapshot: res.snapshot, revisionHashes: draftRevisionHashes(draft.content, entries, governedOrigin) ?? [] };
}

type PlatformPackageRef = NonNullable<PackagePrincipal["composition"]>["platformPackage"];

function platformPackageOf(catalogVersion: string): PlatformPackageRef {
  const p = MODEL_PACKAGES.find((x) => x.catalog.version === catalogVersion);
  return p ? { modelKey: p.modelKey, sourceLogicalVersion: p.provenance.sourceLogicalVersion, sourceSha256: p.provenance.sourceSha256, candidate: p.candidate === true } : null;
}

interface Dep { readonly dep: PackageDependency; readonly ref: ResolvedReference; readonly content: string | null; readonly title: string }

async function resolveDependencies(organizationId: number, processId: string, m1: CompositionManifest | null): Promise<Dep[]> {
  if (!m1) return [];
  const out: Dep[] = [];
  for (const p of m1.preliminaryDocRefs ?? []) {
    const ref: ResolvedReference = {
      role: p.role, order: p.order, kindLabel: DOC_REF_KIND_LABEL[p.kind], referenceStatus: "PRELIMINARY", documentId: p.documentId,
      revision: p.revision, contentHash: p.contentHash, draftStatus: p.draftStatus,
    };
    const draftKind = PRELIMINARY_DRAFT_KIND[p.kind];
    let availability: DependencyAvailability = "INCLUDED";
    let detail: string | undefined;
    let content: string | null = null;
    if (!draftKind) { availability = "NOT_EMBEDDABLE"; detail = "tipo de referência sem minuta canônica"; }
    else {
      const loaded = await loadSnapshot(organizationId, processId, draftKind, { documentId: p.documentId, revision: p.revision, contentHash: p.contentHash });
      if ("failure" in loaded) {
        availability = loaded.failure === "NOT_FOUND" ? "UNAVAILABLE_NOT_FOUND" : SNAPSHOT_FAILURE_AVAILABILITY[loaded.failure];
        detail = loaded.message;
      } else content = loaded.snapshot.content;
    }
    out.push({ ref, content, title: p.title, dep: { role: p.role, order: p.order, kindLabel: ref.kindLabel, referenceStatus: "PRELIMINARY", documentId: p.documentId, revision: p.revision, contentHash: p.contentHash, availability, ...(detail ? { detail } : {}) } });
  }
  for (const o of m1.officialDocRefs) {
    const od = await getOfficialDocument(o.documentId, organizationId);
    const kindLabel = (od && OFFICIAL_TYPE_LABEL[od.documentType]) ?? "Documento de referência";
    const ref: ResolvedReference = { role: o.role, order: o.order, kindLabel, referenceStatus: "OFFICIAL", documentId: o.documentId, revision: o.version, contentHash: o.contentHash };
    let availability: DependencyAvailability = "INCLUDED";
    let detail: string | undefined;
    if (!od || od.origin !== processId) { availability = "UNAVAILABLE_NOT_FOUND"; detail = "versão oficial não encontrada neste processo"; }
    else if (od.version !== o.version || createHash("sha256").update(od.content ?? "").digest("hex") !== o.contentHash) {
      availability = "INTEGRITY_FAILURE"; detail = "a versão oficial armazenada não confere com a referência fixada";
    }
    out.push({ ref, content: availability === "INCLUDED" ? od!.content : null, title: o.title, dep: { role: o.role, order: o.order, kindLabel, referenceStatus: "OFFICIAL", documentId: o.documentId, revision: o.version, contentHash: o.contentHash, availability, ...(detail ? { detail } : {}) } });
  }
  return out.sort((a, b) => a.dep.order - b.dep.order || (a.dep.role < b.dep.role ? -1 : 1));
}

function metaFor(input: SnapshotExportInput, title: string, statusLabel: string, version: number, footer: string): InstitutionalMeta {
  return {
    organizationName: input.presentation.organizationName, documentTitle: title, processNumber: input.presentation.processNumber,
    object: input.presentation.object, statusLabel, isDraft: true, draftMarking: UNISSUED_DRAFT_MARKING,
    notices: [...(input.presentation.notices ?? [])], version, exportedAtLabel: input.exportedAtLabel, institutionalFooter: footer,
  };
}

const sha256Buf = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

async function zipBuffer(files: readonly { path: string; data: Buffer }[]): Promise<Buffer> {
  const archive = archiver("zip", { zlib: { level: 9 } });
  const chunks: Buffer[] = [];
  archive.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => { archive.on("end", () => resolve(Buffer.concat(chunks))); archive.on("error", reject); });
  // Data fixa nas entradas: a listagem do ZIP não depende do relógio (os bytes dos PDF/DOCX internos continuam próprios de cada renderização).
  const date = new Date("2000-01-01T00:00:00Z");
  for (const f of files) archive.append(f.data, { name: f.path, date });
  await archive.finalize();
  return done;
}

/**
 * Exporta o snapshot exato (INDIVIDUAL), o consolidado com as peças referenciadas incorporadas (CONSOLIDATED; recusado se alguma peça
 * obrigatória estiver indisponível) ou o pacote ZIP (artefatos separados + consolidado quando completo + manifest.json + LEIA-ME.txt).
 */
/**
 * OPERATIONAL-READINESS-02 (C1) — identidade da minuta VIGENTE para a exportação evolutiva (R05-P2-01: "Versão: 1"/`rascunho_v1` fixos).
 * Revisão = posição no histórico VERIFICÁVEL do rascunho (mesma regra do diálogo de exportação por revisão exata); histórico não
 * verificável ⇒ `null` (nenhum número é atribuído por presunção). Não renumera, não grava, não muda conteúdo nem hash.
 */
export interface DraftExportIdentity {
  readonly revision: number | null;
  readonly contentSha256: string;
}
export function draftExportIdentityLabels(id: DraftExportIdentity): { fileSuffix: string; revisionLabel: string; contentIdLabel: string } {
  return {
    fileSuffix: id.revision !== null ? `_r${id.revision}` : "",
    revisionLabel: id.revision !== null ? `${id.revision} (vigente; minuta não emitida)` : "não verificável no histórico (nenhum número atribuído)",
    contentIdLabel: id.contentSha256.slice(0, 12),
  };
}
export async function describeCurrentDraftIdentity(organizationId: number, draftId: string, content: string): Promise<DraftExportIdentity> {
  const contentSha256 = createHash("sha256").update(content).digest("hex");
  try {
    const draft = await getDraftById(organizationId, draftId);
    if (!draft || draft.content !== content) return { revision: null, contentSha256 };
    const entries = await listDraftEditsWithContent(organizationId, draft.id);
    const hashes = draftRevisionHashes(draft.content, entries, draft.authorUserId !== null);
    return { revision: hashes && hashes.length > 0 ? hashes.length : null, contentSha256 };
  } catch (err) {
    // Seguro (nenhum número é inventado), mas não silencioso: a falha de leitura do histórico fica observável.
    console.warn(`[draft-export-identity] histórico indisponível tenant=${organizationId} draft=${draftId} erro=${err instanceof Error ? err.name : "desconhecido"}`);
    return { revision: null, contentSha256 };
  }
}

export async function exportDraftSnapshot(input: SnapshotExportInput, ports: SnapshotExportPorts = DEFAULT_SNAPSHOT_PORTS): Promise<SnapshotExportResult> {
  const loaded = await loadSnapshot(input.organizationId, input.processId, input.kind, input.pin);
  if ("failure" in loaded) {
    if (loaded.failure === "NOT_FOUND") throw new SnapshotExportError("NOT_FOUND", "DRAFT_NOT_FOUND", "Minuta não encontrada neste processo.");
    throw new SnapshotExportError(SNAPSHOT_FAILURE_STATUS[loaded.failure], loaded.failure, loaded.message);
  }
  const { draft, snapshot, revisionHashes } = loaded;
  const stored = await listManifestsForGeneratedDocument(input.organizationId, draft.id);
  const origin = findCompositionOrigin(revisionHashes, snapshot.revision,
    stored.map((s) => ({ id: s.manifest.id, stage: s.manifest.stage, composedOutputHash: s.manifest.composedOutputHash, m: s.manifest })));
  const m1 = origin?.manifest.m ?? null;
  const deps = await resolveDependencies(input.organizationId, input.processId, m1);
  const { completeness, pending } = completenessOf(deps.map((d) => d.dep));

  const principal: PackagePrincipal = {
    kind: input.kind, draftId: draft.id, processId: draft.processId, revision: snapshot.revision, currentRevision: snapshot.currentRevision,
    isCurrentRevision: snapshot.isCurrent, documentState: snapshot.isCurrent ? draft.status : "NAO_REGISTRADO_POR_REVISAO",
    contentSha256: snapshot.contentHash, historyState: snapshot.historyState,
    composition: m1 && origin ? {
      generationManifestId: m1.id, originRevision: origin.originRevision, changedAfterComposition: origin.changedAfterComposition,
      templateIdentityId: m1.templateIdentityId, templateRevisionId: m1.templateRevisionId, templateSemanticHash: m1.templateSemanticHash,
      catalogVersion: m1.catalogVersion, platformPackage: platformPackageOf(m1.catalogVersion), embeddedAnnexes: m1.annexes.map((a) => ({ id: a.id, contentHash: a.contentHash })),
      ...(m1.subjects ? { subjects: m1.subjects } : {}),
    } : null,
  };

  const footer = await ports.institutionalFooter(input.organizationId);
  const title = SNAPSHOT_DOC_TITLES[input.kind];
  const statusLabel = snapshot.isCurrent ? (STATUS_LABEL[draft.status] ?? draft.status.toUpperCase()) : "REVISÃO HISTÓRICA";
  const baseName = sanitizeExportBaseName(`${input.kind.toUpperCase()}_${input.presentation.processNumber.replace(/\//g, "-")}_minuta_r${snapshot.revision}`);

  // Consolidado: TODAS as peças referenciadas incorporadas, na ordem do modelo. Incompleto ⇒ nunca se declara consolidado.
  const consolidate = (): string | { error: string } => {
    let content = snapshot.content;
    for (const d of deps) {
      if (d.dep.availability !== "INCLUDED" || d.content === null) return { error: `peça indisponível — ${d.dep.kindLabel}: ${d.dep.availability}` };
      const r = consolidateReference(content, d.ref, d.content);
      if (!r.ok) return { error: `${r.code}: ${r.message}` };
      content = r.content;
    }
    return content;
  };

  const notes: string[] = [
    "Minuta exportada exatamente como registrada (sem recomposição, sem IA, sem nova versão).",
    "Não é documento oficial emitido; não comprova aprovação, assinatura ou revisão jurídica.",
  ];
  if (principal.composition?.changedAfterComposition) notes.push("A revisão exportada foi alterada depois da composição pelo modelo; as referências são as da composição de origem.");
  if (!principal.composition) notes.push("Revisão sem composição por modelo institucional registrada: nenhuma peça referenciada é deduzida.");

  const disposition = input.disposition ?? "attachment";
  const exportedAt = ports.now().toISOString();
  const render = async (content: string, fmt: SnapshotFormat, docTitle: string, status: string, version: number) =>
    ports.render(displayLateBoundForDraft(content), metaFor(input, docTitle, status, version, footer), fmt);

  if (input.mode !== "ZIP") {
    const fmt = input.formats[0] ?? "pdf";
    let content = snapshot.content;
    if (input.mode === "CONSOLIDATED") {
      if (deps.length === 0) throw new SnapshotExportError("PRECONDITION_FAILED", "NO_REFERENCES", "Esta minuta não referencia outras peças: use a exportação individual.");
      const c = consolidate();
      if (typeof c !== "string") throw new SnapshotExportError("PRECONDITION_FAILED", "PACKAGE_INCOMPLETE", `Consolidado indisponível: ${c.error}. Exporte a minuta individual (com as pendências identificadas) ou o pacote.`);
      content = c;
    }
    const buf = await render(content, fmt, title, statusLabel, snapshot.revision);
    const fileName = `${baseName}${input.mode === "CONSOLIDATED" ? "_consolidado" : ""}.${fmt}`;
    const artifact: PackageArtifact = { path: fileName, role: input.mode === "CONSOLIDATED" ? "PRINCIPAL_CONSOLIDATED" : "PRINCIPAL", format: fmt, sha256: sha256Buf(buf), bytes: buf.length, renderedFromContentSha256: createHash("sha256").update(content).digest("hex") };
    const manifest: DocPackageManifest = {
      format: DOC_PACKAGE_FORMAT, condition: UNISSUED_DRAFT_MARKING, mode: input.mode, organizationId: input.organizationId, principal,
      dependencies: deps.map((d) => d.dep), completeness, pendingDependencies: pending,
      packageContentId: packageContentId({ mode: input.mode, organizationId: input.organizationId, principal, dependencies: deps.map((d) => d.dep) }),
      artifacts: [artifact], exportedAt, notes,
    };
    const key = `exports/minuta/${input.organizationId}/${ports.now().getTime()}_${randomBytes(4).toString("hex")}_${fileName}`;
    const url = await ports.store(key, buf, MIME[fmt], fileName, disposition);
    return { url, fileName, mode: input.mode, format: fmt, artifactHash: artifact.sha256, manifest };
  }

  // ZIP — artefatos separados (SEPARATE_ARTIFACT) + consolidado (EMBEDDED) quando completo + manifesto + LEIA-ME.
  const formats: SnapshotFormat[] = input.formats.length ? [...new Set(input.formats)] : ["pdf", "docx"];
  const files: { path: string; data: Buffer }[] = [];
  const artifacts: PackageArtifact[] = [];
  const contentSha = (s: string) => createHash("sha256").update(s).digest("hex");
  const add = (path: string, role: PackageArtifact["role"], fmt: SnapshotFormat, data: Buffer, fromContent: string) => {
    files.push({ path, data });
    artifacts.push({ path, role, format: fmt, sha256: sha256Buf(data), bytes: data.length, renderedFromContentSha256: contentSha(fromContent) });
  };
  for (const fmt of formats) add(`01_${baseName}.${fmt}`, "PRINCIPAL", fmt, await render(snapshot.content, fmt, title, statusLabel, snapshot.revision), snapshot.content);
  const depsOut: PackageDependency[] = [];
  let n = 2;
  for (const d of deps) {
    if (d.dep.availability !== "INCLUDED" || d.content === null) { depsOut.push(d.dep); continue; }
    const seg = sanitizeExportBaseName(`${String(n).padStart(2, "0")}_${d.ref.kindLabel}_${d.ref.referenceStatus === "PRELIMINARY" ? `minuta_r${d.ref.revision}` : `oficial_v${d.ref.revision}`}`).replace(/ /g, "_");
    n++;
    let firstPath: string | undefined;
    for (const fmt of formats) {
      const path = `${seg}.${fmt}`;
      firstPath ??= path;
      const status = d.ref.referenceStatus === "PRELIMINARY" ? "MINUTA REFERENCIADA" : "VERSÃO OFICIAL REFERENCIADA";
      add(path, "REFERENCED_DOCUMENT", fmt, await render(d.content, fmt, d.title || d.ref.kindLabel, status, d.ref.revision), d.content);
    }
    depsOut.push({ ...d.dep, artifactPath: firstPath });
  }
  if (deps.length > 0 && completeness === "COMPLETE") {
    const c = consolidate();
    if (typeof c === "string") for (const fmt of formats) add(`00_${baseName}_consolidado.${fmt}`, "PRINCIPAL_CONSOLIDATED", fmt, await render(c, fmt, title, statusLabel, snapshot.revision), c);
    else notes.push(`Consolidado não gerado: ${c.error}`);
  }
  const total = files.reduce((s, f) => s + f.data.length, 0);
  if (total > SNAPSHOT_PACKAGE_MAX_BYTES) throw new SnapshotExportError("PRECONDITION_FAILED", "PACKAGE_TOO_LARGE", "Pacote acima do limite permitido.");
  const manifest: DocPackageManifest = {
    format: DOC_PACKAGE_FORMAT, condition: UNISSUED_DRAFT_MARKING, mode: "ZIP", organizationId: input.organizationId, principal,
    dependencies: depsOut, completeness, pendingDependencies: pending,
    packageContentId: packageContentId({ mode: "ZIP", organizationId: input.organizationId, principal, dependencies: depsOut }),
    artifacts, exportedAt, notes,
  };
  files.push({ path: "manifest.json", data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8") });
  files.push({ path: "LEIA-ME.txt", data: Buffer.from(`${renderPackageReadme(manifest)}\n`, "utf8") });
  const zip = await zipBuffer(files);
  const fileName = `${baseName}_pacote.zip`;
  const key = `exports/minuta/${input.organizationId}/${ports.now().getTime()}_${randomBytes(4).toString("hex")}_${fileName}`;
  const url = await ports.store(key, zip, MIME.zip, fileName, "attachment");
  return { url, fileName, mode: "ZIP", format: "zip", artifactHash: sha256Buf(zip), manifest };
}

// ─── Alvos de exportação (leitura para a tela: pin exato de cada revisão) ────────────────────────────────────────────

export interface DraftExportRevision {
  readonly revision: number;
  readonly contentHash: string;
  readonly isCurrent: boolean;
  /** O conteúdo EXATO desta revisão está preservado e confere com o hash do ledger (exportável). */
  readonly contentAvailable: boolean;
  /** Peças que a composição de origem desta revisão referencia (0 ⇒ consolidado não se aplica). */
  readonly referenceCount: number;
  /** A revisão foi alterada depois da composição de origem (as referências seguem as do M1 de origem). */
  readonly changedAfterComposition: boolean;
}

export interface DraftExportTarget {
  readonly kind: SnapshotKind;
  readonly title: string;
  readonly documentId: string;
  readonly status: string;
  /** `null` ⇒ histórico não verificável: nenhuma revisão é atribuída por presunção e a exportação exata é recusada. */
  readonly currentRevision: number | null;
  readonly historyState: string;
  readonly revisions: readonly DraftExportRevision[];
  /** OPERATIONAL-CLOSURE-01 (Frente B) — sujeito documental da minuta (`contract:<id>` / `opinion:<id>`); ausente nos tipos sem sujeito. */
  readonly subject?: string;
}

/**
 * Pins EXATOS (documento, revisão, hash) das minutas do processo para a tela de exportação. Somente leitura; tenant-scoped; o rascunho
 * é o canônico do processo+tipo. Não recompõe, não grava, não chama IA. A tela envia de volta exatamente um destes pins.
 */
export async function describeDraftExportTargets(organizationId: number, processId: string, kinds: readonly SnapshotKind[]): Promise<DraftExportTarget[]> {
  const out: DraftExportTarget[] = [];
  for (const kind of kinds) for (const draft of await listDraftsByProcessKind(organizationId, processId, kind)) {
    const subjectKey = draftSubjectKeyOf(draft.sources);
    const subject = subjectKey ? { subject: subjectKey } : {};
    const entries = await listDraftEditsWithContent(organizationId, draft.id);
    const governedOrigin = draft.authorUserId !== null;
    const hashes = draftRevisionHashes(draft.content, entries, governedOrigin);
    if (!hashes) {
      const probe = resolveDraftSnapshot({ currentContent: draft.content, entries, governedOrigin, revision: 1 });
      out.push({ kind, title: draft.title, documentId: draft.id, status: draft.status, currentRevision: null, historyState: probe.ok ? probe.snapshot.historyState : "NOT_VERIFIABLE", revisions: [], ...subject });
      continue;
    }
    const stored = await listManifestsForGeneratedDocument(organizationId, draft.id);
    const digests = stored.map((s) => ({ id: s.manifest.id, stage: s.manifest.stage, composedOutputHash: s.manifest.composedOutputHash, m: s.manifest }));
    const current = hashes.length;
    const revisions: DraftExportRevision[] = hashes.map((contentHash, i) => {
      const revision = i + 1;
      const snap = resolveDraftSnapshot({ currentContent: draft.content, entries, governedOrigin, revision, expectedContentHash: contentHash });
      const origin = findCompositionOrigin(hashes, revision, digests);
      const m = origin?.manifest.m;
      return {
        revision, contentHash, isCurrent: revision === current, contentAvailable: snap.ok,
        referenceCount: m ? (m.preliminaryDocRefs?.length ?? 0) + m.officialDocRefs.length : 0,
        changedAfterComposition: origin?.changedAfterComposition ?? false,
      };
    });
    const head = resolveDraftSnapshot({ currentContent: draft.content, entries, governedOrigin, revision: current });
    out.push({ kind, title: draft.title, documentId: draft.id, status: draft.status, currentRevision: current, historyState: head.ok ? head.snapshot.historyState : "NOT_VERIFIABLE", revisions: revisions.reverse(), ...subject });
  }
  return out;
}

