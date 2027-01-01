import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import {
  EFFECTIVENESS_LABEL, EXTINCTION_OPTIONS, EXTINCTION_REF_LABEL, activationGaps, shortHash, signaturePayload,
  type Effectiveness, type ExtinctionHypothesis, type ExtinctionRef, type SignatoryRow,
} from "./contractLifecycle";

/**
 * CONTRACTUAL-OPERATIONAL-FINAL-01 — ciclo de vida governado do contrato no Contract Workspace, sem SQL nem chamada técnica:
 *  - minuta interna: controle jurídico SOBRE A VERSÃO EXATA (parecer ou dispensa fundamentada) e "Registrar formalização do contrato";
 *  - contrato externo importado: "Registrar ingresso do contrato externo" (instrumento e controle jurídico DECLARADOS);
 *  - contrato formalizado: divulgação no PNCP (ou urgência) e "Registrar extinção" por hipótese.
 * Cada botão é a única confirmação e diz exatamente o que registra. Registrar ≠ assinar, publicar ou declarar eficácia (o sistema não o faz).
 */
const INPUT = "w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";
const BTN = "w-full rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground";
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
/** Data civil de Brasília de um instante (nunca o recorte UTC do ISO). */
const brDate = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));
const newKey = () => crypto.randomUUID();

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-xs font-medium text-foreground">{label}{children}</label>;
}
function Result({ error, ok }: { error?: { message: string } | null; ok?: string | null }) {
  if (error) return <p role="alert" className="text-2xs text-red-700 dark:text-red-300">{error.message}</p>;
  if (ok) return <p role="status" className="text-2xs text-emerald-700 dark:text-emerald-300">{ok}</p>;
  return null;
}

function SignatureFields({ v, set }: { v: { authorityName: string; authorityRole: string; signedOn: string; reference: string; signatories: SignatoryRow[]; fileSha256: string }; set: (p: Partial<typeof v>) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label="Autoridade que assinou pela Administração"><input className={INPUT} value={v.authorityName} onChange={(e) => set({ authorityName: e.target.value })} /></Field>
      <Field label="Cargo da autoridade"><input className={INPUT} value={v.authorityRole} onChange={(e) => set({ authorityRole: e.target.value })} /></Field>
      <Field label="Data da assinatura"><input type="date" max={today()} className={INPUT} value={v.signedOn} onChange={(e) => set({ signedOn: e.target.value })} /></Field>
      <Field label="Instrumento assinado (nº / sistema de assinatura)"><input className={INPUT} value={v.reference} onChange={(e) => set({ reference: e.target.value })} /></Field>
      {v.signatories.map((s, i) => (
        <React.Fragment key={i}>
          <Field label={i === 0 ? "Signatário — Administração" : "Signatário — contratado"}><input className={INPUT} value={s.name} onChange={(e) => set({ signatories: v.signatories.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /></Field>
          <Field label="Qualidade / cargo"><input className={INPUT} value={s.role} onChange={(e) => set({ signatories: v.signatories.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) })} /></Field>
        </React.Fragment>
      ))}
      <Field label="SHA-256 do arquivo assinado (opcional)"><input className={INPUT} value={v.fileSha256} onChange={(e) => set({ fileSha256: e.target.value })} /></Field>
    </div>
  );
}

/** Valor em reais, demais dados como registrados; vazio aparece como travessão. */
const factText = (field: string, value: string): string =>
  !value ? "—" : field === "valor" ? Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : value;

export default function ContractLifecyclePanel({ contractId, defaultOpen = true }: { contractId: string; defaultOpen?: boolean }) {
  const utils = trpc.useUtils();
  const { hasRole, hasInstitutionalRole } = useOrgRole();
  const canAct = hasInstitutionalRole("manager");
  const canRecordOpinion = hasRole("operator");
  const state = trpc.contractWorkspace.contractLifecycleState.useQuery({ contractId }, { enabled: defaultOpen });
  const refresh = () => { void state.refetch(); void utils.contractWorkspace.loadContract.invalidate({ contractId }); };
  const keys = React.useRef<Record<string, string>>({});
  const k = (name: string) => (keys.current[name] ??= newKey());
  const done = (name: string) => () => { delete keys.current[name]; refresh(); };

  const [sig, setSig] = React.useState({ authorityName: "", authorityRole: "", signedOn: "", reference: "", fileSha256: "", signatories: [{ name: "", role: "" }, { name: "", role: "" }] as SignatoryRow[] });
  const [endDate, setEndDate] = React.useState("");
  // A confirmação vale só para a divergência exibida: se a minuta ou os dados mudarem, precisa ser marcada de novo.
  const divergenceKey = state.data ? JSON.stringify([state.data.term?.version, state.data.termDivergence]) : "";
  const [confirmedDivergence, setConfirmedDivergence] = React.useState<string | null>(null);
  const divergenceOk = confirmedDivergence === divergenceKey;
  const [internalOpinion, setInternalOpinion] = React.useState({ requestId: "", reservations: "" });
  const [legal, setLegal] = React.useState({ outcome: "parecer_externo_referenciado", reference: "", authorName: "", authorRole: "", actDate: "", conclusion: "favoravel", notes: "" });
  const [ext, setExt] = React.useState({ documentReference: "", source: "", kind: "parecer", reference: "", authorName: "", authorRole: "", actDate: "", basis: "" });
  const [pub, setPub] = React.useState({ kind: "pncp", reference: "", publishedOn: "", basis: "", authorityName: "", authorityRole: "" });
  const [extinction, setExtinction] = React.useState<{ hypothesis: ExtinctionHypothesis; effectiveOn: string; reason: string; authorityName: string; authorityRole: string; refs: Partial<Record<ExtinctionRef, string>> }>({ hypothesis: "termino_vigencia", effectiveOn: "", reason: "", authorityName: "", authorityRole: "", refs: {} });

  const recordLegal = trpc.contractWorkspace.recordContractExternalLegalOpinion.useMutation({ onSuccess: done("legal") });
  // OPERATIONAL-STABILIZATION-01 — o servidor vincula a solicitação à versão vigente da minuta (id + versão + hash); a minuta não é alterada.
  const requestOpinion = trpc.contractWorkspace.requestLegalOpinion.useMutation({ onSuccess: refresh });
  const activate = trpc.contractWorkspace.activateContract.useMutation({ onSuccess: done("activate") });
  const publication = trpc.contractWorkspace.registerContractPublication.useMutation({ onSuccess: done("pub") });
  const [pinExtinctionTerm, setPinExtinctionTerm] = React.useState(true);
  const extinguish = trpc.contractWorkspace.extinguishContract.useMutation({ onSuccess: done("ext") });

  if (state.isLoading) return <div className="h-24 animate-pulse rounded-lg bg-muted" />;
  if (state.error) return <p role="alert" className="text-xs text-red-700 dark:text-red-300">{state.error.message}</p>;
  const s = state.data;
  if (!s) return null;
  const gaps = activationGaps({ ...sig });
  const inForce = s.status === "vigente" || s.status === "aditado" || s.status === "apostilado";
  const extOption = EXTINCTION_OPTIONS.find((o) => o.value === extinction.hypothesis)!;

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" data-testid="contract-lifecycle-panel">
      <h3 className="text-sm font-semibold text-foreground">Formalização, eficácia e encerramento</h3>
      <p className="text-xs text-foreground" data-testid="contract-effectiveness">{EFFECTIVENESS_LABEL[s.effectiveness as Effectiveness]}</p>
      {s.effectiveness === "PENDENTE_DIVULGACAO_PNCP" && <p className="text-2xs text-muted-foreground">Prazo legal da divulgação: {s.publicationDeadline}.</p>}
      {s.activation && <p className="text-2xs text-muted-foreground">Registrado: assinatura em {s.activation.signedOn} ({s.activation.reference}) — {s.activation.authority}.</p>}
      {s.extinction && <p className="text-2xs text-muted-foreground" data-testid="contract-extinction">Extinção registrada ({s.extinction.hypothesis}) com efeito em {s.extinction.effectiveOn} — {s.extinction.authority}.</p>}
      {s.status === "minuta" && s.missingFields.length > 0 && <p className="text-2xs text-amber-700 dark:text-amber-300">Complete no contrato antes de formalizar: {s.missingFields.join(", ")}.</p>}

      {s.status === "minuta" && s.mode === "interno" && (
        <div className="space-y-2" data-testid="contract-formalization-internal">
          <p className="text-2xs text-muted-foreground">{s.term ? `Minuta vigente: versão ${s.term.version} (hash ${shortHash(s.term.contentHash)}). A formalização recai sobre ESTA versão.` : "Gere a minuta do contrato (aba Documentos): a formalização recai sobre uma versão exata dela."}</p>
          <div className="space-y-1 rounded-md border border-border p-2">
            <p className="text-2xs font-medium text-foreground">Controle jurídico da minuta (versão exata)</p>
            <p className="text-2xs text-muted-foreground">{s.legalControl.current ? `Registrado: ${s.legalControl.current.reference} — ${s.legalControl.current.correspondence === "corresponde" ? "vinculado à versão vigente" : "refere-se a OUTRA versão (registre sobre a vigente)"}.` : "Nenhum parecer ou dispensa registrado para a minuta."}</p>
            {canRecordOpinion && s.term && (
              <div className="flex items-center gap-2">
                <button type="button" className="rounded-md border border-indigo-300 px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground dark:text-indigo-300 dark:hover:bg-indigo-950"
                  disabled={requestOpinion.isPending} onClick={() => requestOpinion.mutate({ contractId })}>Solicitar parecer jurídico interno sobre a versão {s.term.version}</button>
                <Result error={requestOpinion.error} ok={requestOpinion.data ? `Solicitação enviada ao Parecer Jurídico, vinculada à versão ${s.term.version}.` : null} />
              </div>
            )}
            {canRecordOpinion && s.term && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="Tipo"><select className={INPUT} value={legal.outcome} onChange={(e) => setLegal({ ...legal, outcome: e.target.value })}>
                  <option value="parecer_externo_referenciado">Parecer jurídico (referência)</option>
                  {canAct && <option value="analise_dispensada">Dispensa fundamentada da análise (art. 53, § 5º)</option>}
                </select></Field>
                <Field label="Nº e data do parecer / do ato"><input className={INPUT} value={legal.reference} onChange={(e) => setLegal({ ...legal, reference: e.target.value })} /></Field>
                <Field label="Autor / autoridade"><input className={INPUT} value={legal.authorName} onChange={(e) => setLegal({ ...legal, authorName: e.target.value })} /></Field>
                <Field label="Cargo"><input className={INPUT} value={legal.authorRole} onChange={(e) => setLegal({ ...legal, authorRole: e.target.value })} /></Field>
                <Field label="Data do ato"><input type="date" max={today()} className={INPUT} value={legal.actDate} onChange={(e) => setLegal({ ...legal, actDate: e.target.value })} /></Field>
                {legal.outcome !== "analise_dispensada"
                  ? <Field label="Conclusão"><select className={INPUT} value={legal.conclusion} onChange={(e) => setLegal({ ...legal, conclusion: e.target.value })}><option value="favoravel">Favorável</option><option value="com_ressalvas">Com ressalvas</option><option value="desfavoravel">Desfavorável</option></select></Field>
                  : <Field label="Fundamento e alcance da dispensa"><textarea rows={2} className={INPUT} value={legal.notes} onChange={(e) => setLegal({ ...legal, notes: e.target.value })} /></Field>}
                <button type="button" className={`${BTN} col-span-2`} disabled={recordLegal.isPending} onClick={() => recordLegal.mutate({
                  contractId, outcome: legal.outcome as "parecer_externo_referenciado" | "analise_dispensada", reference: legal.reference, authorName: legal.authorName, authorRole: legal.authorRole || undefined, actDate: legal.actDate,
                  ...(legal.outcome === "analise_dispensada" ? { notes: legal.notes } : { conclusion: legal.conclusion as "favoravel" | "com_ressalvas" | "desfavoravel" }),
                  expectedRevision: s.legalControl.revision, idempotencyKey: k("legal"),
                })}>{legal.outcome === "analise_dispensada" ? "Registrar dispensa sobre esta versão da minuta" : "Registrar parecer sobre esta versão da minuta"}</button>
                <div className="col-span-2"><Result error={recordLegal.error} ok={recordLegal.data ? "Controle jurídico registrado e vinculado à versão vigente." : null} /></div>
              </div>
            )}
          </div>
          {canAct && s.term ? (
            <div className="space-y-2 rounded-md border border-border p-2">
              <SignatureFields v={sig} set={(p) => setSig({ ...sig, ...p })} />
              <Field label="Término da vigência (opcional — agenda vencimento e alertas)"><input type="date" min={sig.signedOn || undefined} className={INPUT} value={endDate} onChange={(e) => setEndDate(e.target.value)} data-testid="contract-activation-end-date" /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Parecer interno sobre esta versão (se houver)"><select className={INPUT} value={internalOpinion.requestId} onChange={(e) => setInternalOpinion({ ...internalOpinion, requestId: e.target.value })} data-testid="contract-internal-opinion">
                  <option value="">— usar o controle jurídico registrado acima —</option>
                  {s.internalOpinions.map((o) => (
                    <option key={o.requestId} value={o.requestId} disabled={!o.eligible}>
                      {`Solicitação de ${brDate(o.requestedAt)} — v${o.termVersion ?? "?"} — ${o.conclusion ?? "aguardando parecer"}${o.eligible ? "" : o.binding === "outra_versao" ? " (outra versão da minuta)" : o.binding === "sem_vinculo" ? " (sem vínculo verificável com a versão)" : o.governed ? " (conclusão não permite formalizar)" : ""}`}
                    </option>
                  ))}
                </select></Field>
                <Field label="Ressalvas atendidas (se o parecer tiver ressalvas)"><input className={INPUT} value={internalOpinion.reservations} onChange={(e) => setInternalOpinion({ ...internalOpinion, reservations: e.target.value })} /></Field>
              </div>
              {gaps.length > 0 && <p className="text-2xs text-amber-700 dark:text-amber-300">Falta: {gaps.join("; ")}.</p>}
              {s.termDivergence.length > 0 && (
                <div className="space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200" data-testid="contract-term-divergence">
                  <p className="font-medium">Os dados do contrato mudaram depois da minuta v{s.term.version}:</p>
                  <ul className="list-disc pl-4">{s.termDivergence.map((d) => <li key={d.field}>{d.field}: na minuta “{factText(d.field, d.inTerm)}”, no registro “{factText(d.field, d.inRecord)}”</li>)}</ul>
                  <p>Gere ou adote nova versão da minuta em Documentos. Se a versão assinada foi mesmo esta, confirme abaixo.</p>
                  <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={divergenceOk} onChange={(e) => setConfirmedDivergence(e.target.checked ? divergenceKey : null)} />A versão assinada é a v{s.term.version}, com os dados da minuta; a diferença fica registrada no ato.</label>
                </div>
              )}
              <button type="button" className={BTN} disabled={activate.isPending || gaps.length > 0 || (s.termDivergence.length > 0 && !divergenceOk)} onClick={() => activate.mutate({
                contractId, mode: "interno", ...(s.termDivergence.length > 0 ? { termDivergenceConfirmed: divergenceOk } : {}), expectedUpdatedAt: s.updatedAt, authorityName: sig.authorityName, authorityRole: sig.authorityRole, signature: signaturePayload({ ...sig }),
                termPin: { documentId: s.term!.documentId, version: s.term!.version, contentHash: s.term!.contentHash },
                ...(internalOpinion.requestId.trim() || internalOpinion.reservations.trim() ? { legalControl: { ...(internalOpinion.requestId.trim() ? { legalOpinionRequestId: internalOpinion.requestId.trim() } : {}), ...(internalOpinion.reservations.trim() ? { reservationsAddressed: internalOpinion.reservations.trim() } : {}) } } : {}),
                ...(endDate ? { endDate } : {}),
                idempotencyKey: k("activate"),
              })}>Registrar formalização do contrato (versão {s.term.version})</button>
              <Result error={activate.error} ok={activate.data ? "Formalização registrada. A eficácia depende da divulgação no PNCP." : null} />
            </div>
          ) : !canAct ? <p className="text-2xs text-muted-foreground">A formalização é registrada por gestor(a) do órgão.</p> : null}
        </div>
      )}

      {s.status === "minuta" && s.mode === "externo" && (canAct ? (
        <div className="space-y-2 rounded-md border border-border p-2" data-testid="contract-formalization-external">
          <p className="text-2xs text-muted-foreground">Contrato assinado fora do sistema: tudo o que ocorreu antes do ingresso fica registrado como DECLARADO (não verificado). Nenhum ato retroativo é produzido.</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Instrumento externo (identificação)"><input className={INPUT} value={ext.documentReference} onChange={(e) => setExt({ ...ext, documentReference: e.target.value })} /></Field>
            <Field label="Origem (onde está o documento)"><input className={INPUT} value={ext.source} onChange={(e) => setExt({ ...ext, source: e.target.value })} /></Field>
            <Field label="Término da vigência (opcional — agenda vencimento e alertas)"><input type="date" className={INPUT} value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
          </div>
          <SignatureFields v={sig} set={(p) => setSig({ ...sig, ...p })} />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Controle jurídico (declarado)"><select className={INPUT} value={ext.kind} onChange={(e) => setExt({ ...ext, kind: e.target.value })}><option value="parecer">Parecer jurídico</option><option value="dispensa">Dispensa fundamentada</option></select></Field>
            <Field label="Nº e data do parecer / ato"><input className={INPUT} value={ext.reference} onChange={(e) => setExt({ ...ext, reference: e.target.value })} /></Field>
            <Field label="Autor / autoridade"><input className={INPUT} value={ext.authorName} onChange={(e) => setExt({ ...ext, authorName: e.target.value })} /></Field>
            <Field label="Cargo"><input className={INPUT} value={ext.authorRole} onChange={(e) => setExt({ ...ext, authorRole: e.target.value })} /></Field>
            <Field label="Data do ato"><input type="date" max={today()} className={INPUT} value={ext.actDate} onChange={(e) => setExt({ ...ext, actDate: e.target.value })} /></Field>
            {ext.kind === "dispensa" && <Field label="Fundamento e ato da dispensa"><textarea rows={2} className={INPUT} value={ext.basis} onChange={(e) => setExt({ ...ext, basis: e.target.value })} /></Field>}
          </div>
          <button type="button" className={BTN} disabled={activate.isPending || gaps.length > 0} onClick={() => activate.mutate({
            contractId, mode: "externo", expectedUpdatedAt: s.updatedAt, authorityName: sig.authorityName, authorityRole: sig.authorityRole, signature: signaturePayload({ ...sig }),
            externalInstrument: { documentReference: ext.documentReference, source: ext.source },
            declaredLegalControl: { kind: ext.kind as "parecer" | "dispensa", reference: ext.reference, authorName: ext.authorName, authorRole: ext.authorRole, actDate: ext.actDate, ...(ext.kind === "dispensa" ? { basis: ext.basis } : {}) },
            ...(endDate ? { endDate } : {}),
            idempotencyKey: k("activate"),
          })}>Registrar ingresso do contrato externo</button>
          <Result error={activate.error} ok={activate.data ? "Ingresso registrado (informações declaradas, não verificadas)." : null} />
        </div>
      ) : <p className="text-2xs text-muted-foreground">O ingresso é registrado por gestor(a) do órgão.</p>)}

      {inForce && canAct && (
        <div className="space-y-2 rounded-md border border-border p-2" data-testid="contract-publication">
          <p className="text-2xs font-medium text-foreground">Divulgação (art. 94) — o sistema não publica: registre a divulgação feita no PNCP</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Registro"><select className={INPUT} value={pub.kind} onChange={(e) => setPub({ ...pub, kind: e.target.value })}><option value="pncp">Divulgação no PNCP</option><option value="urgencia">Urgência (art. 94, § 1º)</option></select></Field>
            {pub.kind === "pncp" ? <>
              <Field label="Nº de controle ou endereço no PNCP"><input className={INPUT} value={pub.reference} onChange={(e) => setPub({ ...pub, reference: e.target.value })} /></Field>
              <Field label="Data da divulgação"><input type="date" max={today()} className={INPUT} value={pub.publishedOn} onChange={(e) => setPub({ ...pub, publishedOn: e.target.value })} /></Field>
            </> : <Field label="Fundamento da urgência (processo)"><textarea rows={2} className={INPUT} value={pub.basis} onChange={(e) => setPub({ ...pub, basis: e.target.value })} /></Field>}
            <Field label="Responsável pelo ato"><input className={INPUT} value={pub.authorityName} onChange={(e) => setPub({ ...pub, authorityName: e.target.value })} /></Field>
            <Field label="Cargo"><input className={INPUT} value={pub.authorityRole} onChange={(e) => setPub({ ...pub, authorityRole: e.target.value })} /></Field>
          </div>
          <button type="button" className={BTN} disabled={publication.isPending} onClick={() => publication.mutate({
            contractId, authorityName: pub.authorityName, authorityRole: pub.authorityRole, expectedRevision: s.publication?.revision ?? 0, idempotencyKey: k("pub"),
            publication: pub.kind === "pncp" ? { kind: "pncp", reference: pub.reference, publishedOn: pub.publishedOn } : { kind: "urgencia", basis: pub.basis },
          })}>{pub.kind === "pncp" ? "Registrar divulgação no PNCP" : "Registrar urgência (art. 94, § 1º)"}</button>
          <Result error={publication.error} ok={publication.data ? "Registro de divulgação gravado." : null} />
        </div>
      )}

      {inForce && canAct && (
        <div className="space-y-2 rounded-md border border-border p-2" data-testid="contract-extinction-form">
          <p className="text-2xs font-medium text-foreground">Extinção (arts. 137 a 139) — o sistema registra o ato da autoridade; não decide, não indeniza, não paga</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Hipótese"><select className={INPUT} value={extinction.hypothesis} onChange={(e) => setExtinction({ ...extinction, hypothesis: e.target.value as ExtinctionHypothesis, refs: {} })}>
              {EXTINCTION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select></Field>
            <Field label="Data de efeito"><input type="date" max={today()} className={INPUT} value={extinction.effectiveOn} onChange={(e) => setExtinction({ ...extinction, effectiveOn: e.target.value })} /></Field>
            {extOption.requires.map((r) => (
              <Field key={r} label={EXTINCTION_REF_LABEL[r]}><input className={INPUT} value={extinction.refs[r] ?? ""} onChange={(e) => setExtinction({ ...extinction, refs: { ...extinction.refs, [r]: e.target.value } })} /></Field>
            ))}
            <Field label="Autoridade que praticou o ato"><input className={INPUT} value={extinction.authorityName} onChange={(e) => setExtinction({ ...extinction, authorityName: e.target.value })} /></Field>
            <Field label="Cargo"><input className={INPUT} value={extinction.authorityRole} onChange={(e) => setExtinction({ ...extinction, authorityRole: e.target.value })} /></Field>
          </div>
          <Field label="Motivação"><textarea rows={2} className={INPUT} value={extinction.reason} onChange={(e) => setExtinction({ ...extinction, reason: e.target.value })} /></Field>
          {/* INTEGRATION-FINAL-02 — o ato pode registrar a versão EXATA do termo de extinção conferido (opcional; sem termo o ato segue). */}
          {s.extinctionTerm && (
            <label className="flex items-start gap-2 text-xs text-muted-foreground" data-testid="extinction-term-pin">
              <input type="checkbox" checked={pinExtinctionTerm} onChange={(e) => setPinExtinctionTerm(e.target.checked)} />
              <span>Registrar o ato sobre o termo de extinção vigente (versão {s.extinctionTerm.version}, hash {s.extinctionTerm.contentHash.slice(0, 12)}).</span>
            </label>
          )}
          <button type="button" className={BTN} disabled={extinguish.isPending} onClick={() => extinguish.mutate({
            contractId, idempotencyKey: k("ext"),
            ...(s.extinctionTerm && pinExtinctionTerm ? { termPin: s.extinctionTerm } : {}),
            extinction: { hypothesis: extinction.hypothesis, effectiveOn: extinction.effectiveOn, reason: extinction.reason, authorityName: extinction.authorityName, authorityRole: extinction.authorityRole, references: Object.fromEntries(extOption.requires.map((r) => [r, extinction.refs[r] ?? ""])) },
          })}>Registrar extinção — {extOption.label}</button>
          <Result error={extinguish.error} ok={extinguish.data ? "Extinção registrada; histórico preservado." : null} />
        </div>
      )}
      {!canAct && inForce && <p className="text-2xs text-muted-foreground">Divulgação e extinção são registradas por gestor(a) do órgão.</p>}
    </section>
  );
}
