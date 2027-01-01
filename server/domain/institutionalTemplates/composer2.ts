/**
 * Institutional Templates — COMPOSER para `tpl-ast/2` + `tpl-catalog/2`.
 *
 * Mesmo contrato do composer v1 (pin exato, tenant, valores só pelo catálogo, DSL fechada, IA só em `aiSlot`, M1 selado,
 * puro e determinístico); acrescenta o que o AST v2 exige, SEM nenhum conhecimento de modalidade/plataforma/modelo:
 *
 *   1. EXPANSÃO: avalia condicionais (`conditional`) e grupos excludentes (`choice`), resolve valores e tabelas dinâmicas,
 *      e produz uma árvore já "achatada" — só o que será renderizado. Remissões (`xref`) ficam simbólicas.
 *   2. NUMERAÇÃO: seções `auto` e parágrafos `numbered` recebem número hierárquico (`1`, `1.1`, `1.2`, `2`…) contando só
 *      o que SOBROU depois das condicionais; anexos recebem numeral romano pela posição entre os anexos renderizados,
 *      ordenados por `order` (independe de onde aparecem no AST).
 *   3. SERIALIZAÇÃO: resolve cada `xref` pelo número final. Remissão para âncora que NÃO foi renderizada ⇒ falha fechada
 *      (`XREF_TARGET_NOT_RENDERED`): o autor protege a remissão com a mesma condição do alvo. Nunca sobra "item 15.4" literal.
 *
 * Valores de CONTROLE (`renderable=false`) participam de condições e validações (`requiredWhen`) e nunca viram texto.
 * Mesma entrada canônica ⇒ mesmo texto, mesmo `composedOutputHash`, mesmo `manifestHash`.
 */
import { SUGGESTION_MARK, fieldSuggestionKey, suggestionText } from "./assistedDraft";
import { slotPolicy } from "./slotResolution";
import { preliminaryReferenceText, type PreliminaryDocumentPin, type PreliminaryDocumentReference } from "./preliminaryReference";
import { BUDGET_VARIABLE, assessBudgetItemsCoherence, budgetItemsDivergenceMark, type BudgetItemsCoherence } from "./budgetItemsCoherence";
import { flagUnverifiedAmounts } from "../aiNumericAuthority";
import { sha256Hex } from "../canonicalJson";
import {
  referencedVariables2, templateRequirements2, type DocRefKind2, type Inline2, type TemplateAST2, type TemplateNode2,
} from "./ast2";
import { isAstV2, isCatalogV2 } from "./astVersions";
import type {
  AiNarrativeOutput, CanonicalSourceSnapshot, ComposedDocument, ComposeIssue, ComposeResult, OfficialDocumentPin,
  ProtectedFragment, StructuralBlock, TemplateComposeRequest,
} from "./composer";
import {
  cell, deepFreeze, inlineText, isAbsent, manifestSourceRefs, narrativeWordCount, neutralizeNarrative,
  PENDING_AI_SLOT_MARK, pinIssues, pinsAndNarrativesCheck, readCatalogPath, sealComposedManifest,
} from "./composerShared";
import { conditionVariables, evaluateCondition2, type Cond2 } from "./conditionalDsl2";
import { evaluateModelRules, ruleVariables, validateModelRules } from "./modelRules";
import type { AiNarrativeRef, AnnexRef, ConditionalDecisionRef, DeferredPublicationRef, OfficialDocumentReference } from "./manifest";
import { LATE_BOUND_PENDING, isLateBoundVariable, lateBoundMarker, type LateBoundRef } from "./lifecycleLateBound";
import { CONTENT_PENDING_VARIABLES, isContentPendingVariable } from "./contentPending";
import { countReviewMarks, officialDocumentKey, slotInformationKey, textOnlyKey, type DraftMarkerKind, type DraftMarkerRef } from "./draftMarkers";
import { guardUnprovenClaims, unprovenClaimKeys } from "./unprovenClaims";
import { validateTemplateRevision } from "./revision";
import { templateHash } from "./semanticHash";
import { organizationIssues, sameOrganizationIssues } from "./tenant";
import { isOrgId, type OrgId } from "./types";
import { formatScalar, formatValue2, normalizeTableRowsForDraft, normalizeValue2 } from "./valueTypes2";
import {
  controlVariables2, draftCellMark, draftGapMark, draftReferenceGapMark, isDeferrableGap, isRegistryFormatGap, profileSuggestionMark, registryFormatMark, type ProgressiveScope, labelOfVariable, pendingDecisionMark, pendingXrefMark,
} from "./progressiveDraft";
import type { DraftGaps } from "./composer";
import { findVariable2, isDeferredPublication, type VariableCatalog2, type VariableDef2, type VariableSource2 } from "./variableCatalog2";

/** Nome institucional do tipo documental referenciado (apresentação do docRef). */
export const DOC_REF_KIND_LABEL: Readonly<Record<DocRefKind2, string>> = {
  TR: "Termo de Referência", ETP: "Estudo Técnico Preliminar", DFD: "Documento de Formalização da Demanda", ANNEX: "Anexo",
  EDITAL: "Edital", CONTRATO: "Contrato", PARECER: "Parecer jurídico", ATA: "Ata de registro de preços", PESQUISA: "Relatório de Pesquisa de Preços",
  PROJETO_BASICO: "Projeto Básico",
};

// ─── Resolução de variáveis (catálogo v2) ───────────────────────────────────────────────────────────────────────────

export interface ResolvedVariables2 {
  readonly values: Readonly<Record<string, unknown>>;
  /** Fontes do catálogo efetivamente consultadas (ordenadas). */
  readonly usedSources: readonly VariableSource2[];
  /** Campos de SISTEMA late-bound (ciclo de vida): não vêm de fonte alguma; o valor só nasce no ato oficial de emissão. */
  readonly lateBound: readonly string[];
  /** Dados de publicação diferidos consultados (DEFERRED × RESOLVED), em ordem por variável. */
  readonly deferredPublication: readonly DeferredPublicationRef[];
  /** HOM20-COMP-01 — lacunas da minuta PROGRESSIVA (vazias no modo STRICT). */
  readonly gaps: DraftGaps;
}

/** HOM20-COMP-01 — modo PROGRESSIVE: variáveis de controle do modelo (decisões que governam a forma do documento). */
export interface ProgressiveOptions {
  readonly controls: ReadonlySet<string>;
  /** DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — ampliação concedida pelo servidor por tipo documental (vazio ⇒ comportamento anterior). */
  readonly scope?: ProgressiveScope;
}

/**
 * Resolve as variáveis referenciadas pelo AST (e as exigidas por `requiredWhen`) a partir dos snapshots canônicos.
 * Ausente + obrigatória ⇒ MISSING_REQUIRED; ausente + `requiredWhen` verdadeira ⇒ MISSING_REQUIRED (exceto pendência INFORMATIVA de
 * conteúdo — `contentPending.ts`: nunca bloqueia nem é inventada; o texto traz o marcador governado); valor fora do
 * contrato do tipo ⇒ VALUE_TYPE_INVALID (linhas de tabela: TABLE_ROWS_INVALID); snapshot de outro tenant ⇒ CROSS_TENANT_REFERENCE.
 */
export function resolveTemplateVariables2(
  organizationId: OrgId,
  catalog: VariableCatalog2,
  names: readonly string[],
  sources: Partial<Readonly<Record<VariableSource2, CanonicalSourceSnapshot>>>,
  progressive?: ProgressiveOptions,
): ComposeResult<ResolvedVariables2> {
  const issues: ComposeIssue[] = [];
  for (const [key, snap] of Object.entries(sources) as [VariableSource2, CanonicalSourceSnapshot | undefined][]) {
    if (!snap) continue;
    if (!isOrgId(snap.organizationId)) issues.push({ code: "ORGANIZATION_REQUIRED", path: `sources.${key}`, message: "snapshot sem organizationId" });
    else if (snap.organizationId !== organizationId) issues.push({ code: "CROSS_TENANT_REFERENCE", path: `sources.${key}`, message: "fonte canônica de outra organização" });
  }
  if (issues.length) return { ok: false, issues };

  // Fecho transitivo: variáveis das condições `requiredWhen` das variáveis resolvidas também entram.
  const defs = new Map<string, VariableDef2>();
  const work = [...names];
  while (work.length) {
    const name = work.pop()!;
    if (defs.has(name)) continue;
    const def = findVariable2(catalog, name);
    if (!def) { issues.push({ code: "UNKNOWN_VARIABLE", path: `vars.${name}`, message: `variável fora do catálogo ${catalog.version}` }); continue; }
    defs.set(name, def);
    if (def.requiredWhen) work.push(...conditionVariables(def.requiredWhen));
  }
  const ordered = [...defs.keys()].sort().map((n) => defs.get(n)!);

  const values: Record<string, unknown> = {};
  const absent = new Set<string>();
  const used = new Set<VariableSource2>();
  const lateBound: string[] = [];
  const deferredPublication: DeferredPublicationRef[] = [];
  const missingCells: string[] = [];
  const invalidRegistry: string[] = [];
  for (const def of ordered) {
    // Campo de sistema late-bound (ex.: data de emissão): NUNCA lido de fonte — nem exigido, nem fabricado — na composição.
    if (isLateBoundVariable(def, catalog.version)) { lateBound.push(def.name); continue; }
    used.add(def.source);
    const snap = sources[def.source];
    const raw = snap ? readCatalogPath(snap.data, def.path) : undefined;
    if (isAbsent(raw)) {
      absent.add(def.name);
      // Dado de publicação DIFERIDO: ausência é legítima (nunca bloqueia, nunca é preenchida por fallback); o manifest registra DEFERRED.
      if (isDeferredPublication(def)) deferredPublication.push({ variable: def.name, status: "DEFERRED" });
      continue;
    }
    let n = normalizeValue2(def, raw);
    if (!n.ok && progressive && def.type === "table") {
      // Minuta progressiva: linha com célula obrigatória ausente é PRESERVADA (nenhum item omitido); a célula recebe marcador.
      const d = normalizeTableRowsForDraft(def.columns ?? [], raw);
      if (d.ok) { n = { ok: true, value: d.value }; missingCells.push(...d.missing.map((c) => `${def.name}.${c}`)); }
    }
    if (!n.ok && progressive && isRegistryFormatGap(def) && !progressive.controls.has(def.name)) {
      invalidRegistry.push(def.name);
      continue;
    }
    if (!n.ok) {
      issues.push({ code: def.type === "table" ? "TABLE_ROWS_INVALID" : "VALUE_TYPE_INVALID", path: `vars.${def.name}`, message: `${n.reason} (catálogo: ${def.type})` });
      continue;
    }
    values[def.name] = n.value;
    if (isDeferredPublication(def)) deferredPublication.push({ variable: def.name, status: "RESOLVED", valueHash: templateHash(n.value) });
  }
  if (issues.length) return { ok: false, issues };

  // Validação: obrigatória sempre, ou obrigatória quando a condição (sobre valores canônicos) é verdadeira.
  // PROGRESSIVE (HOM20-COMP-01): ausência TEXTUAL diferível ⇒ lacuna; ausência de CONTROLE ⇒ decisão pendente (nenhum ramo escolhido);
  // `requiredWhen` que depende de decisão pendente é tratada como potencialmente exigida (nunca presume a resposta). Ponto fixo determinístico.
  const gapsSet = new Set<string>(invalidRegistry);
  const undecided = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    issues.length = 0;
    for (const def of ordered) {
      if (!absent.has(def.name)) continue;
      // Completude documental ≠ autorização de ato: a ausência de dado informativo não bloqueia a composição (regra do Owner, FAST PR-2).
      if (isContentPendingVariable(def) && !def.required) continue;
      const pendingCondition = !!progressive && !!def.requiredWhen && conditionVariables(def.requiredWhen).some((v) => undecided.has(v));
      const requiredNow = def.required || (!!def.requiredWhen && (pendingCondition || evaluateCondition2(def.requiredWhen, values, `vars.${def.name}.requiredWhen`).result));
      if (!requiredNow) continue;
      if (progressive && isDeferrableGap(def, progressive.controls, progressive.scope)) { gapsSet.add(def.name); continue; }
      if (progressive && progressive.controls.has(def.name)) {
        if (!undecided.has(def.name)) { undecided.add(def.name); changed = true; }
        continue;
      }
      issues.push(def.required
        ? { code: "MISSING_REQUIRED", path: `vars.${def.name}`, message: `valor canônico obrigatório ausente (${def.source}.${def.path})` }
        : { code: "MISSING_REQUIRED", path: `vars.${def.name}`, message: `valor canônico obrigatório nesta configuração (requiredWhen) ausente (${def.source}.${def.path})` });
    }
  }
  if (issues.length) return { ok: false, issues };
  const gaps: DraftGaps = { missingValues: [...gapsSet].sort(), pendingDecisions: [...undecided].sort(), missingTableCells: [...new Set(missingCells)].sort(), ...(invalidRegistry.length ? { invalidRegistry } : {}) };
  return { ok: true, value: { values, usedSources: [...used].sort(), lateBound, deferredPublication, gaps } };
}

// ─── Árvore renderizável (já sem condicionais) ──────────────────────────────────────────────────────────────────────

/** Segmento de texto: literal ou remissão simbólica (resolvida só depois da numeração). */
type RInline = string | { readonly xref: string };

/** Numeração pedida pelo parágrafo (decimal hierárquica, alínea automática ou sequência simples). */
interface PNum { readonly kind: "decimal" | "alpha" | "seq"; readonly level: number }

type RNode =
  | { k: "heading"; level: number; text: RInline[] }
  | { k: "paragraph"; text: RInline[]; num: PNum | null; anchor?: string; protectId?: string; printed?: string }
  | { k: "list"; ordered: boolean; items: RNode[][] }
  | { k: "table"; header: RInline[][]; rows: RInline[][][]; protectId?: string }
  | { k: "section"; key: string; numbered: boolean; style: "decimal" | "ordinal"; prefix: string | null; title: RInline[] | null; children: RNode[]; number?: string; seq?: number };

interface RAnnex { readonly id: string; readonly role: string; readonly order: number; readonly title: RInline[]; readonly children: RNode[] }

interface ECtx {
  readonly catalog: VariableCatalog2;
  readonly values: Readonly<Record<string, unknown>>;
  readonly allowedCents: ReadonlySet<number>;
  readonly docPins: Partial<Readonly<Record<DocRefKind2, OfficialDocumentPin>>>;
  /** PROMPT 14.3 — pins PRELIMINARES (rascunho exato) para `docRef` sem pin oficial; registrados à parte (`prelimRefs`). */
  readonly prelimPins: Partial<Readonly<Record<DocRefKind2, PreliminaryDocumentPin>>>;
  readonly prelimRefs: Map<string, PreliminaryDocumentReference>;
  /** PROMPT 14.3 (Frente D) — coerência BUDGET × ITEMS dos valores resolvidos (divergência ⇒ marcador junto do valor declarado). */
  readonly coherence: BudgetItemsCoherence;
  readonly narratives: ReadonlyMap<string, AiNarrativeOutput>;
  /** MINUTA ASSISTIDA — propostas já registradas no M1 e já mostradas junto de uma decisão pendente (uma vez cada). */
  readonly suggested: { readonly recorded: Set<string>; readonly besidePending: Set<string> };
  /** false ⇒ expansão "de rascunho" (ramo excluído): não registra decisões, referências, fragmentos nem narrativas. */
  readonly record: boolean;
  readonly issues: ComposeIssue[];
  readonly decisions: ConditionalDecisionRef[];
  readonly refs: Map<string, OfficialDocumentReference>;
  readonly ai: AiNarrativeRef[];
  readonly fragments: ProtectedFragment[];
  readonly blocks: StructuralBlock[];
  readonly annexes: RAnnex[];
  /** Variáveis de sistema late-bound deste catálogo/AST e o registro (M1) das efetivamente renderizadas como marcador. */
  readonly lateBound: ReadonlySet<string>;
  readonly lateBoundRefs: Map<string, LateBoundRef>;
  /** HOM20-COMP-01 — minuta PROGRESSIVA: lacunas textuais e decisões pendentes (vazios no modo STRICT). */
  readonly gaps: ReadonlySet<string>;
  readonly undecided: ReadonlySet<string>;
  /** Trechos substituídos por marcador de decisão pendente (só conta na expansão registrada). */
  readonly pending: { count: number };
  /**
   * DOC-MODELS §4 — âncoras (seção/parágrafo/anexo) que ficaram DENTRO de trecho suprimido por decisão pendente. Só remissões a ESTAS
   * âncoras viram marcador; qualquer outra remissão a alvo não renderizado continua sendo erro estrutural (`XREF_TARGET_NOT_RENDERED`).
   */
  readonly suppressedAnchors: Map<string, string>;
  /**
   * LICIGOV-FAST MINUTA PRIMEIRO — só na minuta PROGRESSIVA: decisões que o catálogo não marca como obrigatórias, mas das quais um grupo excludente
   * alcançado depende. Sem elas nenhum ramo é escolhido e o trecho recebe o marcador de decisão pendente. Ausente (STRICT) ⇒ recusa.
   */
  readonly pendingChoices?: Set<string>;
  /** DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — `docRef` sem pin vira lacuna explícita (só PROGRESSIVE com `absentDocumentRefs`/`absentBranchDocumentRefs`). */
  readonly deferRefs: (kind: DocRefKind2) => boolean;
  /** MINUTA-REUSE-01 — cadastro do órgão com formato inválido (também em `gaps`). */
  readonly invalidRegistry: ReadonlySet<string>;
  /** MINUTA-REUSE-01 (D) — padrões do Perfil ainda não confirmados que preenchem esta minuta (vazio no STRICT). */
  readonly profileSuggestions: ReadonlySet<string>;
  /** Sugestões que só controlam trecho (não aparecem como texto no modelo): o marcador entra uma vez, junto do primeiro trecho que elas definem. */
  readonly controlOnlySuggestions: Set<string>;
  /** MINUTA-REUSE-01 (E) — dependência de cada marcador escrito na expansão registrada. */
  readonly markers: DraftMarkerRef[];
}

/** Registra a dependência de um marcador escrito agora (só na expansão registrada). */
function noteMarker(ctx: ECtx, kind: DraftMarkerKind, key: string, alsoDependsOn: readonly string[] = []): void {
  if (ctx.record) ctx.markers.push({ key, kind, ...(alsoDependsOn.length ? { alsoDependsOn } : {}) });
}

/** Marcadores das sugestões do Perfil que definiram um trecho sem aparecer no texto. */
function controlSuggestionMarks(conds: readonly Cond2[], ctx: ECtx): string[] {
  if (!ctx.record || ctx.controlOnlySuggestions.size === 0) return [];
  return [...new Set(conds.flatMap(conditionVariables))].filter((v) => ctx.controlOnlySuggestions.delete(v)).map((v) => {
    noteMarker(ctx, "PADRAO_DO_PERFIL", v);
    return profileSuggestionMark(labelOfVariable(findVariable2(ctx.catalog, v), v));
  });
}
const markParagraphs = (marks: readonly string[]): RNode[] => marks.map((t) => ({ k: "paragraph", text: [t], num: null }));

/** Âncoras declaradas numa subárvore da AST (alvos possíveis de `xref`), com a decisão pendente que as suprimiu. */
function collectAnchors(nodes: readonly TemplateNode2[], decision: string, out: Map<string, string>): void {
  for (const n of nodes) {
    switch (n.t) {
      case "section": out.set(n.key, decision); collectAnchors(n.children, decision, out); break;
      case "paragraph": if (n.anchor) out.set(n.anchor, decision); break;
      case "annex": out.set(n.id, decision); collectAnchors(n.children, decision, out); break;
      case "conditional": collectAnchors(n.then, decision, out); collectAnchors(n.else ?? [], decision, out); break;
      case "choice": n.branches.forEach((b) => collectAnchors(b.children, decision, out)); break;
      case "list": n.items.forEach((it) => collectAnchors(it, decision, out)); break;
      default: break;
    }
  }
}

/** Decisões pendentes referenciadas por uma condição (vazio no modo STRICT). */
function pendingOf(cond: Cond2, ctx: ECtx): string[] {
  if (ctx.undecided.size === 0) return [];
  return [...new Set(conditionVariables(cond).filter((v) => ctx.undecided.has(v)))].sort();
}

/** Marcador do trecho condicionado: rótulos legíveis das decisões pendentes; registra a decisão como NÃO tomada (traço explícito). */
function pendingMarkFor(vars: readonly string[], nodePath: string, ctx: ECtx): string {
  if (ctx.record) {
    ctx.pending.count += 1;
    ctx.decisions.push({ nodePath, result: false, traceHash: templateHash({ pendingDecision: vars }) });
    noteMarker(ctx, "DECISAO_PENDENTE", vars[0]!, vars.slice(1));
  }
  return pendingDecisionMark(vars.map((v) => labelOfVariable(findVariable2(ctx.catalog, v), v)));
}

function scratch(ctx: ECtx): ECtx {
  return { ...ctx, record: false, issues: [], decisions: [], refs: new Map(ctx.refs), prelimRefs: new Map(ctx.prelimRefs), ai: [], fragments: [], blocks: [], annexes: [], lateBoundRefs: new Map(), suppressedAnchors: new Map(), markers: [] };
}

function pushStr(out: RInline[], s: string): void {
  if (s === "") return;
  const last = out[out.length - 1];
  if (typeof last === "string") out[out.length - 1] = last + s; else out.push(s);
}

function expandInlines(xs: readonly Inline2[], path: string, ctx: ECtx, out: RInline[] = []): RInline[] {
  xs.forEach((x, i) => {
    const p = `${path}[${i}]`;
    switch (x.t) {
      case "text": pushStr(out, x.v); break;
      case "strong": pushStr(out, "**"); expandInlines(x.v, `${p}.v`, ctx, out); pushStr(out, "**"); break;
      case "em": pushStr(out, "_"); expandInlines(x.v, `${p}.v`, ctx, out); pushStr(out, "_"); break;
      case "xref": out.push({ xref: x.target }); break;
      case "when": {
        const pend = pendingOf(x.when, ctx);
        if (pend.length) { pushStr(out, pendingMarkFor(pend, p, ctx)); break; }
        const ev = evaluateCondition2(x.when, ctx.values, `${p}.when`);
        if (ctx.record) ctx.decisions.push({ nodePath: p, result: ev.result, traceHash: templateHash(ev.trace) });
        if (ev.result) expandInlines(x.then, `${p}.then`, ctx, out);
        for (const m of controlSuggestionMarks([x.when], ctx)) pushStr(out, ` ${m}`);
        break;
      }
      case "aiSlot": {
        const text = aiNarrativeText(x, p, ctx);
        if (text) pushStr(out, text.replace(/\s*[\r\n]+\s*/g, " ").trim());
        break;
      }
      case "var": {
        const def = findVariable2(ctx.catalog, x.name);
        if (!def || !def.renderable) {
          if (ctx.record) ctx.issues.push({ code: "CONTROL_ONLY_VARIABLE_RENDERED", path: p, message: `${x.name} não é renderizável como texto` });
          break;
        }
        const v = ctx.values[x.name];
        if (v === undefined && ctx.lateBound.has(x.name)) {
          // Late-bound: marcador INTERNO protegido (remoção/alteração ⇒ PROTECTED_NODE_MISSING); o M1 registra PENDING_OFFICIAL_ISSUANCE.
          const marker = lateBoundMarker(x.name);
          if (ctx.record) {
            ctx.fragments.push({ nodeId: p, text: marker, fragmentHash: sha256Hex(marker) });
            ctx.lateBoundRefs.set(x.name, { variable: x.name, authority: "LIFECYCLE_SYSTEM", status: LATE_BOUND_PENDING });
          }
          pushStr(out, marker);
          break;
        }
        if (v === undefined && ctx.gaps.has(x.name)) {
          if (ctx.invalidRegistry.has(x.name)) { noteMarker(ctx, "CADASTRO_INVALIDO", x.name); pushStr(out, registryFormatMark(def)); break; }
          const suggestion = fieldSuggestion(def, ctx);
          if (suggestion) { pushStr(out, suggestion); break; }
          // HOM20-COMP-01 — lacuna da minuta progressiva: SEMPRE marcador `[REVISAR: …]` (nunca o texto governado de ausência opcional).
          if (def.type === "document_ref" && def.documentKind) noteMarker(ctx, "REFERENCIA", officialDocumentKey(def.documentKind));
          else noteMarker(ctx, "LACUNA", x.name);
          pushStr(out, def.type === "document_ref" && def.documentKind ? draftReferenceGapMark(DOC_REF_KIND_LABEL[def.documentKind]) : draftGapMark(def, x.name));
          break;
        }
        if (v === undefined) {
          // Texto do catálogo publicado prevalece; senão o marcador governado da pendência informativa; senão [REVISAR] (regra comum).
          // R1 (gate do PR #342): a pendência NÃO é campo do manifesto (formato M1/M2 inalterado ⇒ leitores anteriores compatíveis); o
          // registro auditável é o próprio texto com o marcador, selado por `composedOutputHash` (M1) e `documentContentHash` (M2).
          const pending = isContentPendingVariable(def) ? CONTENT_PENDING_VARIABLES[def.name]!.absentText : undefined;
          const absentText = def.absentText ?? pending ?? draftGapMark(def, x.name);
          for (let k = countReviewMarks(absentText); k > 0; k--) noteMarker(ctx, "LACUNA", x.name);
          pushStr(out, absentText);
          break;
        }
        const text = formatValue2(def, v);
        if (ctx.record && text.trim()) ctx.fragments.push({ nodeId: p, text, fragmentHash: sha256Hex(text) });
        pushStr(out, text);
        if (ctx.profileSuggestions.has(x.name)) {
          noteMarker(ctx, "PADRAO_DO_PERFIL", x.name);
          pushStr(out, ` ${profileSuggestionMark(labelOfVariable(def, x.name))}`);
        }
        // Frente D — divergência BUDGET × ITEMS: o valor DECLARADO permanece (nada substituído em silêncio) e a pendência fica explícita.
        if (x.name === BUDGET_VARIABLE && ctx.coherence.status === "DIVERGENT") pushStr(out, ` ${budgetItemsDivergenceMark(ctx.coherence)}`);
        break;
      }
    }
  });
  return out;
}

const SUGGESTION_MARKER_KIND = { fato_extraido: "FATO_EXTRAIDO", sugestao_redacao: "SUGESTAO_REDACAO", sugestao_tecnica: "SUGESTAO_TECNICA" } as const;

/** MINUTA ASSISTIDA — proposta para a variável em LACUNA, com o marcador da sua origem; registrada no M1 sem aceite. Sem proposta válida ⇒ `null`. */
function fieldSuggestion(def: VariableDef2, ctx: ECtx): string | null {
  const slotKey = fieldSuggestionKey(def.name);
  const out = ctx.gaps.has(def.name) ? ctx.narratives.get(slotKey) : undefined;
  const text = out?.kind ? suggestionText(def, out.text, out.kind) : null;
  if (!out?.kind || !text) return null;
  if (ctx.record && !ctx.suggested.recorded.has(slotKey)) {
    ctx.suggested.recorded.add(slotKey);
    ctx.ai.push({ slotKey, executionId: out.executionId, outputHash: sha256Hex(out.text), humanAccepted: false });
  }
  noteMarker(ctx, SUGGESTION_MARKER_KIND[out.kind], def.name);
  return `${flagUnverifiedAmounts(text, ctx.allowedCents).prose} ${SUGGESTION_MARK[out.kind]}`;
}

/** Variáveis e trechos de IA que uma subárvore escreveria, na ordem do modelo. */
function writtenBy(nodes: readonly TemplateNode2[]): Array<{ readonly variable: string } | { readonly slot: { readonly slotKey: string; readonly maxTokens: number } }> {
  const out: ReturnType<typeof writtenBy> = [];
  const inl = (xs: readonly Inline2[]): void => xs.forEach((x) => {
    if (x.t === "var") out.push({ variable: x.name });
    else if (x.t === "aiSlot") out.push({ slot: x });
    else if (x.t === "strong" || x.t === "em") inl(x.v);
    else if (x.t === "when") inl(x.then);
  });
  const walk = (ns: readonly TemplateNode2[]): void => ns.forEach((n) => {
    switch (n.t) {
      case "heading": inl(n.text); break;
      case "paragraph": inl(n.inline); break;
      case "list": n.items.forEach(walk); break;
      case "table": n.rows.forEach((r) => r.forEach(inl)); break;
      case "dataTable": out.push({ variable: n.source }); break;
      case "section": case "annex": walk(n.children); break;
      case "conditional": walk(n.then); walk(n.else ?? []); break;
      case "choice": n.branches.forEach((b) => walk(b.children)); break;
      case "aiSlot": out.push({ slot: n }); break;
      default: break;
    }
  });
  walk(nodes);
  return out;
}

/**
 * Trecho suprimido por decisão pendente: a decisão continua com a pessoa e nenhum ramo é escolhido, mas a proposta para os campos do trecho aparece
 * logo abaixo do marcador, identificada como condicional. Sem propostas ⇒ nada muda.
 */
function suggestionsBesidePending(nodes: readonly TemplateNode2[], ctx: ECtx): RNode[] {
  if (ctx.narratives.size === 0) return [];
  return writtenBy(nodes).flatMap((w): RNode[] => {
    const def = "variable" in w ? findVariable2(ctx.catalog, w.variable) : undefined;
    const key = "variable" in w ? fieldSuggestionKey(w.variable) : w.slot.slotKey;
    if (ctx.suggested.besidePending.has(key) || !ctx.narratives.get(key)?.kind) return [];
    const text = "variable" in w ? (def ? fieldSuggestion(def, ctx) : null) : aiNarrativeText(w.slot, `pending.${key}`, ctx);
    if (!text) return [];
    if (ctx.record) ctx.suggested.besidePending.add(key);
    const label = "variable" in w ? labelOfVariable(def, w.variable) : slotPolicy(key).label;
    return [{ k: "paragraph", text: [`Texto sugerido para “${label}”, se este trecho for aplicável: ${text}`], num: null }];
  });
}

/** Texto de uma narrativa de IA para um slot (bloco ou inline): limite de palavras, sem autoridade numérica, registrada no M1. */
function aiNarrativeText(slot: { readonly slotKey: string; readonly maxTokens: number }, path: string, ctx: ECtx): string | null {
  const out = ctx.narratives.get(slot.slotKey);
  const pendingSlot = (): string => { noteMarker(ctx, "TRECHO_IA", slotInformationKey(slot.slotKey)); return PENDING_AI_SLOT_MARK(slot.slotKey); };
  if (!out) return pendingSlot();
  if (narrativeWordCount(out.text) > slot.maxTokens) {
    // Proposta assistida longa demais não impede a minuta: o trecho continua pendente.
    if (out.kind) return pendingSlot();
    if (ctx.record) ctx.issues.push({ code: "AI_OUTPUT_INVALID", path, message: `narrativa do slot "${slot.slotKey}" excede ${slot.maxTokens} palavras` });
    return null;
  }
  // A IA não cria autoridade numérica: valor monetário fora do quadro canônico recebe [REVISAR…].
  const { prose } = flagUnverifiedAmounts(neutralizeNarrative(out.text), ctx.allowedCents);
  if (ctx.record && !(out.kind && ctx.suggested.recorded.has(slot.slotKey))) {
    if (out.kind) ctx.suggested.recorded.add(slot.slotKey);
    ctx.ai.push({ slotKey: slot.slotKey, executionId: out.executionId, outputHash: sha256Hex(out.text), humanAccepted: false });
  }
  if (prose && out.kind) noteMarker(ctx, SUGGESTION_MARKER_KIND[out.kind], slotInformationKey(slot.slotKey));
  return prose && out.kind ? `${prose} ${SUGGESTION_MARK[out.kind]}` : prose || null;
}

/** Variável única que todos os ramos de um grupo excludente testam por igualdade (`{ variables }`), ou nada (fail-closed no chamador). */
function choiceControlVariables(branches: readonly { readonly when: Cond2 }[]): { variables?: readonly string[] } {
  const vars = new Set(branches.map((b) => (b.when.op === "eq" ? b.when.var : null)));
  return vars.size === 1 && !vars.has(null) ? { variables: [...vars] as string[] } : {};
}

/** Minuta progressiva: a decisão única, ainda não registrada, de um grupo `exactly-one` (registrada como pendente). Pendência informativa tem regra própria. */
function absentChoiceControl(n: { readonly mode: string; readonly branches: readonly { readonly when: Cond2 }[] }, ctx: ECtx): readonly string[] {
  if (!ctx.pendingChoices || n.mode !== "exactly-one") return [];
  const [name] = choiceControlVariables(n.branches).variables ?? [];
  const def = name === undefined ? undefined : findVariable2(ctx.catalog, name);
  if (!def || ctx.values[def.name] !== undefined || isContentPendingVariable(def)) return [];
  if (ctx.record) ctx.pendingChoices.add(def.name);
  return [def.name];
}

/**
 * Grupo excludente sem ramo verdadeiro APENAS porque a variável de decisão é pendência informativa ausente: todos os ramos testam a MESMA
 * variável (`eq`), declarada no catálogo com a fonte da política (`isContentPendingVariable`) e sem valor resolvido. Qualquer outro caso
 * continua `CHOICE_NOT_EXACTLY_ONE` (fail-closed). Puro.
 */
function pendingChoiceVariable(branches: readonly { readonly when: Cond2 }[], ctx: ECtx): { label: string; absentText: string } | null {
  const vars = new Set(branches.map((b) => (b.when.op === "eq" ? b.when.var : null)));
  if (vars.size !== 1 || vars.has(null)) return null;
  const name = [...vars][0]!;
  const def = findVariable2(ctx.catalog, name);
  if (!def || !isContentPendingVariable(def) || ctx.values[name] !== undefined) return null;
  // Só a política NÃO obrigatória cuja condição de exigência está ATIVA (mesma regra da preparação); fora disso, fail-closed.
  if (def.required || !def.requiredWhen || !evaluateCondition2(def.requiredWhen, ctx.values).result) return null;
  const spec = CONTENT_PENDING_VARIABLES[name]!;
  return { label: spec.label, absentText: spec.absentText };
}

/**
 * Nós do marcador de uma decisão pendente na FORMA COMUM dos ramos (nada de decisão presumida): todos os ramos com uma única seção de MESMO título
 * ⇒ a seção com o marcador (ex.: "DA ADESÃO" no anexo da Ata); todos começando por parágrafo com a MESMA numeração ⇒ parágrafo assim numerado;
 * senão, parágrafo simples. Puro.
 */
function pendingChoiceNodes(branches: readonly { readonly children: readonly TemplateNode2[] }[], text: string): TemplateNode2[] {
  type Para = Extract<TemplateNode2, { t: "paragraph" }>;
  type Sec = Extract<TemplateNode2, { t: "section" }>;
  const para = (numbered?: Para["numbered"]): TemplateNode2 => ({ t: "paragraph", ...(numbered !== undefined ? { numbered } : {}), inline: [{ t: "text", v: text }] } as TemplateNode2);
  const firstPara = (nodes: readonly TemplateNode2[]) => (nodes[0]?.t === "paragraph" ? (nodes[0] as Para) : null);
  if (branches.every((b) => b.children.length === 1 && b.children[0].t === "section")) {
    const secs = branches.map((b) => b.children[0] as Sec);
    if (secs.every((x) => JSON.stringify(x.title ?? null) === JSON.stringify(secs[0].title ?? null))) {
      const lead = firstPara(secs[0].children);
      return [{ ...secs[0], key: `${secs[0].key}.pendente`, children: [para(lead?.numbered)] } as TemplateNode2];
    }
  }
  const leads = branches.map((b) => firstPara(b.children));
  if (leads.every((l) => l && l.numbered === leads[0]!.numbered)) return [para(leads[0]!.numbered)];
  return [para()];
}

/** Âncora estrutural de um conjunto de nós: texto inicial (sem número e sem remissão) do primeiro nó com texto. */
function anchorOf(nodes: readonly RNode[]): string | null {
  const lead = (segs: readonly RInline[] | null): string | null => {
    if (!segs) return null;
    let acc = "";
    for (const s of segs) { if (typeof s !== "string") break; acc += s; }
    const t = acc.trim();
    return t ? t : null;
  };
  for (const n of nodes) {
    let a: string | null = null;
    if (n.k === "heading" || n.k === "paragraph") a = lead(n.text);
    else if (n.k === "section") a = lead(n.title) ?? anchorOf(n.children);
    else if (n.k === "list") a = n.items.length ? anchorOf(n.items[0]) : null;
    else if (n.k === "table") a = lead(n.header[0] ?? null);
    if (a) return a;
  }
  return null;
}

function expandNodes(nodes: readonly TemplateNode2[], path: string, ctx: ECtx): RNode[] {
  return nodes.flatMap((n, k) => expandNode(n, `${path}[${k}]`, ctx));
}

function expandNode(n: TemplateNode2, path: string, ctx: ECtx): RNode[] {
  switch (n.t) {
    case "heading":
      return [{ k: "heading", level: n.level, text: expandInlines(n.text, `${path}.text`, ctx) }];
    case "paragraph": {
      for (const key of unprovenClaimKeys(n.inline, ctx.values)) noteMarker(ctx, "AFIRMACAO_SEM_REGISTRO", key);
      const text = expandInlines(guardUnprovenClaims(n.inline, ctx.values), `${path}.inline`, ctx);
      const kind = n.numbered === true ? "decimal" : n.numbered === "alpha" ? "alpha" : n.numbered === "seq" ? "seq" : null;
      return [{ k: "paragraph", text, num: kind ? { kind, level: n.level ?? 1 } : null, ...(n.anchor ? { anchor: n.anchor } : {}) }];
    }
    case "list":
      return [{ k: "list", ordered: n.ordered, items: n.items.map((item, i) => expandNodes(item, `${path}.items[${i}]`, ctx)) }];
    case "table":
      return [{
        k: "table",
        header: n.header.map((h, i) => expandInlines(h, `${path}.header[${i}]`, ctx)),
        rows: n.rows.map((r, ri) => r.map((c, ci) => expandInlines(c, `${path}.rows[${ri}][${ci}]`, ctx))),
      }];
    case "dataTable": {
      const def = findVariable2(ctx.catalog, n.source);
      const rows = ctx.values[n.source] as readonly Record<string, unknown>[] | undefined;
      // O texto extraído já apareceu no primeiro quadro; o segundo pede outra coisa (ex.: enquadramento de cada item) e a repetição pareceria respondê-la.
      const shownAbove = ctx.suggested.recorded.has(fieldSuggestionKey(n.source));
      if (def && rows === undefined && ctx.gaps.has(n.source)) {
        const suggested = shownAbove ? null : fieldSuggestion(def, ctx);
        if (!suggested) noteMarker(ctx, "LACUNA", n.source);
        return [{ k: "paragraph", text: [suggested ?? draftGapMark(def, n.source)], num: null }];
      }
      if (!def || rows === undefined) {
        const absentText = def?.absentText ?? draftGapMark(def, n.tableKey);
        for (let k = countReviewMarks(absentText); k > 0; k--) noteMarker(ctx, "LACUNA", n.source);
        return [{ k: "paragraph", text: [absentText], num: null }];
      }
      // HOM20-COMP-01 — coluna condicionada a decisão PENDENTE: não é exibida (nunca presume, ex.: orçamento sigiloso) e o marcador fica explícito.
      const pendingColumns: string[] = [];
      // Colunas condicionais (ex.: valores estimados só com orçamento público): a condição é avaliada UMA vez por tabela.
      const visible = n.columns
        .map((c, i) => ({ c, i, def: (def.columns ?? []).find((x) => x.key === c.key)! }))
        .filter(({ c, i }) => {
          if (!c.when) return true;
          const pend = pendingOf(c.when, ctx);
          if (pend.length) { pendingColumns.push(pendingMarkFor(pend, `${path}.columns[${i}]`, ctx)); return false; }
          const ev = evaluateCondition2(c.when, ctx.values, `${path}.columns[${i}].when`);
          if (ctx.record) ctx.decisions.push({ nodePath: `${path}.columns[${i}]`, result: ev.result, traceHash: templateHash(ev.trace) });
          return ev.result;
        });
      const table: RNode = {
        k: "table",
        header: visible.map(({ c, i }) => expandInlines(c.header, `${path}.columns[${i}].header`, ctx)),
        rows: rows.map((row) => visible.map(({ c, def: cd }) => (row[c.key] !== undefined ? [formatScalar(cd.type, row[c.key])] as RInline[]
          // Célula obrigatória ausente só chega aqui na minuta progressiva (a linha é preservada com marcador; STRICT recusa antes).
          : cd.required !== false ? (noteMarker(ctx, "LACUNA", n.source), [draftCellMark(cd.label)]) : []))),
        protectId: path,
      };
      return pendingColumns.length ? [table, ...pendingColumns.map((t): RNode => ({ k: "paragraph", text: [t], num: null }))] : [table];
    }
    case "section": {
      const children = expandNodes(n.children, `${path}.children`, ctx);
      if (children.length === 0) return []; // seção sem nada renderizado some inteira (e não consome número)
      return [{
        k: "section", key: n.key, numbered: n.numbering === "auto", style: n.style ?? "decimal", prefix: n.labelPrefix ?? null,
        title: n.title ? expandInlines(n.title, `${path}.title`, ctx) : null, children,
      }];
    }
    case "conditional": {
      const pend = pendingOf(n.when, ctx);
      if (pend.length) {
        // HOM20-COMP-01 — decisão pendente: NENHUM ramo é incluído nem presumido; o trecho afetado vira marcador verificável.
        const marker: RNode[] = [{ k: "paragraph", text: [pendingMarkFor(pend, path, ctx)], num: null }];
        collectAnchors(n.then, pend[0]!, ctx.suppressedAnchors); collectAnchors(n.else ?? [], pend[0]!, ctx.suppressedAnchors);
        if (ctx.record) ctx.blocks.push({ blockId: path, includedAnchor: anchorOf(marker), excludedAnchor: null });
        return [...marker, ...suggestionsBesidePending([...n.then, ...(n.else ?? [])], ctx)];
      }
      const ev = evaluateCondition2(n.when, ctx.values, `${path}.when`);
      const chosen = ev.result ? n.then : (n.else ?? []);
      const other = ev.result ? (n.else ?? []) : n.then;
      const included = expandNodes(chosen, `${path}.${ev.result ? "then" : "else"}`, ctx);
      if (ctx.record) {
        ctx.decisions.push({ nodePath: path, result: ev.result, traceHash: templateHash(ev.trace) });
        const excluded = expandNodes(other, `${path}.${ev.result ? "else" : "then"}`, scratch(ctx));
        ctx.blocks.push({ blockId: path, includedAnchor: anchorOf(included), excludedAnchor: anchorOf(excluded) });
      }
      return [...included, ...markParagraphs(controlSuggestionMarks([n.when], ctx))];
    }
    case "choice": {
      const pend = [...new Set([...n.branches.flatMap((b) => pendingOf(b.when, ctx)), ...absentChoiceControl(n, ctx)])].sort();
      if (pend.length) {
        // HOM20-COMP-01 — grupo excludente cuja decisão está pendente: alternativas PRESERVADAS no modelo, nenhuma escolhida; marcador na forma comum.
        n.branches.forEach((b) => collectAnchors(b.children, pend[0]!, ctx.suppressedAnchors));
        const included = expandNodes(pendingChoiceNodes(n.branches, pendingMarkFor(pend, path, ctx)), `${path}.pending`, ctx);
        if (ctx.record) ctx.blocks.push({ blockId: `${path}.pending`, includedAnchor: anchorOf(included), excludedAnchor: null });
        return [...included, ...suggestionsBesidePending(n.branches.flatMap((b) => b.children), ctx)];
      }
      const evals = n.branches.map((b, i) => evaluateCondition2(b.when, ctx.values, `${path}.branches[${i}].when`));
      const hits = evals.map((e, i) => (e.result ? i : -1)).filter((i) => i >= 0);
      // LICIGOV-FAST (H5) — decisão governada AINDA NÃO REGISTRADA (pendência informativa, `contentPending.ts`): nenhum ramo é escolhido (nada
      // é presumido — nem o "padrão" descrito no catálogo); entra o marcador governado. Formato do M1 inalterado (R1): as decisões dos ramos
      // continuam registradas (todas falsas) e o texto com o marcador fica selado pelo `composedOutputHash`.
      const pendingDecision = hits.length === 0 ? pendingChoiceVariable(n.branches, ctx) : null;
      if (ctx.record) {
        n.branches.forEach((b, i) => ctx.decisions.push({ nodePath: `${path}.branches[${i}]`, result: evals[i].result, traceHash: templateHash(evals[i].trace) }));
        const bad = !pendingDecision && (n.mode === "exactly-one" ? hits.length !== 1 : hits.length > 1);
        if (bad) {
          ctx.issues.push({
            code: "CHOICE_NOT_EXACTLY_ONE", path,
            message: `grupo excludente ${n.groupKey} (${n.mode}): ${hits.length} ramo(s) verdadeiro(s)${hits.length ? ` [${hits.map((i) => n.branches[i].key).join(", ")}]` : ""}`,
            // Só quando nenhum ramo é verdadeiro e todos testam a MESMA variável: é a decisão que a pessoa ainda não registrou.
            ...(hits.length === 0 ? choiceControlVariables(n.branches) : {}),
          });
        }
      }
      const chosenIdx = hits.length === 1 ? hits[0] : -1;
      const included: RNode[] = chosenIdx >= 0 ? expandNodes(n.branches[chosenIdx].children, `${path}.branches[${chosenIdx}].children`, ctx)
        : pendingDecision ? expandNodes(pendingChoiceNodes(n.branches, `${pendingDecision.label}: ${pendingDecision.absentText}.`), `${path}.pending`, ctx) : [];
      if (ctx.record) {
        // Marcador pendente = bloco INCLUÍDO verificável: removê-lo na revisão ⇒ INCLUDED_BLOCK_REMOVED (fora do M1 — R1 intacto).
        if (pendingDecision) ctx.blocks.push({ blockId: `${path}.pending`, includedAnchor: anchorOf(included), excludedAnchor: null });
        n.branches.forEach((b, i) => {
          if (i === chosenIdx) ctx.blocks.push({ blockId: `${path}.branches[${i}]`, includedAnchor: anchorOf(included), excludedAnchor: null });
          else ctx.blocks.push({ blockId: `${path}.branches[${i}]`, includedAnchor: null, excludedAnchor: anchorOf(expandNodes(b.children, `${path}.branches[${i}].children`, scratch(ctx))) });
        });
      }
      return [...included, ...markParagraphs(controlSuggestionMarks(n.branches.map((b) => b.when), ctx))];
    }
    case "docRef": {
      const pin = ctx.docPins[n.kind];
      const prelim = pin ? undefined : ctx.prelimPins[n.kind];
      if (!pin && prelim) {
        // PROMPT 14.3 — minuta referenciando minuta: texto institucional inequívoco (nunca "versão oficial emitida"); identidade técnica no M1.
        const label: RInline[] = n.label ? expandInlines(n.label, `${path}.label`, ctx) : [inlineText(DOC_REF_KIND_LABEL[n.kind])];
        const text: RInline[] = ["Documento de referência: ", ...label, ` — ${preliminaryReferenceText(prelim)}`];
        if (ctx.record && !ctx.prelimRefs.has(n.role)) {
          ctx.prelimRefs.set(n.role, {
            referenceStatus: "PRELIMINARY", kind: n.kind, role: n.role, order: n.order, documentId: prelim.documentId,
            revision: prelim.revision, contentHash: prelim.contentHash, title: inlineText(prelim.title), draftStatus: prelim.draftStatus,
            ...(prelim.structuredParamsDigest ? { structuredParamsDigest: prelim.structuredParamsDigest } : {}),
          });
        }
        return [{ k: "paragraph", text, num: null, protectId: path }];
      }
      if (!pin && ctx.deferRefs(n.kind)) {
        // DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — minuta progressiva com escopo concedido: referência ausente vira lacuna explícita (sem id,
        // versão ou hash presumidos; nada entra em `officialDocRefs`). A emissão (STRICT, sem escopo) continua exigindo o pin oficial.
        noteMarker(ctx, "REFERENCIA", officialDocumentKey(n.kind));
        return [{ k: "paragraph", text: ["Documento de referência: ", draftReferenceGapMark(DOC_REF_KIND_LABEL[n.kind])], num: null }];
      }
      if (!pin) {
        if (ctx.record) ctx.issues.push({ code: "REFERENCE_NOT_PINNED", path, message: `referência oficial ${n.kind} (${n.role}) sem pin exato` });
        return [];
      }
      const label: RInline[] = n.label ? expandInlines(n.label, `${path}.label`, ctx) : [inlineText(pin.title)];
      // Texto INSTITUCIONAL: tipo documental + condição de documento oficial emitido. A identidade técnica do pin (id, linhagem,
      // revisão técnica e hash) NÃO é conteúdo para o leitor — fica no manifesto (`officialDocRefs`), que é a evidência de lineage.
      const text: RInline[] = ["Documento de referência: ", ...label, ` (${DOC_REF_KIND_LABEL[n.kind]} — versão oficial emitida no processo).`];
      if (ctx.record && !ctx.refs.has(n.role)) {
        ctx.refs.set(n.role, {
          role: n.role, order: n.order, documentId: pin.documentId, lineageId: pin.lineageId,
          version: pin.version, contentHash: pin.contentHash, title: inlineText(pin.title),
        });
      }
      return [{ k: "paragraph", text, num: null, protectId: path }];
    }
    case "annex": {
      const children = expandNodes(n.children, `${path}.children`, ctx);
      ctx.annexes.push({ id: n.id, role: n.role, order: n.order, title: expandInlines(n.title, `${path}.title`, ctx), children });
      return [];
    }
    case "aiSlot": {
      const prose = aiNarrativeText(n, path, ctx);
      return prose ? [{ k: "paragraph", text: [prose], num: null }] : [];
    }
    case "controlRef":
      return []; // dependência declarada: já resolvida/validada em resolveTemplateVariables2; nunca vira texto
  }
}

// ─── Numeração (só do que foi renderizado) ──────────────────────────────────────────────────────────────────────────

interface Scope {
  readonly prefix: string | null;
  /** contadores decimais por nível (1.4 / 1.4.1 / 1.4.1.1) */
  d: [number, number, number];
  /** alíneas: nível 1 (`a`) e nível 2 (`b.1`) */
  a1: number;
  a2: number;
  seq: number;
}

const newScope = (prefix: string | null): Scope => ({ prefix, d: [0, 0, 0], a1: 0, a2: 0, seq: 0 });

/** a, b, … z, aa, ab, … */
export function alphaLabel(n: number): string {
  let x = n; let out = "";
  while (x > 0) { x -= 1; out = String.fromCharCode(97 + (x % 26)) + out; x = Math.floor(x / 26); }
  return out || "a";
}

const ORD_UNITS = ["", "PRIMEIRA", "SEGUNDA", "TERCEIRA", "QUARTA", "QUINTA", "SEXTA", "SÉTIMA", "OITAVA", "NONA"];
const ORD_TENS = ["", "DÉCIMA", "VIGÉSIMA", "TRIGÉSIMA", "QUADRAGÉSIMA", "QUINQUAGÉSIMA", "SEXAGÉSIMA", "SEPTUAGÉSIMA", "OCTOGÉSIMA", "NONAGÉSIMA"];
/** Ordinal feminino por extenso (1–99): PRIMEIRA … DÉCIMA PRIMEIRA … VIGÉSIMA TERCEIRA. Fora disso: `Nª`. */
export function ordinalFeminine(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 99) return `${n}ª`;
  const t = Math.floor(n / 10); const u = n % 10;
  return [ORD_TENS[t], ORD_UNITS[u]].filter(Boolean).join(" ");
}
const titleCaseWords = (s: string): string => s.toLowerCase().split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

function assignNumbers(nodes: readonly RNode[], scope: Scope, labels: Map<string, string>): void {
  for (const n of nodes) {
    if (n.k === "section") {
      if (n.numbered) {
        // Seções e parágrafos decimais de nível 1 compartilham o contador do escopo (evita "2.1" seção × "2.1." parágrafo).
        scope.d[0] += 1; scope.d[1] = 0; scope.d[2] = 0;
        const seq = scope.d[0];
        const num = scope.prefix ? `${scope.prefix}.${seq}` : `${seq}`;
        n.number = num;
        n.seq = seq;
        labels.set(n.key, n.style === "ordinal" ? titleCaseWords(ordinalFeminine(seq)) : num);
        scope.a1 = 0; scope.a2 = 0;
        assignNumbers(n.children, newScope(num), labels);
      } else {
        assignNumbers(n.children, scope, labels); // seção sem numeração é transparente: continua a contagem do pai
      }
    } else if (n.k === "paragraph" && n.num) {
      const { kind, level } = n.num;
      let label: string; let printed: string;
      if (kind === "decimal") {
        scope.d[level - 1] += 1;
        for (let i = level; i < 3; i++) scope.d[i] = 0;
        scope.a1 = 0; scope.a2 = 0;
        label = [...(scope.prefix ? [scope.prefix] : []), ...scope.d.slice(0, level)].join(".");
        printed = `${label}.`;
      } else if (kind === "alpha") {
        if (level === 1) { scope.a1 += 1; scope.a2 = 0; label = alphaLabel(scope.a1); }
        else { scope.a2 += 1; label = `${alphaLabel(Math.max(scope.a1, 1))}.${scope.a2}`; }
        printed = `${label})`;
      } else {
        scope.seq += 1;
        label = String(scope.seq);
        printed = `${label}\\.`; // "1\." evita que o Markdown trate a linha como item de lista (perderia o número no DOCX/PDF)
      }
      n.printed = printed;
      if (n.anchor) labels.set(n.anchor, label);
    }
    // list/table/heading: não participam da numeração hierárquica
  }
}

export function toRoman(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return String(n);
  const t: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = ""; let x = n;
  for (const [v, s] of t) while (x >= v) { out += s; x -= v; }
  return out;
}

// ─── Serialização ──────────────────────────────────────────────────────────────────────────────────────────────────

interface SCtx {
  readonly labels: ReadonlyMap<string, string>;
  readonly record: boolean;
  readonly fragments: ProtectedFragment[];
  readonly missingXrefs: Set<string>;
  /**
   * HOM20-COMP-01 / DOC-MODELS §4 — minuta progressiva: SÓ a remissão a âncora que ficou dentro de trecho suprimido por decisão pendente
   * vira marcador; remissão a qualquer outro alvo não renderizado continua sendo erro (nunca tolerância genérica).
   */
  readonly pendingXrefTargets?: ReadonlyMap<string, string>;
  readonly markers?: DraftMarkerRef[];
}

function resolveInlines(xs: readonly RInline[], ctx: SCtx): string {
  return xs.map((x) => {
    if (typeof x === "string") return x;
    const label = ctx.labels.get(x.xref);
    const suppressedBy = ctx.pendingXrefTargets?.get(x.xref);
    if (label === undefined && suppressedBy !== undefined) { if (ctx.record) ctx.markers?.push({ key: suppressedBy, kind: "REMISSAO" }); return pendingXrefMark(); }
    if (label === undefined) { ctx.missingXrefs.add(x.xref); return `[REF?:${x.xref}]`; }
    return label;
  }).join("");
}

/** `level` = nível de título (Markdown) das seções numeradas deste escopo: 2 no corpo, 3 dentro de anexos. */
function serializeNodes(nodes: readonly RNode[], ctx: SCtx, level = 2): string[] {
  return nodes.flatMap((n) => serializeNode(n, ctx, level));
}

function protectFinal(ctx: SCtx, id: string | undefined, text: string): void {
  if (id && ctx.record && text.trim()) ctx.fragments.push({ nodeId: id, text, fragmentHash: sha256Hex(text) });
}

function serializeNode(n: RNode, ctx: SCtx, level: number): string[] {
  switch (n.k) {
    case "heading":
      return [`${"#".repeat(n.level)} ${inlineText(resolveInlines(n.text, ctx))}`];
    case "paragraph": {
      const body = resolveInlines(n.text, ctx).trim();
      if (!body) return [];
      const text = n.printed ? `${n.printed} ${body}` : body;
      protectFinal(ctx, n.protectId, text);
      return [text];
    }
    case "list": {
      const lines = n.items.map((item, k) => {
        const body = serializeNodes(item, ctx, level).join("\n").split("\n");
        const bullet = n.ordered ? `${k + 1}. ` : "- ";
        const pad = " ".repeat(bullet.length);
        return body.map((l, j) => (j === 0 ? `${bullet}${l}` : l ? `${pad}${l}` : "")).join("\n");
      });
      return lines.length ? [lines.join("\n")] : [];
    }
    case "table": {
      const header = n.header.map((h) => cell(resolveInlines(h, ctx)));
      const rows = n.rows.map((r) => r.map((c) => cell(resolveInlines(c, ctx))));
      const line = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;
      const text = [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
      protectFinal(ctx, n.protectId, text);
      return [text];
    }
    case "section": {
      const out: string[] = [];
      const title = n.title ? inlineText(resolveInlines(n.title, ctx)) : "";
      const hashes = "#".repeat(Math.min(level, 6));
      if (n.number && n.seq !== undefined) {
        if (n.style === "ordinal") {
          const head = `${n.prefix ? `${n.prefix} ` : ""}${ordinalFeminine(n.seq)}`;
          out.push(`${hashes} ${head}${title ? ` — ${title}` : ""}`);
        } else {
          out.push(`${hashes} ${n.number}. ${title}`);
        }
      } else if (title) {
        out.push(`${hashes} ${title}`);
      }
      out.push(...serializeNodes(n.children, ctx, n.number ? level + 1 : level));
      return out;
    }
  }
}

/** Valores monetários canônicos (centavos) que a IA pode citar sem marca: variáveis `money` e células `money` de tabelas. */
function canonicalCents2(catalog: VariableCatalog2, values: Readonly<Record<string, unknown>>): Set<number> {
  const out = new Set<number>();
  for (const [name, v] of Object.entries(values)) {
    const def = findVariable2(catalog, name);
    if (!def) continue;
    if (def.type === "money" && typeof v === "number" && v > 0) out.add(v);
    if (def.type === "table" && Array.isArray(v)) {
      const moneyCols = (def.columns ?? []).filter((c) => c.type === "money").map((c) => c.key);
      for (const row of v as Record<string, unknown>[]) for (const k of moneyCols) { const c = row[k]; if (typeof c === "number" && c > 0) out.add(c); }
    }
  }
  return out;
}

// ─── Composição ────────────────────────────────────────────────────────────────────────────────────────────────────

export function composeTemplateV2(req: TemplateComposeRequest): ComposeResult<ComposedDocument> {
  const ast: unknown = req.revision.ast;
  const catalog: unknown = req.catalog;
  if (!isAstV2(ast)) return { ok: false, issues: [{ code: "AST_INVALID", path: "revision.ast", message: "composeTemplateV2 exige tpl-ast/2" }] };
  if (!isCatalogV2(catalog)) return { ok: false, issues: [{ code: "CATALOG_FORMAT_MISMATCH", path: "catalog", message: "AST tpl-ast/2 exige catálogo tpl-catalog/2" }] };
  return compose2(req, ast, catalog);
}

function compose2(req: TemplateComposeRequest, ast: TemplateAST2, catalog: VariableCatalog2): ComposeResult<ComposedDocument> {
  // 1. Tenant e pin exato — antes de qualquer leitura de conteúdo.
  const early: ComposeIssue[] = [...organizationIssues(req, "organizationId"), ...pinIssues(req)];
  if (isOrgId(req.organizationId)) {
    early.push(...sameOrganizationIssues(req, req.identity, "identity"), ...sameOrganizationIssues(req, req.revision, "revision"));
  }
  if (early.length) return { ok: false, issues: early };

  // 2. Revisão: estado + validação completa (AST v2, catálogo v2, hash recalculado).
  const purpose = req.purpose ?? "GENERATION";
  const composable = purpose === "PREVIEW" ? true
    : purpose === "GENERATION" ? req.revision.status === "PUBLISHED" : (req.revision.status === "PUBLISHED" || req.revision.status === "DEPRECATED");
  if (!composable) {
    return { ok: false, issues: [{ code: "BINDING_REVISION_NOT_PUBLISHED", path: "revision.status", message: `revisão ${req.revision.status} não compõe documento (${purpose})` }] };
  }
  const checked = validateTemplateRevision(req.revision, req.identity, catalog);
  if (!checked.ok) return { ok: false, issues: checked.issues };
  for (const k of ["identityFingerprint", "generatedDocumentId", "createdAt"] as const) {
    if (typeof req[k] !== "string" || !req[k]) return { ok: false, issues: [{ code: "MANIFEST_INVALID", path: k, message: `${k} obrigatório` }] };
  }

  // 3. Valores canônicos (só pelo catálogo; controles incluídos, pois alimentam condições e validações).
  // HOM20-COMP-01: PROGRESSIVE só quando pedido (elaboração e inspeção da revisão); a recomposição do hook de EMISSÃO é STRICT (padrão).
  const progressive = req.draftMode === "PROGRESSIVE"
    ? { controls: controlVariables2(ast, catalog, req.modelRules), ...(req.progressiveScope ? { scope: req.progressiveScope } : {}) }
    : undefined;
  const resolved = resolveTemplateVariables2(
    req.organizationId, catalog, [...new Set([...referencedVariables2(ast), ...(req.modelRules ? ruleVariables(req.modelRules) : [])])].sort(), req.sources,
    progressive,
  );
  if (!resolved.ok) return resolved;

  // 3b. Regras GOVERNADAS do modelo (dado versionado do pacote): violação ou validação indisponível com cenário ativo ⇒ falha fechada.
  if (req.modelRules) {
    const rulesOk = validateModelRules(req.modelRules, catalog);
    if (!rulesOk.ok) return { ok: false, issues: rulesOk.issues.map((i) => ({ code: "MODEL_RULE_VIOLATED" as const, path: i.path, message: `regras do modelo inválidas: ${i.message}` })) };
    const findings = evaluateModelRules(req.modelRules, resolved.value.values);
    if (findings.length) return { ok: false, issues: findings.map((f) => ({ code: f.code, path: `rules.${f.id}`, message: f.message })) };
  }

  // 4. Referências oficiais e narrativas de IA: mesmo tenant, pins completos, slots existentes no AST.
  const reqs = templateRequirements2(ast.root);
  const pins = pinsAndNarrativesCheck(req, reqs.aiSlots, new Set(catalog.vars.map((v) => fieldSuggestionKey(v.name))));
  if (pins.issues.length) return { ok: false, issues: pins.issues };

  // 5. Expansão → numeração → serialização.
  const profileSuggestions = new Set(progressive ? Object.values(req.sources).flatMap((x) => (x?.draftFacts ?? []).filter((f) => f.suggestion).map((f) => f.variable)) : []);
  const writtenVariables = new Set(writtenBy(ast.root).flatMap((w) => ("variable" in w ? [w.variable] : [])));
  const ectx: ECtx = {
    catalog, values: resolved.value.values, allowedCents: canonicalCents2(catalog, resolved.value.values),
    docPins: req.officialDocuments, prelimPins: req.preliminaryDocuments ?? {}, prelimRefs: new Map(),
    coherence: assessBudgetItemsCoherence(resolved.value.values), narratives: pins.narratives, suggested: { recorded: new Set(), besidePending: new Set() }, record: true,
    issues: [], decisions: [], refs: new Map(), ai: [], fragments: [], blocks: [], annexes: [],
    lateBound: new Set(resolved.value.lateBound), lateBoundRefs: new Map(),
    gaps: new Set(resolved.value.gaps.missingValues), undecided: new Set(resolved.value.gaps.pendingDecisions), pending: { count: 0 }, suppressedAnchors: new Map(),
    invalidRegistry: new Set(resolved.value.gaps.invalidRegistry ?? []), profileSuggestions, controlOnlySuggestions: new Set([...profileSuggestions].filter((v) => !writtenVariables.has(v))), markers: [],
    ...(progressive ? { pendingChoices: new Set<string>() } : {}),
    deferRefs: (kind) => progressive?.scope?.absentDocumentRefs === true
      || (progressive?.scope?.absentBranchDocumentRefs === true && !reqs.unconditionalDocRefKinds.includes(kind)),
  };
  const tree = expandNodes(ast.root, "root", ectx);
  if (ectx.issues.length) return { ok: false, issues: ectx.issues };
  // Sugestão usada nesta configuração que não chegou a aparecer (o texto que a mostraria está em trecho não incluído): identificada ao final.
  for (const v of profileSuggestions) {
    if (resolved.value.values[v] === undefined || ectx.markers.some((m) => m.key === v)) continue;
    noteMarker(ectx, "PADRAO_DO_PERFIL", v);
    tree.push(...markParagraphs([profileSuggestionMark(labelOfVariable(findVariable2(catalog, v), v))]));
  }
  // PROMPT 14.3 (auditoria P2) — a minuta EXATA de documento citado de forma incondicional é sempre registrada no M1, para que a recusa de
  // emissão nunca dependa da renderização. PORT-04: documento citado só em ramo entra apenas quando o ramo foi renderizado (acima); o pino de
  // ramo não escolhido é descartado antes da leitura das fontes (`loadCanonicalInputs`) e não pode aparecer aqui.
  for (const d of reqs.docRefs) {
    if (!reqs.unconditionalDocRefKinds.includes(d.kind)) continue;
    const p = ectx.prelimPins[d.kind];
    if (!p || ectx.docPins[d.kind] || ectx.prelimRefs.has(d.role)) continue;
    ectx.prelimRefs.set(d.role, {
      referenceStatus: "PRELIMINARY", kind: d.kind, role: d.role, order: d.order, documentId: p.documentId,
      revision: p.revision, contentHash: p.contentHash, title: inlineText(p.title), draftStatus: p.draftStatus,
      ...(p.structuredParamsDigest ? { structuredParamsDigest: p.structuredParamsDigest } : {}),
    });
  }

  const labels = new Map<string, string>();
  assignNumbers(tree, newScope(null), labels);
  const annexes = [...ectx.annexes].sort((a, b) => a.order - b.order);
  annexes.forEach((a, i) => labels.set(a.id, toRoman(i + 1)));
  annexes.forEach((a) => assignNumbers(a.children, newScope(null), labels)); // cada anexo reinicia a numeração

  const sctx: SCtx = { labels, record: true, fragments: ectx.fragments, missingXrefs: new Set(), pendingXrefTargets: ectx.suppressedAnchors, markers: ectx.markers };
  const body = serializeNodes(tree, sctx);
  const annexRefs: AnnexRef[] = [];
  const annexBlocks = annexes.flatMap((a, i) => {
    const title = inlineText(resolveInlines(a.title, sctx));
    const blocks = [`## ANEXO ${toRoman(i + 1)}${title ? ` — ${title}` : ""}`, ...serializeNodes(a.children, sctx, 3)];
    annexRefs.push({ id: a.id, contentHash: sha256Hex(blocks.join("\n\n")) });
    return blocks;
  });
  if (sctx.missingXrefs.size) {
    return {
      ok: false,
      issues: [...sctx.missingXrefs].sort().map((t) => ({
        code: "XREF_TARGET_NOT_RENDERED" as const, path: `xref.${t}`,
        message: `a remissão aponta para ${t}, que não foi renderizado (excluído por condição); proteja a remissão com a mesma condição do alvo`,
      })),
    };
  }
  const gaps: DraftGaps = { ...resolved.value.gaps, pendingDecisions: [...new Set([...resolved.value.gaps.pendingDecisions, ...(ectx.pendingChoices ?? [])])].sort() };
  const text = `${[...body, ...annexBlocks].join("\n\n")}\n`;
  const composedOutputHash = sha256Hex(text);

  // 6. M1 selado.
  const sealed = sealComposedManifest(req, {
    composedOutputHash,
    sources: manifestSourceRefs(resolved.value.usedSources, req.sources),
    officialDocRefs: [...ectx.refs.values()].sort((a, b) => a.order - b.order),
    conditionalDecisions: ectx.decisions,
    aiNarratives: ectx.ai,
    annexes: annexRefs,
    lateBound: [...ectx.lateBoundRefs.values()].sort((a, b) => (a.variable < b.variable ? -1 : a.variable > b.variable ? 1 : 0)),
    deferredPublication: resolved.value.deferredPublication,
    preliminaryDocRefs: [...ectx.prelimRefs.values()].sort((a, b) => a.order - b.order),
  }, purpose);
  if (!sealed.ok) return sealed;

  return {
    ok: true,
    value: deepFreeze({
      content: { text },
      composedOutputHash,
      manifest: sealed.value,
      protectedFragments: sctx.fragments,
      structuralBlocks: ectx.blocks,
      values: resolved.value.values,
      ...(progressive && hasGaps(gaps) ? { draftGaps: gaps } : {}),
      ...(progressive ? { draftMarkers: withUnattributed(ectx.markers, text) } : {}),
    }),
  };
}

const hasGaps = (g: DraftGaps): boolean => g.missingValues.length + g.pendingDecisions.length + g.missingTableCells.length > 0;

/** Marcador de texto fixo do modelo (sem dependência conhecida): entra como informação própria, para a conta sempre fechar com o documento. */
function withUnattributed(markers: readonly DraftMarkerRef[], text: string): readonly DraftMarkerRef[] {
  const rest = Math.max(0, countReviewMarks(text) - markers.length);
  return [...markers, ...Array.from({ length: rest }, (): DraftMarkerRef => ({ key: textOnlyKey("trecho-do-modelo"), kind: "AFIRMACAO_SEM_REGISTRO" }))];
}
