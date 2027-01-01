import { useMemo, useRef, useState } from "react";
import type React from "react";
import { trpc } from "../../lib/trpc";
import PrepFieldControl from "./PrepFieldControl";
import CatmatThresholdConfig from "./CatmatThresholdConfig";
import DecisionFieldset from "./DecisionFieldset";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import {
  buildDefaultsEdit, buildPlatform, buildRoles, changedPlatforms, defaultAsPrepField, changedRoles, emptyRoleForm, platformToForm, profileAsPrepView, profileCompletenessSummary, roleToForm, withoutDefault,
  type PlatformForm, type ProfileStateView, type RoleAssignmentView, type RoleForm,
} from "@/lib/contextReuse";
import {
  STALE_NOTICE, buildSavePlan, executeSavePlan, formatDisplay, isStaleSave, toFormValue, type FormValue, type PlannedWrite, type PrepField, type SectionEdits,
} from "@/lib/editalPreparation";
import { PROFILE_SECTIONS, initialProfileSection, sectionOfField, type ProfileSectionId } from "@/lib/licitacoesProfileSections";
import { decisionPayload, emptyDecisionForm, validateDecisionForm, type DecisionFormState } from "@/lib/institutionalTemplatesView";

const INPUT = "rounded-lg border border-input bg-background px-3 py-2 text-sm";
const today = () => new Date().toISOString().slice(0, 10);
const STATE_LABEL: Record<string, string> = { OK: "designado", MISSING: "não designado", STALE: "vencido" };

/**
 * "Perfil institucional de Licitações" (Configurações): papéis (nome, cargo, ato/portaria/delegação, data de referência, vigência),
 * políticas estáveis do órgão e padrões institucionais. Configuração ÚNICA por órgão; mudar cria NOVA revisão (Editais já gerados
 * mantêm a que usaram). Mesmo ledger do perfil do órgão; escritas sequenciais com CAS encadeado.
 */
export default function LicitacoesProfilePanel() {
  const utils = trpc.useUtils();
  const query = trpc.procurementProcess.licitacoesProfile.useQuery({});
  const recordOrg = trpc.institutionalTemplates.governed.recordOrganizationFields.useMutation();
  const recordProfile = trpc.institutionalTemplates.governed.recordLicitacoesProfile.useMutation();
  const data = query.data as { status: "UNAVAILABLE"; reason: string } | ProfileStateView | undefined;
  const state = data?.status === "READY" ? data : undefined;

  const [roleForms, setRoleForms] = useState<Record<string, RoleForm>>({});
  const [platformForms, setPlatformForms] = useState<Record<string, PlatformForm>>({});
  const [edits, setEdits] = useState<Record<string, SectionEdits>>({});
  const [defaultEdits, setDefaultEdits] = useState<Record<string, FormValue>>({});
  const [decision, setDecision] = useState<DecisionFormState>(() => emptyDecisionForm(today()));
  const [showErrors, setShowErrors] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<ProfileSectionId | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "stale"; text: string } | null>(null);
  const keys = useRef<Record<string, string>>({});

  const formOf = (role: string, a: RoleAssignmentView | null): RoleForm => roleForms[role] ?? roleToForm(a);
  const roleBuild = useMemo(() => {
    if (!state) return { roles: {}, errors: {}, changed: [] as string[] };
    const merged = Object.fromEntries(state.roles.map((r) => [r.role, formOf(r.role, r.assignment)]));
    const built = buildRoles(merged);
    const current = Object.fromEntries(state.roles.map((r) => [r.role, r.assignment]));
    return { ...built, changed: changedRoles(current, built.roles) };
  }, [state, roleForms]);
  const platformBuild = useMemo(() => {
    if (!state) return { profiles: {} as Record<string, ReturnType<typeof buildPlatform>["profile"]>, errors: {} as Record<string, string>, changed: [] as string[] };
    const profiles: Record<string, ReturnType<typeof buildPlatform>["profile"]> = {}; const errors: Record<string, string> = {};
    for (const p of state.platforms) {
      const b = buildPlatform(platformForms[p.slug] ?? platformToForm(p));
      profiles[p.slug] = b.profile; if (b.error) errors[p.slug] = b.error;
    }
    return { profiles, errors, changed: changedPlatforms(state.platforms, profiles) };
  }, [state, platformForms]);
  const plan = useMemo(() => (state ? buildSavePlan(profileAsPrepView(state), { edits }) : { writes: [], errors: {}, decisionCount: 0 }), [state, edits]);

  const defaultsBuild = useMemo(() => (state ? buildDefaultsEdit(state.defaults, defaultEdits) : { defaults: {}, errors: {} as Record<string, string>, changed: [] }), [state, defaultEdits]);

  if (!data) return query.isLoading ? <p className="text-sm text-muted-foreground">Carregando o Perfil de Licitações…</p> : null;
  // O limiar CATMAT/CATSER não depende dos modelos institucionais: continua configurável quando o restante do Perfil está indisponível.
  if (!state) return <div className="space-y-4"><p className="text-sm text-muted-foreground">{(data as { reason: string }).reason}</p><CatmatThresholdConfig /></div>;

  const total = plan.decisionCount + roleBuild.changed.length + platformBuild.changed.length + defaultsBuild.changed.length;
  const canSave = total > 0 && Object.keys(plan.errors).length === 0 && Object.keys(roleBuild.errors).length === 0 && Object.keys(platformBuild.errors).length === 0
    && Object.keys(defaultsBuild.errors).length === 0 && !busy;
  const needed = state.roles.filter((r) => r.usedBy.length > 0);
  const others = state.roles.filter((r) => r.usedBy.length === 0);

  const onEdit = (source: string, f: PrepField, v: FormValue) => setEdits((p) => ({ ...p, [source]: { ...(p[source] ?? {}), [f.path]: v } }));
  const setRole = (role: string, a: RoleAssignmentView | null, patch: Partial<RoleForm>) => setRoleForms((p) => ({ ...p, [role]: { ...formOf(role, a), ...patch } }));

  const save = async () => {
    setShowErrors(true);
    if (!validateDecisionForm(decision).valid || total === 0) return;
    const act = decisionPayload(decision);   // sem ato formal ⇒ `decision` omitida: o servidor registra com o usuário autenticado
    const key = (id: string) => (keys.current[id] ??= crypto.randomUUID());
    setBusy(true); setNotice(null);
    const isStale = (e: unknown) => isStaleSave((e as { data?: { code?: string } }).data?.code, e instanceof Error ? e.message : String(e));
    try {
      let revision = state.revision;
      if (plan.writes.length > 0) {
        const out = await executeSavePlan(plan.writes, { organization: revision, process: 0, budget: 0 }, {
          async write(w: PlannedWrite, expectedRevision: number) {
            const r = await recordOrg.mutateAsync({ confirm: true, idempotencyKey: key(w.id), ...act, expectedRevision, catalogVersion: state.catalogVersion, source: w.source as "POLICY" | "IDENTITY", fields: w.fields ?? {} });
            revision = r.decision.revision;
            return { revision: r.decision.revision };
          },
        }, isStale);
        if (out.failed) {
          if (out.failed.stale) { keys.current = {}; setNotice({ kind: "stale", text: STALE_NOTICE }); }
          else setNotice({ kind: "error", text: domainErrorMessage(out.failed.message, "Não foi possível registrar.") });
          await utils.procurementProcess.licitacoesProfile.invalidate();
          return;
        }
      }
      if (roleBuild.changed.length > 0 || platformBuild.changed.length > 0 || defaultsBuild.changed.length > 0) {
        const r = await recordProfile.mutateAsync({
          confirm: true, idempotencyKey: key("roles"), ...act, expectedRevision: revision, catalogVersion: state.catalogVersion,
          ...(roleBuild.changed.length > 0 ? { roles: roleBuild.roles } : {}),
          ...(defaultsBuild.changed.length > 0 ? { defaults: defaultsBuild.defaults } : {}),
          ...(platformBuild.changed.length > 0 ? { platforms: Object.fromEntries(platformBuild.changed.map((slug) => [slug, platformBuild.profiles[slug]])) } : {}),
        } as never);
        revision = r.decision.revision;
      }
      keys.current = {}; setEdits({}); setDefaultEdits({}); setRoleForms({}); setPlatformForms({}); setReviewing(false); setDecision((d) => ({ ...d, confirmed: false }));
      setNotice({ kind: "ok", text: `Perfil registrado (revisão ${revision}). Os próximos Editais reutilizam estes dados; Editais já gerados mantêm a revisão que usaram.` });
    } catch (e) {
      if (isStale(e)) { keys.current = {}; setNotice({ kind: "stale", text: STALE_NOTICE }); }
      else setNotice({ kind: "error", text: domainErrorMessage(e instanceof Error ? e.message : String(e), "Não foi possível registrar o perfil.") });
    } finally {
      await utils.procurementProcess.licitacoesProfile.invalidate();
      await utils.procurementProcess.editalTemplatePreparation.invalidate();
      setBusy(false);
    }
  };

  const removeDefault = async (name: string) => {
    setShowErrors(true);
    if (!validateDecisionForm(decision).valid) { setReviewing(true); return; }
    setBusy(true);
    try {
      await recordProfile.mutateAsync({
        confirm: true, idempotencyKey: crypto.randomUUID(), expectedRevision: state.revision, catalogVersion: state.catalogVersion, defaults: withoutDefault(state.defaults, name),
        ...decisionPayload(decision),
      } as never);
      setNotice({ kind: "ok", text: "Padrão institucional removido. Processos futuros voltam a pedir esta decisão." });
    } catch (e) { setNotice({ kind: "error", text: domainErrorMessage(e instanceof Error ? e.message : String(e), "Não foi possível remover o padrão.") }); }
    finally { await utils.procurementProcess.licitacoesProfile.invalidate(); setBusy(false); }
  };

  const defaultsSet = state.defaults.filter((d) => d.hasValue);
  const fields = state.sections.flatMap((sec) => sec.fields.map((f) => ({ source: sec.source as string, f, section: sectionOfField(f) })));
  const pendingIn: Partial<Record<ProfileSectionId, number>> = {
    autoridades: needed.filter((r) => r.state !== "OK").length, plataformas: state.platforms.reduce((n, p) => n + p.missing, 0),
  };
  for (const x of fields) if (x.f.status === "PENDING" && !x.f.hasValue) pendingIn[x.section] = (pendingIn[x.section] ?? 0) + 1;
  const changedIn: Partial<Record<ProfileSectionId, number>> = { autoridades: roleBuild.changed.length, plataformas: platformBuild.changed.length };
  for (const d of defaultsBuild.changed) { const id = sectionOfField(d); changedIn[id] = (changedIn[id] ?? 0) + 1; }
  for (const x of fields) if (edits[x.source]?.[x.f.path] !== undefined) changedIn[x.section] = (changedIn[x.section] ?? 0) + 1;
  const active = section ?? initialProfileSection(typeof window === "undefined" ? "" : window.location.search, pendingIn);
  const current = PROFILE_SECTIONS.find((x) => x.id === active)!;
  const fieldsOf = (id: ProfileSectionId) => fields.filter((x) => x.section === id).map(({ source, f }) => (
    <div key={f.path}>
      <PrepFieldControl field={f} value={edits[source]?.[f.path] ?? toValue(f)} error={plan.errors[source]?.[f.path]} disabled={busy} onChange={(v) => onEdit(source, f, v)} />
      {/* A4 — política condicional: quando é exigida (nenhum valor é sugerido nem atribuído). */}
      {f.reason && !f.hasValue && <p className={`mt-1 text-xs ${f.status === "PENDING" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`} data-conditional-reason={f.name}>{f.reason}</p>}
    </div>
  ));
  const defaultsOf = (id: "parametros" | "prazos") => {
    const unset = state.defaults.filter((d) => !d.hasValue && sectionOfField(d) === id);
    const set = defaultsSet.filter((d) => sectionOfField(d) === id);
    if (unset.length + set.length === 0) return null;
    return (
      <div className="space-y-2 rounded-lg border border-border p-3 text-sm" aria-label="Padrões institucionais" data-defaults={id}>
        <h4 className="font-medium">Padrões propostos aos processos: {set.length} de {unset.length + set.length} definidos</h4>
        <p className="text-xs text-muted-foreground">Nos próximos processos aparecem como PROPOSTA e só valem depois de confirmados; podem ser alterados em cada um.</p>
        {set.length > 0 && (
          <ul className="space-y-1">
            {set.map((d) => (
              <li key={d.name} className="flex flex-wrap items-center gap-2">
                <span>{d.description}: <strong>{formatDisplay(d.type, d.value)}</strong></span>
                {d.incompatibleReason && <em className="text-xs text-destructive">não aplicado: {d.incompatibleReason}</em>}
                <button type="button" disabled={busy} className="text-xs text-primary underline" onClick={() => removeDefault(d.name)}>Remover</button>
              </li>
            ))}
          </ul>
        )}
        {unset.length > 0 && (
          <details className="text-sm" aria-label="Definir padrões institucionais">
            <summary className="cursor-pointer text-primary">Definir os que faltam ({unset.length})</summary>
            <div className="mt-2 space-y-2">
              {unset.map((d) => {
                const f = defaultAsPrepField(d);
                return (
                  <PrepFieldControl key={d.name} field={f} value={defaultEdits[d.name] ?? toFormValue(f, undefined)} error={showErrors ? defaultsBuild.errors[d.name] : undefined} disabled={busy}
                    onChange={(v) => setDefaultEdits((p) => ({ ...p, [d.name]: v }))} />
                );
              })}
            </div>
          </details>
        )}
      </div>
    );
  };
  const roleCard = (r: (typeof state.roles)[number]) => {
          const f = formOf(r.role, r.assignment);
          return (
            <fieldset key={r.role} className="space-y-2 rounded-lg border border-border p-3" data-role={r.role}>
              <legend className="px-1 text-sm font-medium">
                {r.label} <span className={`ml-1 text-xs font-normal ${r.state === "OK" ? "text-emerald-700 dark:text-emerald-300" : r.usedBy.length ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>{r.usedBy.length || r.assignment ? STATE_LABEL[r.state] : "opcional"}</span>
              </legend>
              {r.reason && r.usedBy.length > 0 && r.state !== "OK" && <p className="text-xs text-amber-700 dark:text-amber-300">{r.reason}</p>}
              {r.usedBy.length > 0 && <p className="text-xs text-muted-foreground">Usado em: {r.usedBy.map((u) => u.description || u.name).join("; ")}</p>}
              <div className="grid gap-2 sm:grid-cols-2">
                {([["name", "Nome", "text"], ["cargo", "Cargo / função", "text"], ["ato", "Ato / portaria / delegação", "text"], ["dataReferencia", "Data de referência do ato", "date"], ["vigenciaAte", "Vigência até (opcional)", "date"]] as const).map(([k, label, type]) => (
                  <label key={k} className="flex flex-col text-xs"><span className="mb-1 font-medium">{label}</span>
                    <input type={type} aria-label={`${r.label} — ${label}`} value={f[k]} className={INPUT} disabled={busy} onChange={(e) => setRole(r.role, r.assignment, { [k]: e.target.value })} />
                  </label>
                ))}
              </div>
              {roleBuild.errors[r.role] && <p role="alert" className="text-xs text-destructive">{roleBuild.errors[r.role]}</p>}
              {r.assignment && !roleForms[r.role] && <button type="button" className="text-xs text-primary underline" onClick={() => setRole(r.role, r.assignment, emptyRoleForm())}>Substituir ocupante</button>}
            </fieldset>
          );
  };
  // As seções fora de foco ficam montadas e ocultas: trocar de seção nunca perde o que foi digitado.
  const pane = (id: ProfileSectionId, children: React.ReactNode) => (
    <div hidden={active !== id} className="space-y-3" id={`perfil-secao-${id}`} role="tabpanel" aria-labelledby={`perfil-aba-${id}`} data-profile-section={id}>{children}</div>
  );
  return (
    <section id="perfil-licitacoes" aria-label="Configuração única do órgão" className="space-y-5">
      <header className="space-y-1">
        <p className="text-sm text-muted-foreground">
          Informado uma vez e reutilizado em todo Edital. {(() => {
            const sum = profileCompletenessSummary(state);
            return <strong data-profile-completeness={sum.tone} className={sum.tone === "complete" ? "text-emerald-700 dark:text-emerald-300" : sum.tone === "pending" ? "text-amber-700 dark:text-amber-300" : "font-normal text-muted-foreground"}>{sum.text}</strong>;
          })()}
        </p>
      </header>

      {notice && <p role={notice.kind === "ok" ? "status" : "alert"} className={`text-sm ${notice.kind === "ok" ? "text-emerald-700 dark:text-emerald-300" : notice.kind === "stale" ? "text-amber-700 dark:text-amber-300" : "text-destructive"}`}>{notice.text}</p>}

      <div className="grid gap-5 md:grid-cols-[14rem_1fr]">
      <div role="tablist" aria-orientation="vertical" aria-label="Seções do Perfil de Licitações" className="flex flex-wrap gap-1 self-start md:flex-col">
        {PROFILE_SECTIONS.map((x) => (
          <button key={x.id} type="button" role="tab" id={`perfil-aba-${x.id}`} aria-selected={active === x.id} aria-controls={`perfil-secao-${x.id}`} onClick={() => setSection(x.id)}
            className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm ${active === x.id ? "bg-primary/10 font-medium text-primary" : "text-foreground hover:bg-accent"}`}>
            <span>{x.label}</span>
            {(changedIn[x.id] ?? 0) > 0 ? <span className="text-xs text-primary">{changedIn[x.id]} a registrar</span>
              : (pendingIn[x.id] ?? 0) > 0 ? <span className="text-xs text-amber-700 dark:text-amber-300">{pendingIn[x.id]} pendente{pendingIn[x.id] === 1 ? "" : "s"}</span> : null}
          </button>
        ))}
      </div>
      <div className="min-w-0 space-y-4">
      <div><h3 className="text-base font-semibold">{current.label}</h3><p className="text-xs text-muted-foreground">{current.hint}</p></div>
      {pane("institucional", fieldsOf("institucional"))}
      {pane("autoridades", <div className="space-y-3" aria-label="Papéis institucionais">
        <p className="text-xs text-muted-foreground">O Prefeito não é presumido autoridade competente: cada papel é uma designação sua.</p>
        {[...needed, ...others.filter((r) => r.assignment)].map(roleCard)}
        {others.some((r) => !r.assignment) && (
          <details className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer text-sm">Outros papéis, opcionais ({others.filter((r) => !r.assignment).length})</summary>
            <div className="mt-2 space-y-3">{others.filter((r) => !r.assignment).map(roleCard)}</div>
          </details>
        )}
      </div>)}

      {pane("plataformas", state.platforms.map((pl) => {
        const f = platformForms[pl.slug] ?? platformToForm(pl);
        const set = (patch: Partial<PlatformForm>) => setPlatformForms((p) => ({ ...p, [pl.slug]: { ...(p[pl.slug] ?? platformToForm(pl)), ...patch } }));
        return (
          <fieldset key={pl.slug} className="space-y-2 rounded-lg border border-border p-3" data-platform={pl.slug} aria-label={`Perfil da plataforma ${pl.label}`}>
            <legend className="px-1 text-sm font-medium">Perfil da plataforma {pl.label} <span className={`ml-1 text-xs font-normal ${pl.missing ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>{pl.missing ? `${pl.missing} pendente(s)` : "configurado"}</span></legend>
            <p className="text-xs text-muted-foreground">Dados estáveis da plataforma, informados UMA vez. Nenhum Edital pede o endereço nem a versão do regulamento de novo; mudar cria nova revisão (Editais já gerados mantêm a que usaram).</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col text-xs"><span className="mb-1 font-medium">Endereço eletrônico oficial</span>
                <input type="url" aria-label={`${pl.label} — endereço eletrônico`} value={f.enderecoEletronico} className={INPUT} disabled={busy} onChange={(e) => set({ enderecoEletronico: e.target.value })} /></label>
              <label className="flex flex-col text-xs"><span className="mb-1 font-medium">Versão / data do regulamento</span>
                <input type="text" aria-label={`${pl.label} — regulamento`} value={f.regulamentoVersao} className={INPUT} disabled={busy} onChange={(e) => set({ regulamentoVersao: e.target.value })} /></label>
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer font-medium">Regras de cronograma da plataforma (opcional)</summary>
              <p className="my-1 text-muted-foreground">Declare SOMENTE o que a plataforma determina. Sem declaração, as datas são informadas no Edital como datas independentes — nada é presumido.</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="flex flex-col"><span className="mb-1">Limite das propostas</span>
                  <select className={INPUT} value={f.limitePropostas} disabled={busy} onChange={(e) => set({ limitePropostas: e.target.value as PlatformForm["limitePropostas"] })}>
                    <option value="">Informar como data independente</option><option value="ABERTURA_DA_SESSAO">Coincide com a data/horário da sessão</option></select></label>
                <label className="flex flex-col"><span className="mb-1">Início do recebimento</span>
                  <select className={INPUT} value={f.inicioPropostas} disabled={busy} onChange={(e) => set({ inicioPropostas: e.target.value as PlatformForm["inicioPropostas"] })}>
                    <option value="">Informar como data independente</option><option value="PUBLICACAO">Na data prevista de divulgação</option></select></label>
                {f.inicioPropostas === "PUBLICACAO" && (
                  <label className="flex flex-col"><span className="mb-1">Horário de início (HH:MM)</span>
                    <input type="time" className={INPUT} value={f.horarioInicioPropostas} disabled={busy} onChange={(e) => set({ horarioInicioPropostas: e.target.value })} /></label>
                )}
              </div>
            </details>
            {platformBuild.errors[pl.slug] && <p role="alert" className="text-xs text-destructive">{platformBuild.errors[pl.slug]}</p>}
          </fieldset>
        );
      }))}
      {pane("parametros", <>{fieldsOf("parametros")}{defaultsOf("parametros")}<CatmatThresholdConfig /></>)}
      {pane("prazos", <>{fieldsOf("prazos")}{defaultsOf("prazos")}</>)}
      {pane("penalidades", fieldsOf("penalidades"))}
      </div>
      </div>

      {total > 0 && !reviewing && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={!canSave} onClick={() => { setNotice(null); setReviewing(true); }} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">Salvar perfil de Licitações</button>
          <span className="text-xs text-muted-foreground">{total} {total === 1 ? "alteração" : "alterações"} para registrar</span>
        </div>
      )}
      {reviewing && (
        <div className="space-y-3 rounded-lg border border-primary/40 p-3" role="dialog" aria-label="Revisar e registrar o perfil">
          {total > 0 && (
            <>
              <p className="text-sm font-semibold">{total} {total === 1 ? "alteração será registrada" : "alterações serão registradas"} (nova revisão do perfil):</p>
              <ul className="list-disc space-y-0.5 pl-5 text-sm">
                {plan.writes.flatMap((w) => w.lines.map((l) => <li key={`${w.id}-${l}`}>{l}</li>))}
                {roleBuild.changed.map((r) => <li key={r}>Papel {state.roles.find((x) => x.role === r)?.label ?? r}: {roleBuild.roles[r]?.name ?? "removido"}</li>)}
                {platformBuild.changed.map((slug) => <li key={slug}>Perfil da plataforma {slug.toUpperCase()}</li>)}
                {defaultsBuild.changed.map((d) => <li key={`def-${d.name}`}>Padrão institucional {d.description}: {formatDisplay(d.type, d.value)}</li>)}
              </ul>
            </>
          )}
          <DecisionFieldset decision={decision} onDecision={setDecision} showErrors={showErrors} consent="Confirmo, como pessoa responsável, o REGISTRO do Perfil de Licitações (não é preenchimento automático)." />
          <div className="flex gap-2">
            <button type="button" disabled={busy || total === 0} onClick={save} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">{busy ? "Registrando…" : "Confirmar e registrar"}</button>
            <button type="button" disabled={busy} onClick={() => setReviewing(false)} className="rounded-lg border border-input px-4 py-2 text-sm">Voltar</button>
          </div>
        </div>
      )}
    </section>
  );
}

const toValue = (f: PrepField): FormValue => toFormValue(f, f.hasValue ? f.currentValue : undefined);
