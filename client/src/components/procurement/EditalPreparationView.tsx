import { useEffect, useState, type ReactNode } from "react";
import PrepFieldControl from "./PrepFieldControl";
import Disclosure from "./Disclosure";
import { actionForDefinition, type FixAction, type StageTarget } from "@/lib/editalPreparation";
import { LICITACOES_PROFILE_PATH } from "@/utils/orgPermissions";
import {
  BLOCKING_LEVEL_LABEL, READINESS_ANCHOR, TR_OFFICIAL_EXACT_MESSAGE, TR_SELECTION_ANCHOR, buildEditalReadiness, isCertameDecision, isDecisionsOpen, isLargeOriginGroup, readinessHeadline,
  type OriginGroup, type ReadinessStep,
} from "@/lib/editalReadiness";
import { withDefinitionLabel } from "@/lib/editalTemplateBridge";
import DecisionFieldset from "./DecisionFieldset";
import ProfileDefaultsConfirmation, { type ProfileDefaultsDecision } from "./ProfileDefaultsConfirmation";
import UseAsDefaultButton from "./UseAsDefaultButton";
import type { DecisionFormState } from "@/lib/institutionalTemplatesView";
import {
  SOURCE_TITLE, formatDisplay, toFormValue,
  type FormValue, type PendingItem, type PrepField, type PreparationStateView, type SaveOutcome, type SavePlan, type SectionEdits,
} from "@/lib/editalPreparation";

export interface PreparationViewProps {
  state: PreparationStateView;
  edits: Readonly<Record<string, SectionEdits>>;
  fieldErrors: Readonly<Record<string, Record<string, string>>>;
  /**
   * Decisões a DESENHAR, AO VIVO (condicionais já aplicadas às edições) e ESTÁVEIS: um campo pendente não sai da tela ao receber valor
   * (`liveDecisionItems`). A contagem de pendências não vem daqui — é da prontidão (`buildEditalReadiness`).
   */
  pending: readonly PendingItem[];
  /** Decisões já registradas deste processo, editáveis para revisão/correção explícita (`liveRegisteredItems`). */
  registered?: readonly PendingItem[];
  optional: readonly PendingItem[];
  /** D-01 — decisões ainda não registradas exibidas no bloco da ativadora (registradas/opcionais): sinalizadas e abrem o bloco. */
  attached?: ReadonlySet<string>;
  onEdit: (source: string, field: PrepField, value: FormValue) => void;
  plan: SavePlan;
  reviewing: boolean;
  onStartReview: () => void;
  onCancelReview: () => void;
  decision: DecisionFormState;
  onDecision: (d: DecisionFormState) => void;
  showErrors: boolean;
  busy: boolean;
  outcome: SaveOutcome | null;
  notice: { kind: "ok" | "error" | "stale"; text: string } | null;
  onConfirm: () => void;
  /** Abre o TR do processo (onde os Parâmetros estruturados são informados). */
  onOpenTr?: () => void;
  /** Abre a etapa do processo onde o dado é resolvido (Itens, Pesquisa de Preços, DFD, TR). */
  onOpenStage?: (stage: StageTarget) => void;
  /** Recarrega a preparação depois de a pessoa corrigir o dado na origem. */
  onRefresh?: () => void;
  processId?: string;
  /** Escolha inicial da pessoa para a seção de decisões (`null`/ausente ⇒ segue a prontidão: recolhida com bloqueios, aberta quando pronta). */
  initialDecisionsOpen?: boolean | null;
  /** Grupos de origem GRANDES já abertos (padrão: todos recolhidos). Estado só de apresentação — nada é persistido. */
  initialOpenOriginGroups?: readonly string[];
  /** Disclosure dos campos ADICIONAIS do perfil já aberto (padrão: recolhido). */
  initialAdditionalProfileOpen?: boolean;
  /** MINUTA-REUSE-01 — confirmação única dos padrões do Perfil neste processo (ausente ⇒ só leitura). */
  profileDefaults?: { readonly canConfirm: boolean; readonly busy: boolean; readonly notice: { readonly kind: "ok" | "error"; readonly text: string } | null; readonly onConfirm: (d: ProfileDefaultsDecision) => void };
  /** Bloco "Dados para publicação" já aberto (padrão: recolhido enquanto vazio). */
  initialPublicationOpen?: boolean;
}

function FixButton({ action, onOpenStage }: { action: FixAction; onOpenStage?: (s: StageTarget) => void }) {
  const cls = "inline-block w-full rounded-lg bg-primary px-3 py-2 text-center text-xs font-medium text-primary-foreground sm:w-auto";
  if (action.href) return <a href={action.href} className={cls}>{action.label}</a>;
  if (action.stage && onOpenStage) return <button type="button" onClick={() => onOpenStage(action.stage!)} className={cls}>{action.label}</button>;
  return null;
}

function FieldBlock({ items, edits, errors, busy, onEdit, attached }: { items: readonly PendingItem[]; edits: PreparationViewProps["edits"]; errors: PreparationViewProps["fieldErrors"]; busy: boolean; onEdit: PreparationViewProps["onEdit"]; attached?: ReadonlySet<string> }) {
  // Sequências CONTÍGUAS por fonte, na ordem recebida (D-01): reagrupar por fonte separava a condicional da sua ativadora quando as
  // fontes diferem (ex.: critério de julgamento × casas decimais). Para listas já agrupadas por fonte, a renderização é a mesma.
  const runs: { src: string; items: PendingItem[] }[] = [];
  for (const i of items) {
    const last = runs[runs.length - 1];
    if (last && last.src === i.section.source) last.items.push(i); else runs.push({ src: i.section.source, items: [i] });
  }
  return (
    <div className="space-y-4">
      {runs.map((run) => (
        <div key={run.items[0].field.name} className="space-y-3" data-source={run.src}>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{SOURCE_TITLE[run.src] ?? run.src}</h4>
          {run.items.map(({ field }) => {
            const control = <PrepFieldControl key={field.path} field={field} value={edits[run.src]?.[field.path] ?? toFormValue(field, field.currentValue)}
              error={errors[run.src]?.[field.path]} disabled={busy} onChange={(v) => onEdit(run.src, field, v)} />;
            if (!attached?.has(field.name)) return control;
            return (
              <div key={field.path} className="space-y-1 border-l-2 border-amber-500 pl-3" data-attached-pending="true">
                <span className="text-xs font-medium text-amber-700 dark:text-amber-300">Ainda não registrada</span>
                {control}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}


/**
 * `<details>` que ABRE sozinho quando `autoOpen` passa a valer (D-01: condicional ainda não registrada exibida nele), mas nunca FECHA
 * sozinho — quem fecha é a pessoa. Evita o bloco recolher sob o seletor em uso quando a condicional some ou é registrada.
 */
function AutoOpenDetails({ autoOpen, children, ...rest }: { autoOpen: boolean; children: ReactNode; className?: string; "aria-label"?: string }) {
  const [open, setOpen] = useState(autoOpen);
  useEffect(() => { if (autoOpen) setOpen(true); }, [autoOpen]);
  return <details {...rest} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>{children}</details>;
}

/** Um grupo de origem: pequeno ⇒ lista direta; GRANDE (> LARGE_ORIGIN_GROUP_THRESHOLD) ⇒ contagem + ação visíveis e a lista recolhida (Disclosure). */
function OriginGroupBlock({ group: source, projetoBasico, onOpenStage, initialOpen }: { group: OriginGroup; projetoBasico: boolean; onOpenStage?: (s: StageTarget) => void; initialOpen: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  const group = source.action ? { ...source, action: actionForDefinition(source.action, projetoBasico ? "PROJETO_BASICO" : "TR") } : source;
  const n = group.items.length;
  const isTr = group.entry === "TR_SECTION";
  const list = <ul className="list-disc pl-5 text-xs">{group.items.map((b) => <li key={b.key}>{b.label} — {b.reason}</li>)}</ul>;
  return (
    <li className="space-y-2" data-origin={group.entry} data-large={isLargeOriginGroup(group) ? "true" : "false"}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group.origin}</p>
      {isLargeOriginGroup(group) ? (
        <>
          <p className="text-xs text-foreground" data-count={n}>{isTr ? `${n} parâmetros precisam ser confirmados no ${projetoBasico ? "Projeto Básico" : "TR"}` : `${n} informações precisam ser corrigidas em ${group.origin}`}</p>
          {group.action && <FixButton action={group.action} onOpenStage={onOpenStage} />}
          <Disclosure id={`edital-origem-${group.entry}`} open={open} onToggle={setOpen} title={isTr ? `Ver ${n} parâmetros` : `Ver ${n} itens`}>{list}</Disclosure>
        </>
      ) : (
        <>
          {list}
          {group.action && <FixButton action={group.action} onOpenStage={onOpenStage} />}
        </>
      )}
    </li>
  );
}

const ICON: Record<"ok" | "todo", string> = { ok: "✓", todo: "!" };
const BTN = "inline-block w-full rounded-lg bg-primary px-3 py-2 text-center text-xs font-medium text-primary-foreground sm:w-auto";

function StepRow({ step, next, children }: { step: ReadinessStep; next: boolean; children?: React.ReactNode }) {
  const tone = step.done ? "border-border" : step.category === "BLOCKING_OFFICIAL_SOURCE_REQUIRED" || step.category === "ACTION_REQUIRED_AT_ORIGIN" ? "border-destructive/50 bg-destructive/5" : "border-amber-500/50 bg-amber-500/5";
  const card = { TR_OFFICIAL: "tr", ONE_TIME_CONFIG: "perfil", ORIGIN: "origens", PROCESS_DECISIONS: "decisoes" }[step.key];
  return (
    <li className={`flex flex-col gap-2 rounded-lg border px-3 py-3 text-sm ${tone}`} data-card={card} data-category={step.category} data-next={next ? "true" : "false"}>
      <div className="flex items-start gap-2">
        <span aria-hidden="true" className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${step.done ? "bg-emerald-600 text-white" : "bg-amber-500 text-black"}`}>{step.done ? ICON.ok : ICON.todo}</span>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">{step.title}{next && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-2xs font-semibold text-primary">Próximo passo</span>}
            {!step.done && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground" data-blocks={step.blocks}>{BLOCKING_LEVEL_LABEL[step.blocks]}</span>}</p>
          <p className={step.done ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}><span className="sr-only">{step.done ? "Pronto: " : "Pendente: "}</span>{step.summary}</p>
        </div>
      </div>
      {children}
    </li>
  );
}

/**
 * "Preparação do Edital institucional" — READINESS-FIRST + PROGRESSIVE DISCLOSURE + ZERO_REENTRY.
 * Uma tela, uma progressão: (1) TR oficial exato → (2) configuração única do órgão → (3) dados a corrigir na ORIGEM → (4) decisões DESTE certame.
 * Com pré-requisito bloqueando, as decisões ficam recolhidas (e abrem sozinhas quando as fontes ficam prontas); a pessoa pode abri-las a
 * qualquer momento. O que o sistema já sabe aparece recolhido em "Ver dados reaproveitados"; o detalhe técnico em "Ver detalhes técnicos".
 * Uma confirmação humana registra todas as decisões digitadas (escritas sequenciais pelas autoridades existentes). Nada aqui cria autoridade:
 * a prontidão é um view-model puro derivado do estado que a API já entrega.
 */
export default function EditalPreparationView(p: PreparationViewProps) {
  const { state } = p;
  const [userChoice, setUserChoice] = useState<boolean | null>(p.initialDecisionsOpen ?? null);
  const [additionalOpen, setAdditionalOpen] = useState(p.initialAdditionalProfileOpen ?? false);
  const [publicationOpen, setPublicationOpen] = useState(p.initialPublicationOpen ?? false);
  const readiness = buildEditalReadiness(state, p.edits);
  const { counters, details } = readiness;
  const decisionsOpen = isDecisionsOpen(readiness, userChoice);
  const decisions = p.pending.filter(isCertameDecision);
  const registeredDecisions = (p.registered ?? []).filter(isCertameDecision);
  // D-01 — condicionais ainda NÃO registradas exibidas junto da ativadora registrada: o bloco abre sozinho para não escondê-las.
  const attachedIn = (items: readonly PendingItem[]) => items.filter((i) => p.attached?.has(i.field.name)).length;
  const pendingInRegistered = attachedIn(registeredDecisions);
  const registeredOnly = registeredDecisions.length - pendingInRegistered;
  const pendingInOptional = attachedIn(p.optional);
  const optionalOnly = p.optional.length - pendingInOptional;
  const attachedHint = (n: number) => `${n} ${n === 1 ? "decisão ainda não registrada aparece" : "decisões ainda não registradas aparecem"} logo abaixo da decisão que a${n === 1 ? "" : "s"} ativou.`;
  const scheduleBlock = decisions.filter((i) => i.field.authority === "CERTAME_SCHEDULE");
  const decisionBlock = decisions.filter((i) => i.field.authority !== "CERTAME_SCHEDULE");
  const allFields = state.sections.flatMap((s2) => s2.fields.map((field) => ({ section: s2, field })));
  // Dados de PUBLICAÇÃO (completionPolicy) têm bloco próprio: nunca se misturam ao cronograma das decisões deste certame.
  const derivedSchedule = allFields.filter(({ field }) => field.authority === "CERTAME_SCHEDULE" && field.status === "AUTO" && !field.completionPolicy);
  const awaitingSchedule = allFields.filter(({ field }) => field.authority === "CERTAME_SCHEDULE" && field.status === "AWAITING" && !field.completionPolicy);
  const publicationFields = allFields.filter(({ field }) => field.completionPolicy === "DEFERRED_PUBLICATION");
  const publicationEditable = publicationFields.filter(({ field }) => field.status === "DEFERRED" || (field.status === "DECIDED" && field.editable));
  const publicationReadOnly = publicationFields.filter(({ field }) => field.status === "AUTO" || field.status === "AWAITING" || field.status === "ORG_DEFAULT");
  const autoFields = allFields.filter(({ field }) => (["AUTO", "ORG_REUSED", "UPSTREAM"] as string[]).includes(field.status));
  const decidedFields = allFields.filter(({ field }) => field.status === "DECIDED");
  const autoCanonical = state.canonicalFields.filter((c) => c.status === "AUTO" && c.authority !== "LIFECYCLE_SYSTEM");
  const systemCanonical = state.canonicalFields.filter((c) => c.status === "AUTO" && c.authority === "LIFECYCLE_SYSTEM");
  const profile = readiness.profile;   // MESMA fonte do contador: lista "O que falta" = ONE_TIME_CONFIGURATION_REQUIRED_TOTAL
  // LICIGOV-FAST (H5): políticas do órgão com pendência INFORMATIVA — fora do contador de configuração obrigatória (não travam a geração).
  const orgContentPending = (state.upstream?.contentPending ?? []).filter((c) => c.fix === "ORG_PROFILE");
  const defaultsApplied = allFields.filter(({ field }) => field.status === "ORG_DEFAULT");
  const eligibleDecided = allFields.filter(({ field }) => field.status === "DECIDED" && field.defaultEligible && field.hasValue).map(({ field }) => field);
  const canSave = p.plan.writes.length > 0 && Object.keys(p.plan.errors).length === 0 && !p.busy;
  const hasDecisionArea = decisions.length > 0 || derivedSchedule.length > 0 || awaitingSchedule.length > 0 || p.optional.length > 0 || registeredDecisions.length > 0;
  const blocking = readiness.blockingPrerequisites;
  const stepByKey = Object.fromEntries(readiness.steps.map((st) => [st.key, st])) as Record<ReadinessStep["key"], ReadinessStep>;
  const trStep = stepByKey.TR_OFFICIAL; const cfgStep = stepByKey.ONE_TIME_CONFIG; const originStep = stepByKey.ORIGIN; const decStep = stepByKey.PROCESS_DECISIONS;
  const label = (text: string) => withDefinitionLabel(text, state.definitionDocument?.kind);
  const openDecisions = () => {
    setUserChoice(true);
    if (typeof document !== "undefined") document.getElementById("edital-decisoes")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  return (
    <section id={READINESS_ANCHOR} aria-label="Preparação do Edital institucional" className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <header className="space-y-1">
        <h2 className="text-base font-semibold text-foreground">Preparação do Edital institucional</h2>
        <p className="text-sm text-muted-foreground" data-testid="readiness-headline">{readinessHeadline(counters)}</p>
        {readiness.pendingByLevel.length > 0 && (
          <ul className="mt-1 flex flex-wrap gap-2 text-xs" data-testid="pending-by-level">
            {readiness.pendingByLevel.map((l) => <li key={l.level} data-level={l.level} className="rounded border border-border px-2 py-0.5 text-muted-foreground">{l.label}: <strong className="text-foreground">{l.count}</strong></li>)}
          </ul>
        )}
      </header>

      {/* C. Prontidão / o que falta — UM vocabulário, uma progressão (próximo passo destacado). */}
      <ol className="grid grid-cols-1 gap-2 md:grid-cols-2" aria-label="Prontidão da preparação">
        <StepRow step={trStep} next={readiness.nextStep === "TR_OFFICIAL"}>
          {readiness.tr.status !== "OK" && (
            <div className="space-y-2">
              <p role={state.trPin.state === "INVALID" ? "alert" : "status"} className={`text-xs ${state.trPin.state === "INVALID" ? "text-destructive" : "text-amber-700 dark:text-amber-300"}`} data-code={readiness.tr.status}>
                {label(readiness.tr.message ?? TR_OFFICIAL_EXACT_MESSAGE)}{" "}
                {readiness.tr.awaitingDecision ? null : label(state.trPin.state === "INVALID"
                  ? (state.trPin.code.startsWith("TR_STRUCTURED_")
                    ? "O Termo de Referência oficial selecionado não corresponde aos parâmetros estruturados atuais. Revise/emita a versão correspondente do TR antes de prosseguir."
                    : "O TR selecionado não é mais válido (existe versão mais recente ou ele divergiu). Selecione novamente o TR exato (oficial ou minuta atual).")
                  : "As informações já registradas no TR são reaproveitadas a partir da versão selecionada.")}
              </p>
              {!readiness.tr.awaitingDecision && <a href={`#${TR_SELECTION_ANCHOR}`} className={BTN}>{label("Selecionar TR")}</a>}
            </div>
          )}
        </StepRow>
        <StepRow step={cfgStep} next={readiness.nextStep === "ONE_TIME_CONFIG"}>
          {!cfgStep.done && <a href={LICITACOES_PROFILE_PATH} className={BTN}>Configurar agora</a>}
        </StepRow>
        <StepRow step={originStep} next={readiness.nextStep === "ORIGIN"} />
        <StepRow step={decStep} next={readiness.nextStep === "PROCESS_DECISIONS"}>
          {blocking && counters.PROCESS_DECISIONS_TOTAL > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">{counters.PROCESS_DECISIONS_TOTAL} {counters.PROCESS_DECISIONS_TOTAL === 1 ? "decisão será necessária" : "decisões serão necessárias"} após resolver as pendências acima.</p>
              {!decisionsOpen && <button type="button" onClick={openDecisions} aria-controls="edital-decisoes" className="w-full rounded-lg border border-input px-3 py-2 text-xs font-medium sm:w-auto">Ver decisões agora</button>}
            </div>
          )}
        </StepRow>
      </ol>

      {readiness.sourcesReady && (
        <div role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3 py-3 text-sm" data-readiness="READY">
          <p className="font-semibold text-emerald-800 dark:text-emerald-300">Fontes e configurações prontas.</p>
          {counters.PROCESS_DECISIONS_TOTAL > 0 && <p className="text-foreground">Agora defina as decisões específicas deste certame.</p>}
        </div>
      )}

      {/* D. Configuração única (somente o que ESTE Edital exige) e ações na origem. */}
      {cfgStep.count > 0 && (
        <div role="status" className="space-y-2 rounded-lg border border-amber-500/40 p-3" aria-label="Perfil institucional de Licitações incompleto">
          <h3 className="text-sm font-semibold text-foreground">Complete a configuração única do órgão</h3>
          <p className="text-xs text-muted-foreground">
            Estes são dados do ÓRGÃO, não do processo — {cfgStep.count} {cfgStep.count === 1 ? "informação necessária para este Edital" : "informações necessárias para este Edital"}
            {details.profileRoles > 0 ? ` (${details.profileRoles} ${details.profileRoles === 1 ? "papel institucional" : "papéis institucionais"} · ${details.profilePolicies} ${details.profilePolicies === 1 ? "política" : "políticas"})` : ""}.
            Configure uma vez; nenhum Edital pede estes dados de novo.
          </p>
          <a href={LICITACOES_PROFILE_PATH} className={BTN}>Configurar agora</a>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">O que falta para este Edital — {profile.required.length}</summary>
            <ul className="mt-1 list-disc pl-5" data-profile-list="required">{profile.required.map((i) => <li key={i.name}>{i.description} — {i.reason}</li>)}</ul>
          </details>
        </div>
      )}
      {/* LICIGOV-FAST (H5) — políticas do órgão ainda não registradas que NÃO impedem gerar a minuta (o texto traz o marcador governado). */}
      {orgContentPending.length > 0 && (
        <div role="status" className="space-y-2 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 text-sm" aria-label="Pendências informativas do órgão" data-org-content-pending={orgContentPending.length}>
          <p className="font-medium text-foreground">Pendências informativas — não impedem gerar a minuta</p>
          <ul className="list-disc space-y-1 pl-5 text-xs">{orgContentPending.map((i) => <li key={i.name}><strong>{i.description}</strong> — {i.reason} <span className="text-muted-foreground">({i.providedBy})</span></li>)}</ul>
          <a href={LICITACOES_PROFILE_PATH} className="text-xs text-primary underline">Informar no Perfil de Licitações</a>
        </div>
      )}
      {profile.additional.length > 0 && (
        <div className="space-y-2" data-profile-additional={profile.additional.length}>
          <p className="text-xs text-muted-foreground">O Perfil institucional possui {profile.additional.length} {profile.additional.length === 1 ? "campo adicional não preenchido" : "campos adicionais não preenchidos"}, não necessário{profile.additional.length === 1 ? "" : "s"} para este Edital.</p>
          <Disclosure id="edital-perfil-adicionais" open={additionalOpen} onToggle={setAdditionalOpen} title="Ver campos adicionais do perfil">
            <ul className="list-disc pl-5 text-xs" data-profile-list="additional">{profile.additional.map((i) => <li key={i.name}>{i.description} — {i.reason}</li>)}</ul>
          </Disclosure>
        </div>
      )}

      {readiness.originGroups.length > 0 && (
        <div role="alert" className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm" aria-label="Dados a resolver na origem">
          <h3 className="font-semibold text-destructive">Dados a resolver na origem</h3>
          <p className="text-xs text-muted-foreground">Estas informações têm autoridade própria (plataforma, itens, pesquisa de preços, cadastro, TR) e NÃO são digitadas no Edital. Resolva-as na origem; esta tela atualiza em seguida.</p>
          <ul className="space-y-4">
            {readiness.originGroups.map((g) => <OriginGroupBlock key={g.entry} group={g} projetoBasico={state.definitionDocument?.kind === "PROJETO_BASICO"} onOpenStage={p.onOpenStage} initialOpen={p.initialOpenOriginGroups?.includes(g.entry) ?? false} />)}
          </ul>
          {p.onRefresh && <button type="button" onClick={p.onRefresh} className="w-full rounded-lg border border-input px-3 py-2 text-xs sm:w-auto">Já corrigi — atualizar</button>}
        </div>
      )}
      {p.onOpenTr && details.trParametersToConfirm > 0 && !readiness.originGroups.some((g) => g.entry === "TR_SECTION" && g.action) && (
        state.definitionDocument?.kind === "PROJETO_BASICO" && p.onOpenStage
          ? <button type="button" onClick={() => p.onOpenStage!("projeto_basico")} className={BTN}>Abrir o Projeto Básico</button>
          : <button type="button" onClick={p.onOpenTr} className={BTN}>Abrir o TR</button>
      )}

      {p.notice && (
        <p role={p.notice.kind === "ok" ? "status" : "alert"} className={`text-sm ${p.notice.kind === "ok" ? "text-emerald-700 dark:text-emerald-300" : p.notice.kind === "stale" ? "text-amber-700 dark:text-amber-300" : "text-destructive"}`}>{p.notice.text}</p>
      )}
      {p.outcome && (p.outcome.registered.length > 0 || p.outcome.failed) && (
        <div role={p.outcome.failed ? "alert" : "status"} className="rounded-lg border border-border px-3 py-2 text-sm">
          {p.outcome.registered.length > 0 && <p>Já registrado: {p.outcome.registered.map((w) => (w.source ? SOURCE_TITLE[w.source] ?? w.source : "Configuração do certame")).join(", ")}.</p>}
          {p.outcome.failed && <p className="text-destructive">Parou em {p.outcome.failed.write.source ? SOURCE_TITLE[p.outcome.failed.write.source] ?? p.outcome.failed.write.source : "Configuração do certame"}: nada foi sobrescrito. {p.outcome.notExecuted.length > 0 ? `${p.outcome.notExecuted.length} registro(s) não executado(s) — revise e confirme novamente.` : ""}</p>}
        </div>
      )}

      {/* E. Decisões deste certame — recolhidas por padrão enquanto houver pré-requisito bloqueando; abrem sozinhas quando as fontes ficam prontas. */}
      {hasDecisionArea && (
        <Disclosure
          id="edital-decisoes" open={decisionsOpen} onToggle={setUserChoice}
          title={`Decisões deste certame — ${counters.PROCESS_DECISIONS_TOTAL}`}
          hint={blocking ? `${counters.PROCESS_DECISIONS_TOTAL} ${counters.PROCESS_DECISIONS_TOTAL === 1 ? "decisão será necessária" : "decisões serão necessárias"} após resolver as pendências acima. Você pode abrir para consultar.` : undefined}
        >
          {scheduleBlock.length > 0 && (
            <div className="space-y-3 rounded-lg border border-border p-3" aria-label="Cronograma do certame">
              <h3 className="text-sm font-semibold text-foreground">Cronograma do certame — datas independentes</h3>
              <p className="text-xs text-muted-foreground">Informe só as datas e horários independentes. O que é equivalente técnico só é derivado quando o Perfil da plataforma declara a regra.</p>
              <FieldBlock items={scheduleBlock} edits={p.edits} errors={p.fieldErrors} busy={p.busy} onEdit={p.onEdit} />
            </div>
          )}
          {(derivedSchedule.length > 0 || awaitingSchedule.length > 0) && (
            <div className="space-y-2 rounded-lg border border-border p-3" aria-label="Datas e horários derivados">
              <h3 className="text-sm font-semibold text-foreground">Cronograma do certame — datas e horários derivados</h3>
              <ul className="space-y-1 text-xs">
                {derivedSchedule.map(({ field }) => (
                  <li key={field.name} data-derived="true"><span className="text-foreground">{field.description || field.name}:</span> {formatDisplay(field.type, field.displayValue)} <em className="text-muted-foreground">— Derivado automaticamente pela regra configurada no Perfil da plataforma (somente leitura)</em></li>
                ))}
                {awaitingSchedule.map(({ field }) => (
                  <li key={field.name} data-derived="awaiting"><span className="text-foreground">{field.description || field.name}:</span> <em className="text-muted-foreground">{field.origin?.label ?? "aguarda a data independente que o determina"} (somente leitura)</em></li>
                ))}
              </ul>
            </div>
          )}
          {decisionBlock.length > 0 && (
            <div className="space-y-3 rounded-lg border border-border p-3" aria-label="Decisões do certame">
              <h3 className="text-sm font-semibold text-foreground">Decisões deste certame</h3>
              <p className="text-xs text-muted-foreground">Registradas uma vez na Configuração do certame; o Edital e os demais documentos apenas a consomem.</p>
              <FieldBlock items={decisionBlock} edits={p.edits} errors={p.fieldErrors} busy={p.busy} onEdit={p.onEdit} />
            </div>
          )}
          {registeredDecisions.length > 0 && (
            <AutoOpenDetails className="rounded-lg border border-border" aria-label="Decisões já registradas deste certame" autoOpen={pendingInRegistered > 0}>
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Decisões já registradas — {registeredOnly} (revisar ou corrigir)</summary>
              <div className="space-y-2 px-3 pb-3">
                <p className="text-xs text-muted-foreground">Valores registrados na Configuração do certame. Alterar um valor e salvar registra uma NOVA decisão, com confirmação e histórico; nada muda sem salvar.</p>
                {pendingInRegistered > 0 && (
                  <p role="status" className="text-xs text-amber-700 dark:text-amber-300" data-testid="pending-in-registered">
                    {attachedHint(pendingInRegistered)}
                  </p>
                )}
                <FieldBlock items={registeredDecisions} edits={p.edits} errors={p.fieldErrors} busy={p.busy} onEdit={p.onEdit} attached={p.attached} />
              </div>
            </AutoOpenDetails>
          )}
          {p.optional.length > 0 && (
            <AutoOpenDetails className="rounded-lg border border-border" aria-label="Decisões opcionais deste certame" autoOpen={pendingInOptional > 0}>
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Decisões opcionais (ativam campos adicionais) — {optionalOnly}</summary>
              <div className="space-y-2 px-3 pb-3">
                {pendingInOptional > 0 && <p role="status" className="text-xs text-amber-700 dark:text-amber-300" data-testid="pending-in-optional">{attachedHint(pendingInOptional)}</p>}
                <FieldBlock items={p.optional} edits={p.edits} errors={p.fieldErrors} busy={p.busy} onEdit={p.onEdit} attached={p.attached} />
              </div>
            </AutoOpenDetails>
          )}
        </Disclosure>
      )}
      {/* Dados para publicação — NÃO impedem a elaboração do Edital; informados quando o certame estiver pronto para publicação. */}
      {publicationFields.length > 0 && (
        <Disclosure
          id="edital-publicacao" open={publicationOpen} onToggle={setPublicationOpen}
          title={`Dados para publicação — ${counters.DEFERRED_PUBLICATION_TOTAL > 0 ? `${counters.DEFERRED_PUBLICATION_TOTAL} a preencher depois` : "preenchidos"}`}
          hint={counters.DEFERRED_PUBLICATION_TOTAL > 0 ? "Estes dados não impedem a elaboração do Edital. Informe-os quando o certame estiver pronto para publicação." : undefined}
        >
          <p className="text-xs text-muted-foreground" data-publication-note="true">Estes dados não impedem a elaboração do Edital. Informe-os quando o certame estiver pronto para publicação.</p>
          {publicationEditable.length > 0 && <FieldBlock items={publicationEditable} edits={p.edits} errors={p.fieldErrors} busy={p.busy} onEdit={p.onEdit} />}
          {publicationReadOnly.length > 0 && (
            <ul className="space-y-1 text-xs" aria-label="Dados para publicação derivados">
              {publicationReadOnly.map(({ field }) => (
                <li key={field.name}><span className="text-foreground">{field.description || field.name}:</span> {field.status === "AWAITING" ? <em className="text-muted-foreground">{field.origin?.label ?? "aguarda a data independente que o determina"} (somente leitura)</em> : <>{formatDisplay(field.type, field.displayValue)} <em className="text-muted-foreground">— derivado automaticamente (somente leitura)</em></>}</li>
              ))}
            </ul>
          )}
        </Disclosure>
      )}
      {counters.PROCESS_DECISIONS_TOTAL === 0 && p.plan.writes.length === 0 && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">Nenhuma decisão pendente. Verifique o preflight para gerar o Edital.</p>}

      {p.plan.writes.length > 0 && !p.reviewing && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <button type="button" disabled={!canSave} onClick={p.onStartReview} className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground sm:w-auto">Salvar preparação do Edital</button>
          <span className="text-xs text-muted-foreground">{p.plan.decisionCount} {p.plan.decisionCount === 1 ? "decisão" : "decisões"} para registrar</span>
        </div>
      )}

      {p.reviewing && (
        <div className="space-y-3 rounded-lg border border-primary/40 p-3" role="dialog" aria-label="Revisar e registrar decisões">
          <p className="text-sm font-semibold">{p.plan.decisionCount} {p.plan.decisionCount === 1 ? "decisão será registrada" : "decisões serão registradas"}:</p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">{p.plan.writes.flatMap((w) => w.lines.map((l) => <li key={`${w.id}-${l}`}>{l}</li>))}</ul>
          <DecisionFieldset decision={p.decision} onDecision={p.onDecision} showErrors={p.showErrors} consent="Confirmo, como pessoa responsável, o REGISTRO destas decisões (não é preenchimento automático)." />
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" disabled={p.busy} onClick={p.onConfirm} className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground sm:w-auto">{p.busy ? "Registrando…" : "Confirmar e registrar"}</button>
            <button type="button" disabled={p.busy} onClick={p.onCancelReview} className="w-full rounded-lg border border-input px-4 py-2 text-sm sm:w-auto">Voltar</button>
          </div>
        </div>
      )}

      <ProfileDefaultsConfirmation items={defaultsApplied} canConfirm={p.profileDefaults?.canConfirm ?? false} busy={p.profileDefaults?.busy ?? false}
        notice={p.profileDefaults?.notice ?? null} onConfirm={(d) => p.profileDefaults?.onConfirm(d)} />

      {eligibleDecided.length > 0 && (
        <details className="rounded-lg border border-border" aria-label="Decisões que podem virar padrão institucional">
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Usar como padrão institucional nos próximos processos — {eligibleDecided.length}</summary>
          <ul className="space-y-2 px-3 pb-3 text-sm">
            {eligibleDecided.map((f) => (
              <li key={f.name} className="space-y-1">
                <p>{f.description || f.name}: <strong>{formatDisplay(f.type, f.displayValue ?? f.currentValue)}</strong></p>
                <UseAsDefaultButton name={f.name} description={f.description || f.name} type={f.type} value={f.currentValue} processId={p.processId} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* F. Dados reaproveitados — exatamente AUTO_RESOLVED_TOTAL (nenhum pendente, nenhum oculto, nenhuma decisão humana contada como automática). */}
      <details className="rounded-lg border border-border">
        <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Ver dados reaproveitados — {counters.AUTO_RESOLVED_TOTAL}</summary>
        <ul className="space-y-1 px-3 pb-3 text-sm">
          {autoCanonical.map((c) => (
            <li key={c.name}>
              <details>
                <summary className="cursor-pointer">{c.description || c.name}: <span className="text-muted-foreground">{formatDisplay(c.type, c.displayValue)}</span></summary>
                <dl className="ml-4 text-xs text-muted-foreground"><dt>Origem</dt><dd>{c.origin.label}</dd>{c.origin.ref && <><dt>Referência</dt><dd>{Object.entries(c.origin.ref).map(([k, v]) => `${k}: ${v}`).join(" · ")}</dd></>}</dl>
              </details>
            </li>
          ))}
          {autoFields.map(({ field }) => (
            <li key={field.name}>
              <details>
                <summary className="cursor-pointer">{field.description || field.name}: <span className="text-muted-foreground">{formatDisplay(field.type, field.displayValue)}</span>{field.status === "ORG_REUSED" && <em className="ml-2 text-xs text-emerald-700 dark:text-emerald-300">Reutilizado do perfil institucional</em>}{field.status === "UPSTREAM" && <em className="ml-2 text-xs text-emerald-700 dark:text-emerald-300">Reutilizado do TR</em>}</summary>
                <dl className="ml-4 text-xs text-muted-foreground"><dt>Valor</dt><dd>{formatDisplay(field.type, field.displayValue)}</dd><dt>Origem</dt><dd>{field.origin?.label}</dd><dt>Autoridade</dt><dd>{field.authority}</dd>{field.shadowedLegacy && <><dt>Aviso técnico</dt><dd>Havia um valor legado registrado neste campo; ele foi preservado no histórico e é ignorado porque a autoridade canônica prevalece.</dd></>}{field.origin?.ref && <><dt>Referência</dt><dd>{Object.entries(field.origin.ref).map(([k, v]) => `${k}: ${v}`).join(" · ")}</dd></>}</dl>
              </details>
            </li>
          ))}
          {decidedFields.length > 0 && (
            <li className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Decisões já registradas — {decidedFields.length}</li>
          )}
          {decidedFields.map(({ field }) => (
            <li key={field.name}>{field.description || field.name}: <span className="text-muted-foreground">{formatDisplay(field.type, field.displayValue)}</span></li>
          ))}
          {systemCanonical.length > 0 && (
            <li className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Atribuídos pelo sistema na emissão — {systemCanonical.length}</li>
          )}
          {systemCanonical.map((c) => (
            <li key={c.name}>{c.description || c.name}: <span className="text-muted-foreground">{formatDisplay(c.type, c.displayValue)}</span></li>
          ))}
        </ul>
      </details>

      {/* G. Detalhes técnicos — decomposição dos contadores (a superfície principal não precisa disto). */}
      <details className="rounded-lg border border-border">
        <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Ver detalhes técnicos</summary>
        <div className="space-y-1 px-3 pb-3 text-xs text-muted-foreground">
          <p>Catálogo {state.catalogVersion} · revisão {state.revisionId}</p>
          <p>CAS: Configuração do certame {state.revisions.process} · órgão {state.revisions.organization} · orçamento {state.revisions.budget}</p>
          <p>Contadores: obtidos automaticamente {counters.AUTO_RESOLVED_TOTAL} (campos {details.autoFromFields} + autoridades canônicas {details.autoFromCanonicalAuthorities}) · pendências na origem {counters.ORIGIN_ACTION_REQUIRED_TOTAL} (dados {details.sourceIssues} + parâmetros do TR {details.trParametersToConfirm} + TR oficial {details.trOfficialRequired ? 1 : 0}) · configuração única {counters.ONE_TIME_CONFIGURATION_REQUIRED_TOTAL} · decisões do certame {counters.PROCESS_DECISIONS_TOTAL} (datas independentes {details.scheduleIndependent}; derivadas {details.scheduleDerived})</p>
          <p>Campos do modelo: {state.metrics.TOTAL_TEMPLATE_FIELDS} · decisões já registradas {details.decisionsRegistered} · condicionais ocultos {details.conditionalHidden} · pós-homologação {details.postAwardHidden} · atribuídos na emissão {details.systemAtIssuance} · perfil necessário a este Edital {details.requiredForCurrentDocument} · perfil adicional não preenchido {details.profileGlobalIncomplete}</p>
          <ul className="list-disc pl-5">{decisions.map(({ field }) => <li key={field.name} className="font-mono">{field.name} ← {field.source}.{field.path} ({field.type})</li>)}</ul>
        </div>
      </details>
    </section>
  );
}
