/**
 * COMMERCIAL-OPS-UI-01 — Recuperação EXCEPCIONAL de acesso de órgão sem administrador ativo (D2).
 * Interface mínima sobre `controlCenter.accessRecovery.*` (Owner + segundo Owner, ledger institucional, convite com uso único).
 * NÃO cria autorização própria: tudo é revalidado pelo servidor. Esconder uma ação aqui nunca é controle de acesso.
 * A atestação de independência é DECLARAÇÃO PESSOAL do segundo Owner: a caixa nunca vem marcada e nenhum código a marca.
 * O token do convite nunca trafega por esta tela (vai só por e-mail ao administrador indicado).
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { skipToken } from "@tanstack/react-query";
import { LifeBuoy, ShieldAlert } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ControlCenterPage, ErrorBlock, LoadingBlock, formatInstant, newIdempotencyKey } from "@/components/control-center/ControlCenterPage";
import { useControlCenterAuthority } from "@/components/control-center/useControlCenterAuthority";
import {
  ACCESS_RECOVERY_JUSTIFICATION_MIN, ACCESS_RECOVERY_REFERENCE_MIN, RECOVERY_STATE_LABELS,
  countActiveOwners, eligibilityMessage, offeredActions, recoveryAvailability, validateRecoveryForm,
  type RecoveryState,
} from "@/components/control-center/accessRecoveryModel";

/** O servidor devolve "mensagem (ACCESS_RECOVERY_X)": o código é só rastreio e fica fora do aviso ao operador. */
function cleanError(message: string): string {
  return message.replace(/\s*\(ACCESS_RECOVERY_[A-Z_]+\)\s*$/, "");
}

export default function ControlCenterAccessRecovery() {
  const { me, isOwner, governed } = useControlCenterAuthority();
  const utils = trpc.useUtils();
  const staff = trpc.controlCenter.staff.list.useQuery(undefined, { retry: false });
  const ownerCount = staff.data ? countActiveOwners(staff.data.members) : undefined;
  const availability = recoveryAvailability({ isOwner, governed, ownerCount });
  const currentUserId = me.data?.userId;

  const [orgId, setOrgId] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [target, setTarget] = useState<{ organizationId: number; email: string } | null>(null);
  const [reference, setReference] = useState("");
  const [justification, setJustification] = useState("");
  const [attest, setAttest] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invited, setInvited] = useState<{ expiresAt: string | Date } | null>(null);
  const keys = useRef(new Map<string, { sig: string; key: string }>());

  /** Uma chave por intenção: reenvio idêntico ⇒ mesma chave (replay); conteúdo alterado ⇒ chave nova. */
  const keyFor = (action: string, sig: string): string => {
    const cur = keys.current.get(action);
    if (cur && cur.sig === sig) return cur.key;
    const next = { sig, key: newIdempotencyKey(`ar-${action}`) };
    keys.current.set(action, next);
    return next.key;
  };

  const status = trpc.controlCenter.accessRecovery.status.useQuery(
    target ?? skipToken,
    { enabled: availability.available, retry: false },
  );
  const refresh = () => { void utils.controlCenter.accessRecovery.status.invalidate(); };
  const clearActFields = () => { setReference(""); setJustification(""); setAttest(false); };
  const onError = (e: { message: string }) => { toast.error(cleanError(e.message)); setAttest(false); refresh(); };

  const request = trpc.controlCenter.accessRecovery.request.useMutation({
    onSuccess: () => { toast.success("Solicitação registrada. Falta a confirmação de um segundo Owner."); keys.current.delete("request"); clearActFields(); setInvited(null); refresh(); }, onError,
  });
  const confirm = trpc.controlCenter.accessRecovery.confirm.useMutation({
    onSuccess: () => { toast.success("Recuperação confirmada. Falta emitir o convite ao administrador."); keys.current.delete("confirm"); clearActFields(); refresh(); }, onError,
  });
  const revoke = trpc.controlCenter.accessRecovery.revoke.useMutation({
    onSuccess: () => { toast.success("Autorização revogada."); keys.current.delete("revoke"); clearActFields(); setInvited(null); refresh(); }, onError,
  });
  const issue = trpc.controlCenter.accessRecovery.issueInvitation.useMutation({
    onSuccess: (r) => { toast.success("Convite emitido ao e-mail do administrador."); setInvited({ expiresAt: r.expiresAt }); setInviteOpen(false); refresh(); },
    onError: (e) => { setInviteOpen(false); onError(e); },
  });
  const busy = request.isPending || confirm.isPending || revoke.isPending || issue.isPending;

  const s = status.data;
  const offered = offeredActions(s ? { ...s, state: s.state as RecoveryState } : undefined, currentUserId);
  const stateInfo = s ? RECOVERY_STATE_LABELS[s.state as RecoveryState] : null;
  const eligibility = s ? eligibilityMessage(s.eligibility) : null;
  // Fato novo (órgão ganhou admin, alvo inelegível): só a REVOGAÇÃO continua possível (o servidor não a condiciona aos fatos).
  const actions = eligibility
    ? { request: false, confirm: false, confirmBlockedSameActor: false, revoke: offered.revoke, issueInvitation: false }
    : offered;
  const showActForm = actions.request || actions.confirm || actions.revoke;
  const targetEmail = target?.email ?? "";

  // A declaração e os textos valem para UMA solicitação: qualquer mudança de estado/revisão/solicitante (inclusive via refetch)
  // ou o fim da oferta de confirmação descarta a atestação e os campos, que nunca "sobrevivem" a outro ato.
  useEffect(() => { setAttest(false); setReference(""); setJustification(""); }, [s?.state, s?.revision, s?.requestedBy, target]);
  useEffect(() => { if (!actions.confirm) setAttest(false); }, [actions.confirm]);

  const lookup = () => {
    const err = validateRecoveryForm({ organizationId: orgId, email }, false);
    setFormError(err);
    if (err) return;
    setInvited(null);
    clearActFields();
    const next = { organizationId: Number(orgId.trim()), email: email.trim() };
    if (target && target.organizationId === next.organizationId && target.email === next.email) void status.refetch();
    setTarget(next);
  };
  const actError = () => {
    const err = validateRecoveryForm({ organizationId: String(target?.organizationId ?? ""), email: target?.email ?? "", reference, justification }, true);
    setFormError(err);
    return err;
  };
  const base = () => ({ organizationId: target!.organizationId, email: target!.email });
  const sig = (extra = "") => `${target?.organizationId}|${targetEmail}|${reference.trim()}|${justification.trim()}|${extra}`;

  return (
    <ControlCenterPage
      title="Recuperação excepcional de acesso"
      description="Para órgão sem nenhum administrador ativo. Exige dois Owners da plataforma, pessoas independentes: um solicita, outro confere e confirma. Cada etapa fica registrada no ledger."
      icon={LifeBuoy}
    >
      {(me.isLoading || staff.isLoading) && <LoadingBlock label="Verificando autoridade e Owners ativos…" />}
      {staff.error && <ErrorBlock message={staff.error.message} />}

      {!me.isLoading && !staff.isLoading && !availability.available && (
        <Alert variant="destructive" className="mb-6" data-testid="access-recovery-unavailable">
          <ShieldAlert className="h-4 w-4" />
          <AlertTitle>{availability.title}</AlertTitle>
          <AlertDescription>
            {availability.message}
            {availability.reason === "second-owner-required" && (
              <span className="mt-2 block">
                Enquanto isso, o acesso do órgão não é alterado por esta tela. A concessão de Owner é feita pelo Owner atual em Equipe da plataforma e exige outra pessoa real.
              </span>
            )}
          </AlertDescription>
        </Alert>
      )}

      {availability.available && (
        <>
          <Card className="mb-6">
            <CardHeader>
              <CardTitle className="text-base">Órgão e administrador indicado</CardTitle>
              <CardDescription>
                {ownerCount} Owners ativos. O administrador indicado não pode ser Owner, conta da equipe da plataforma nem membro ativo do órgão. O convite é enviado só por e-mail.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="ar-org">ID do órgão</Label>
                  <Input id="ar-org" inputMode="numeric" value={orgId} onChange={(e) => setOrgId(e.target.value)} placeholder="ex.: 12" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ar-email">E-mail do administrador indicado</Label>
                  <Input id="ar-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nome@orgao.gov.br" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ar-name">Nome (opcional, só na solicitação)</Label>
                  <Input id="ar-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
                </div>
              </div>
              <div className="mt-4">
                <Button onClick={lookup} disabled={busy}>Consultar situação</Button>
              </div>
              {formError && <p role="alert" className="mt-3 text-sm text-destructive">{formError}</p>}
            </CardContent>
          </Card>

          {target && status.isLoading && <LoadingBlock />}
          {target && status.error && <ErrorBlock title="Não foi possível consultar" message={cleanError(status.error.message)} />}

          {s && stateInfo && (
            <Card className="mb-6" data-testid="access-recovery-status">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                  Situação: <StatusBadge label={stateInfo.label} tone={stateInfo.tone} />
                </CardTitle>
                <CardDescription>{stateInfo.hint}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p>Órgão {target?.organizationId} · {targetEmail} · Owners ativos: {s.activeOwners}</p>
                {s.requestedBy !== null && <p>Solicitada pelo Owner #{s.requestedBy}{s.requestedBy === currentUserId ? " (você)" : ""}.</p>}
                {s.confirmedBy !== null && <p>Confirmada pelo Owner #{s.confirmedBy}{s.confirmedBy === currentUserId ? " (você)" : ""}. Válida até {formatInstant(s.validUntil)}.</p>}
                {s.activeOwners < 2 && (
                  <Alert variant="destructive"><ShieldAlert className="h-4 w-4" /><AlertTitle>Indisponível: há menos de dois Owners ativos</AlertTitle>
                    <AlertDescription>{eligibilityMessage("ACCESS_RECOVERY_SECOND_OWNER_REQUIRED")}</AlertDescription></Alert>
                )}
                {eligibility && s.state !== "executed" && (
                  <Alert variant="destructive" data-testid="access-recovery-ineligible"><ShieldAlert className="h-4 w-4" /><AlertTitle>Não elegível agora</AlertTitle>
                    <AlertDescription>{eligibility}</AlertDescription></Alert>
                )}
                {invited && <p className="text-emerald-700 dark:text-emerald-300">Convite emitido; vale até {formatInstant(invited.expiresAt)}. O link não é exibido aqui: segue só por e-mail ao administrador.</p>}
              </CardContent>
            </Card>
          )}

          {s && actions.issueInvitation && !eligibility && (
            <Card className="mb-6">
              <CardHeader>
                <CardTitle className="text-base">Emitir convite</CardTitle>
                <CardDescription>
                  Cria o convite de administrador para {targetEmail}. Uso único; o link segue só por e-mail e não aparece nesta tela. Aceitar o convite consome a autorização.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => setInviteOpen(true)}>Emitir convite</Button>
                <p className="w-full text-xs text-muted-foreground">Para revogar a autorização antes do uso, preencha referência e justificativa no quadro abaixo.</p>
              </CardContent>
            </Card>
          )}

          {s && showActForm && !eligibility && (
            <Card className="mb-6">
              <CardHeader>
                <CardTitle className="text-base">{actions.confirm ? "Conferir e confirmar" : actions.request ? "Registrar a solicitação" : "Revogar autorização"}</CardTitle>
                <CardDescription>
                  Referência verificável do pedido ou da autoridade do órgão (ofício, processo, protocolo) e justificativa. Seu usuário, data e hora são registrados automaticamente.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="ar-ref">Referência verificável (mín. {ACCESS_RECOVERY_REFERENCE_MIN} caracteres)</Label>
                  <Input id="ar-ref" value={reference} maxLength={400} onChange={(e) => setReference(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ar-just">Justificativa (mín. {ACCESS_RECOVERY_JUSTIFICATION_MIN} caracteres)</Label>
                  <Textarea id="ar-just" rows={3} value={justification} maxLength={1000} onChange={(e) => setJustification(e.target.value)} />
                </div>
                {actions.confirmBlockedSameActor && (
                  <p className="text-sm text-muted-foreground" data-testid="access-recovery-same-actor">{eligibilityMessage("ACCESS_RECOVERY_SAME_ACTOR")}</p>
                )}
                {actions.confirm && (
                  <div className="flex items-start gap-2 rounded-md border p-3">
                    <Checkbox id="ar-attest" checked={attest} onCheckedChange={(v) => setAttest(v === true)} className="mt-0.5" />
                    <Label htmlFor="ar-attest" className="text-sm font-normal leading-snug">
                      Declaro, em meu próprio nome, que sou pessoa diferente do Owner que solicitou e que conferi a referência informada.
                    </Label>
                  </div>
                )}
                {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
                <div className="flex flex-wrap gap-2">
                  {actions.request && (
                    <Button disabled={busy} onClick={() => {
                      if (actError()) return;
                      request.mutate({ ...base(), name: name.trim() || undefined, reference: reference.trim(), justification: justification.trim(), idempotencyKey: keyFor("request", sig(name.trim())) });
                    }}>Registrar solicitação</Button>
                  )}
                  {actions.confirm && (
                    <Button disabled={busy || !attest} onClick={() => {
                      if (actError() || !attest) return;
                      confirm.mutate({ ...base(), reference: reference.trim(), justification: justification.trim(), idempotencyKey: keyFor("confirm", sig()), attestIndependentPerson: true });
                    }}>Confirmar recuperação</Button>
                  )}
                  {actions.revoke && (
                    <Button variant="outline" disabled={busy} onClick={() => {
                      if (actError()) return;
                      revoke.mutate({ ...base(), reference: reference.trim(), justification: justification.trim(), idempotencyKey: keyFor("revoke", sig()) });
                    }}>Revogar autorização</Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      <AlertDialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Emitir convite de administrador?</AlertDialogTitle>
            <AlertDialogDescription>
              Será enviado um convite por e-mail para {targetEmail}, no órgão {target?.organizationId}. O convite é de uso único e vence automaticamente.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={issue.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={issue.isPending} onClick={(e) => { e.preventDefault(); if (target) issue.mutate(base()); }}>Emitir convite</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ControlCenterPage>
  );
}
