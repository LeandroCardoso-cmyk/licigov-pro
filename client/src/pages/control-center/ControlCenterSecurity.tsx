/**
 * ADMIN-4 — Segurança do LiciGov Control Center (equipe da PLATAFORMA; nada de tenant):
 *  - própria conta: cadastrar/desativar a verificação em duas etapas (TOTP, RFC 6238) e encerrar as outras sessões;
 *  - equipe: adesão ao MFA e, para o Owner (no modo de transição, qualquer admin — como a gestão de equipe), redefinir
 *    o MFA de um membro que perdeu o dispositivo e encerrar as sessões de um membro, sempre com motivo auditado.
 * O segredo TOTP aparece UMA vez (cadastro) e os códigos de recuperação UMA vez (confirmação); o servidor guarda o
 * segredo cifrado e só o hash dos códigos. Esta tela não liga a política obrigatória — isso é configuração do ambiente.
 * ADMIN-6: senha atual nas operações sensíveis; com a política obrigatória, o cadastro pede a autorização de uso único
 * emitida pelo Owner; novos códigos de recuperação; situação da proteção (chave) para o Owner.
 * ADMIN-UX-01: QR Code do cadastro desenhado LOCALMENTE (SVG no navegador, a partir da URI otpauth devolvida pelo
 * servidor) — nenhum serviço externo recebe o segredo, nada é persistido no navegador; a chave digitada continua como
 * alternativa. Indicador da política de MFA da equipe (obrigatório / opcional / não confirmado), só leitura.
 */
import { useState } from "react";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { KeyRound, LockKeyhole, LogOut, ShieldAlert, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { ControlCenterPage, ErrorBlock, LoadingBlock, formatInstant } from "@/components/control-center/ControlCenterPage";
import { useControlCenterAuthority } from "@/components/control-center/useControlCenterAuthority";
import {
  MFA_POLICY_COPY, MFA_POLICY_SCOPE_NOTE, isRenderableOtpauthUri, mfaPolicyState,
} from "@/components/control-center/adminUx";

const MFA_STATUS: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  active: { label: "MFA ativo", tone: "success" },
  pending: { label: "Cadastro não concluído", tone: "warning" },
  none: { label: "Sem MFA", tone: "neutral" },
};

/** Segredo base32 em grupos de 4 para digitação manual no aplicativo autenticador. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

type StaffAction = { kind: "resetMfa" | "revokeSessions" | "issueGrant"; userId: number; name: string };

export default function ControlCenterSecurity() {
  const { user } = useAuth();
  const { canManageStaff } = useControlCenterAuthority();
  const utils = trpc.useUtils();
  const status = trpc.controlCenter.security.self.status.useQuery(undefined, { retry: false });
  // Só consulta a equipe depois de saber a política: com MFA obrigatório e sessão só de senha a lista seria recusada.
  const staffAllowed = !!status.data && (!status.data.mfaRequired || status.data.sessionAmr === "mfa");
  const staff = trpc.controlCenter.security.staff.list.useQuery(undefined, { retry: false, enabled: staffAllowed });

  const [enrollment, setEnrollment] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [confirmCode, setConfirmCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableOpen, setDisableOpen] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [staffAction, setStaffAction] = useState<StaffAction | null>(null);
  const [reason, setReason] = useState("");
  // ADMIN-6 — senha atual (reautenticação) e autorização de cadastro; nunca persistidas no navegador.
  const [startPassword, setStartPassword] = useState("");
  const [grantCode, setGrantCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenCode, setRegenCode] = useState("");
  const [regenPassword, setRegenPassword] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [issuedGrant, setIssuedGrant] = useState<{ name: string; code: string; expiresAt: string } | null>(null);
  const protection = trpc.controlCenter.security.protection.useQuery(undefined, { retry: false, enabled: staffAllowed && canManageStaff });

  const refresh = () => {
    void utils.controlCenter.security.self.status.invalidate();
    void utils.controlCenter.security.staff.list.invalidate();
    void utils.controlCenter.me.invalidate();
  };

  const start = trpc.controlCenter.security.self.mfa.start.useMutation({
    onSuccess: (r) => { setEnrollment(r); setConfirmCode(""); setStartPassword(""); setGrantCode(""); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const confirm = trpc.controlCenter.security.self.mfa.confirm.useMutation({
    onSuccess: (r) => {
      setEnrollment(null);
      setConfirmCode("");
      setRecoveryCodes(r.recoveryCodes);
      toast.success("Verificação em duas etapas ativada. As suas outras sessões foram encerradas.");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const disable = trpc.controlCenter.security.self.mfa.disable.useMutation({
    onSuccess: () => {
      setDisableOpen(false);
      setDisableCode("");
      setDisablePassword("");
      toast.success("Verificação em duas etapas desativada. As suas outras sessões foram encerradas.");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const regenerate = trpc.controlCenter.security.self.mfa.regenerateRecoveryCodes.useMutation({
    onSuccess: (r) => {
      setRegenOpen(false);
      setRegenCode("");
      setRegenPassword("");
      setRecoveryCodes(r.recoveryCodes);
      toast.success("Novos códigos de recuperação gerados. Os anteriores deixaram de valer.");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const revokeOthers = trpc.controlCenter.security.self.sessions.revokeOthers.useMutation({
    onSuccess: () => toast.success("As outras sessões desta conta foram encerradas. Esta continua ativa."),
    onError: (e) => toast.error(e.message),
  });
  const resetMfa = trpc.controlCenter.security.staff.resetMfa.useMutation({
    onSuccess: () => { toast.success("MFA redefinido. O membro cadastra de novo no próximo acesso."); setStaffAction(null); setReason(""); setStaffPassword(""); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const issueGrant = trpc.controlCenter.security.staff.issueEnrollmentGrant.useMutation({
    onSuccess: (r) => {
      setIssuedGrant({ name: staffAction?.name ?? "", code: r.code, expiresAt: r.expiresAt });
      setStaffAction(null); setReason(""); setStaffPassword(""); refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const revokeSessions = trpc.controlCenter.security.staff.revokeSessions.useMutation({
    onSuccess: () => { toast.success("Sessões do membro encerradas."); setStaffAction(null); setReason(""); refresh(); },
    onError: (e) => toast.error(e.message),
  });

  const mfa = status.data?.mfa;
  const mfaBadge = MFA_STATUS[mfa?.status ?? "none"];
  const reasonValid = reason.trim().length >= 5 && reason.trim().length <= 500;
  const grantNeeded = !!status.data?.enrollmentGrantRequired;
  const staffNeedsPassword = staffAction?.kind === "resetMfa" || staffAction?.kind === "issueGrant";
  const policyState = mfaPolicyState(status.data);
  const policy = MFA_POLICY_COPY[policyState];
  const qrAvailable = isRenderableOtpauthUri(enrollment?.otpauthUri);

  return (
    <ControlCenterPage
      title="Segurança"
      description="Verificação em duas etapas (MFA) e sessões da equipe da plataforma. Não afeta os usuários dos órgãos."
      icon={LockKeyhole}
    >
      {status.isLoading && <LoadingBlock />}
      {!status.isLoading && (
        <div
          className="mb-6 flex items-start gap-3 rounded-lg border border-border bg-card p-4 text-sm"
          data-testid="security-mfa-policy"
          data-policy-state={policyState}
        >
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1">
            <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
              Política da plataforma
              <StatusBadge
                label={policyState === "required" ? "Obrigatório" : policyState === "optional" ? "Opcional" : "Não confirmado"}
                tone={policy.tone}
              />
            </p>
            <p className="text-foreground">{policy.title}</p>
            <p className="text-muted-foreground">{policy.description}</p>
            <p className="text-xs text-muted-foreground">{MFA_POLICY_SCOPE_NOTE}</p>
          </div>
        </div>
      )}
      {status.error && <ErrorBlock message={status.error.message} />}
      {status.data && (
        <div className="space-y-6">
          {status.data.mfaRequired && status.data.sessionAmr !== "mfa" && (
            <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm" data-testid="security-mfa-required">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-medium text-foreground">MFA obrigatório para o Control Center</p>
                <p className="text-muted-foreground">
                  {mfa?.status === "active"
                    ? "Sua conta já tem MFA, mas esta sessão foi aberta sem ele. Saia e entre novamente informando o código."
                    : "Cadastre o aplicativo autenticador abaixo para liberar as demais áreas."}
                </p>
              </div>
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4" /> Verificação em duas etapas da sua conta
                {mfaBadge && <StatusBadge label={mfaBadge.label} tone={mfaBadge.tone} />}
              </CardTitle>
              <CardDescription>
                Código de 6 dígitos de um aplicativo autenticador (Google Authenticator, Microsoft Authenticator, 1Password e similares).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {mfa?.status === "active" ? (
                <>
                  <p className="text-muted-foreground">
                    Ativo desde {formatInstant(mfa.enabledAt)}. Códigos de recuperação restantes: <strong className="text-foreground">{mfa.recoveryCodesRemaining}</strong>.
                  </p>
                  {mfa.recoveryCodesRemaining <= 3 && (
                    <p className="text-amber-700 dark:text-amber-300">
                      Restam poucos códigos de recuperação. Gere um novo conjunto abaixo.
                    </p>
                  )}
                  {mfa.recoveryCodesNeedRegeneration && (
                    <p className="text-amber-700 dark:text-amber-300" data-testid="mfa-recovery-codes-previous-key">
                      Seus códigos de recuperação foram protegidos com a chave anterior do servidor e deixarão de valer quando ela
                      for retirada. Gere um novo conjunto abaixo.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => { setRegenCode(""); setRegenPassword(""); setRegenOpen(true); }}>
                      Gerar novos códigos de recuperação
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => { setDisableCode(""); setDisablePassword(""); setDisableOpen(true); }}>
                      Desativar MFA
                    </Button>
                  </div>
                </>
              ) : enrollment ? (
                <form
                  className="space-y-4"
                  onSubmit={(e) => { e.preventDefault(); confirm.mutate({ code: confirmCode }); }}
                  data-testid="security-mfa-enrollment"
                >
                  <div className="space-y-2">
                    <p className="font-medium text-foreground">1. Adicione a conta no aplicativo autenticador</p>
                    {qrAvailable && (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center" data-testid="security-mfa-qrcode">
                        {/* Desenhado localmente (SVG); fundo branco fixo para leitura também no tema escuro. */}
                        <div className="w-fit rounded-md border border-border bg-white p-2">
                          <QRCodeSVG
                            value={enrollment.otpauthUri}
                            size={176}
                            level="M"
                            marginSize={2}
                            bgColor="#FFFFFF"
                            fgColor="#000000"
                            role="img"
                            aria-label="QR Code para adicionar esta conta ao aplicativo autenticador"
                          />
                        </div>
                        <p className="text-muted-foreground">
                          No aplicativo autenticador (compatível com códigos baseados em tempo, TOTP), escolha adicionar uma
                          conta e aponte a câmera para o código ao lado. O código é gerado neste navegador e não é enviado a
                          nenhum serviço externo.
                        </p>
                      </div>
                    )}
                    <details className="text-muted-foreground" open={!qrAvailable}>
                      <summary className="cursor-pointer">Não consegue escanear? Insira a chave manualmente</summary>
                      <div className="mt-2 space-y-1">
                        <p>Escolha “inserir chave manualmente” e digite a chave abaixo (tipo: baseada em tempo).</p>
                        <code className="block select-all break-all rounded-md border border-border bg-muted px-3 py-2 font-mono text-base tracking-wider text-foreground">
                          {groupSecret(enrollment.secret)}
                        </code>
                        <details className="text-xs">
                          <summary className="cursor-pointer">Endereço de configuração (otpauth)</summary>
                          <code className="mt-1 block select-all break-all">{enrollment.otpauthUri}</code>
                        </details>
                      </div>
                    </details>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="mfa-confirm-code">2. Digite o código exibido pelo aplicativo</Label>
                    <Input
                      id="mfa-confirm-code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="000000"
                      value={confirmCode}
                      onChange={(e) => setConfirmCode(e.target.value)}
                      className="max-w-[12rem]"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" size="sm" disabled={confirm.isPending || confirmCode.trim().length < 6}>
                      {confirm.isPending ? "Verificando…" : "Ativar MFA"}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setEnrollment(null)}>Cancelar</Button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="text-muted-foreground">
                    {mfa?.status === "pending"
                      ? "Há um cadastro iniciado e não confirmado. Recomece para gerar uma nova chave."
                      : "Proteja o acesso ao back-office com um segundo fator. Ao ativar, as suas outras sessões são encerradas."}
                  </p>
                  <form
                    className="space-y-3"
                    onSubmit={(e) => { e.preventDefault(); start.mutate({ currentPassword: startPassword, grantCode: grantNeeded ? grantCode : undefined }); }}
                    data-testid="security-mfa-start"
                  >
                    <div className="space-y-1">
                      <Label htmlFor="mfa-start-password">Senha atual</Label>
                      <Input id="mfa-start-password" type="password" autoComplete="current-password" value={startPassword}
                        onChange={(e) => setStartPassword(e.target.value)} className="max-w-xs" />
                    </div>
                    {grantNeeded && (
                      <div className="space-y-1">
                        <Label htmlFor="mfa-start-grant">Código de autorização do cadastro</Label>
                        <Input id="mfa-start-grant" autoComplete="off" placeholder="XXXX-XXXX-XXXX-XXXX" value={grantCode}
                          onChange={(e) => setGrantCode(e.target.value)} className="max-w-xs font-mono" />
                        <p className="text-xs text-muted-foreground">
                          Com o MFA obrigatório, o cadastro exige um código de uso único emitido pelo Owner (válido por 24 horas).
                        </p>
                      </div>
                    )}
                    <Button type="submit" size="sm" disabled={start.isPending || !startPassword || (grantNeeded && grantCode.trim().length < 12)}>
                      <KeyRound className="mr-2 h-4 w-4" /> {mfa?.status === "pending" ? "Recomeçar cadastro" : "Cadastrar MFA"}
                    </Button>
                  </form>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><LogOut className="h-4 w-4" /> Sessões desta conta</CardTitle>
              <CardDescription>
                Encerra no servidor todas as outras sessões abertas desta conta (outros navegadores e dispositivos). Esta sessão continua.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" size="sm" onClick={() => revokeOthers.mutate()} disabled={revokeOthers.isPending}>
                Encerrar outras sessões
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Equipe da plataforma</CardTitle>
              <CardDescription>
                Adesão ao MFA. {canManageStaff
                  ? "Redefinir o MFA (perda do dispositivo) e encerrar sessões exigem motivo e ficam na auditoria."
                  : "Redefinir MFA e encerrar sessões de outros membros é ato do Owner."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {staff.isLoading && <LoadingBlock />}
              {staff.error && <ErrorBlock message={staff.error.message} />}
              {staff.data && (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Membro</TableHead>
                        <TableHead>MFA</TableHead>
                        <TableHead>Último acesso</TableHead>
                        {canManageStaff && <TableHead className="text-right">Ações</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {staff.data.map((m) => {
                        const badge = MFA_STATUS[m.mfa] ?? MFA_STATUS.none;
                        const self = m.userId === user?.id;
                        const label = m.name || m.email || `Usuário ${m.userId}`;
                        return (
                          <TableRow key={m.userId}>
                            <TableCell>
                              <p className="font-medium">{label}{self && <span className="ml-1 text-xs text-muted-foreground">(você)</span>}</p>
                              {m.email && m.name && <p className="text-xs text-muted-foreground">{m.email}</p>}
                            </TableCell>
                            <TableCell>
                              <StatusBadge label={badge.label} tone={badge.tone} />
                              {m.enrollmentGrantOpenUntil && (
                                <p className="mt-1 text-xs text-muted-foreground">Autorização de cadastro aberta até {formatInstant(m.enrollmentGrantOpenUntil)}</p>
                              )}
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">{formatInstant(m.lastSignedIn)}</TableCell>
                            {canManageStaff && (
                              <TableCell className="text-right">
                                {!self && (
                                  <div className="flex justify-end gap-2">
                                    {m.mfa !== "active" && (
                                      <Button variant="outline" size="sm" onClick={() => { setReason(""); setStaffPassword(""); setStaffAction({ kind: "issueGrant", userId: m.userId, name: label }); }}>
                                        Autorizar cadastro
                                      </Button>
                                    )}
                                    {m.mfa !== "none" && (
                                      <Button variant="outline" size="sm" onClick={() => { setReason(""); setStaffPassword(""); setStaffAction({ kind: "resetMfa", userId: m.userId, name: label }); }}>
                                        Redefinir MFA
                                      </Button>
                                    )}
                                    <Button variant="outline" size="sm" onClick={() => { setReason(""); setStaffAction({ kind: "revokeSessions", userId: m.userId, name: label }); }}>
                                      Encerrar sessões
                                    </Button>
                                  </div>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          {canManageStaff && protection.data && (
            <Card data-testid="security-protection">
              <CardHeader>
                <CardTitle className="text-base">Proteção do MFA no servidor</CardTitle>
                <CardDescription>Como os segredos do MFA ficam guardados. A chave em si nunca é exibida.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p>
                  {protection.data.protection === "dedicated"
                    ? "Chave dedicada configurada (independente do segredo de sessão)."
                    : protection.data.protection === "session_derived"
                      ? "Chave derivada do segredo de sessão (padrão compatível). Trocar o JWT_SECRET exigiria recadastrar o MFA — configure uma chave dedicada antes de qualquer rotação."
                      : "Chave dedicada configurada INCORRETAMENTE: novos cadastros de MFA estão recusados até a correção."}
                </p>
                {protection.data.problem && <p className="text-amber-700 dark:text-amber-300">{protection.data.problem}</p>}
                <p className="text-muted-foreground">
                  Cadastros: {protection.data.records.total} · na chave atual: {protection.data.records.onActiveKey} · a recifrar no próximo uso: {protection.data.records.pendingReencryption}
                  {protection.data.records.unreadable > 0 ? ` · ilegíveis (exigem novo cadastro): ${protection.data.records.unreadable}` : ""}
                </p>
                {protection.data.records.recoveryCodesOnPreviousKey > 0 && (
                  <p className="text-amber-700 dark:text-amber-300">
                    Contas com códigos de recuperação na chave anterior: {protection.data.records.recoveryCodesOnPreviousKey}. Cada pessoa
                    precisa gerar novos códigos (Segurança → Gerar novos códigos de recuperação) antes de a chave anterior ser
                    retirada — senão esses códigos deixam de valer.
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      <Dialog open={issuedGrant !== null} onOpenChange={(open) => { if (!open) setIssuedGrant(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Autorização de cadastro — {issuedGrant?.name}</DialogTitle>
            <DialogDescription>
              Entregue este código à pessoa por um canal próprio. Ele vale uma única vez, só para esta conta, até {formatInstant(issuedGrant?.expiresAt ?? null)}, e não será exibido de novo.
            </DialogDescription>
          </DialogHeader>
          <code className="block select-all break-all rounded-md border border-border bg-muted px-3 py-2 text-center font-mono text-lg tracking-wider" data-testid="security-issued-grant">
            {issuedGrant?.code}
          </code>
          <DialogFooter>
            <Button onClick={() => setIssuedGrant(null)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={regenOpen} onOpenChange={setRegenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Gerar novos códigos de recuperação</DialogTitle>
            <DialogDescription>Os códigos anteriores deixam de valer. Informe a senha atual e um código do aplicativo.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input type="password" autoComplete="current-password" placeholder="Senha atual" value={regenPassword}
              onChange={(e) => setRegenPassword(e.target.value)} aria-label="Senha atual" />
            <Input inputMode="text" autoComplete="one-time-code" placeholder="000000" value={regenCode}
              onChange={(e) => setRegenCode(e.target.value)} aria-label="Código de verificação" />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRegenOpen(false)}>Cancelar</Button>
            <Button disabled={regenerate.isPending || !regenPassword || regenCode.trim().length < 6}
              onClick={() => regenerate.mutate({ code: regenCode, currentPassword: regenPassword })}>
              Gerar novos códigos
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={recoveryCodes !== null} onOpenChange={(open) => { if (!open) setRecoveryCodes(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Guarde os códigos de recuperação</DialogTitle>
            <DialogDescription>
              Cada código vale uma vez, caso você perca o aplicativo autenticador. Eles não serão exibidos de novo.
            </DialogDescription>
          </DialogHeader>
          <ul className="grid grid-cols-2 gap-2 font-mono text-sm" data-testid="security-recovery-codes">
            {(recoveryCodes ?? []).map((c) => <li key={c} className="rounded border border-border bg-muted px-2 py-1 text-center">{c}</li>)}
          </ul>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { void navigator.clipboard?.writeText((recoveryCodes ?? []).join("\n")).then(() => toast.success("Códigos copiados.")); }}
            >
              Copiar
            </Button>
            <Button onClick={() => setRecoveryCodes(null)}>Já guardei</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={disableOpen} onOpenChange={setDisableOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Desativar MFA</DialogTitle>
            <DialogDescription>
              Informe um código do aplicativo (ou de recuperação). {status.data?.mfaRequired ? "Com a política obrigatória, o Control Center fica bloqueado até cadastrar de novo." : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input type="password" autoComplete="current-password" placeholder="Senha atual" value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)} aria-label="Senha atual" />
            <Input
              inputMode="text"
              autoComplete="one-time-code"
              placeholder="000000"
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value)}
              aria-label="Código de verificação"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDisableOpen(false)}>Cancelar</Button>
            <Button variant="destructive" disabled={disable.isPending || !disablePassword || disableCode.trim().length < 6}
              onClick={() => disable.mutate({ code: disableCode, currentPassword: disablePassword })}>
              Desativar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={staffAction !== null} onOpenChange={(open) => { if (!open) setStaffAction(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {staffAction?.kind === "resetMfa" ? "Redefinir MFA" : staffAction?.kind === "issueGrant" ? "Autorizar cadastro do MFA" : "Encerrar sessões"} — {staffAction?.name}
            </DialogTitle>
            <DialogDescription>
              {staffAction?.kind === "resetMfa"
                ? "Remove o MFA do membro e encerra as sessões dele. Ele cadastra de novo no próximo acesso."
                : staffAction?.kind === "issueGrant"
                  ? "Gera um código de uso único (24 horas) que permite a este membro cadastrar o MFA. Necessário quando o MFA é obrigatório."
                  : "Encerra no servidor todas as sessões abertas do membro."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="staff-security-reason">Motivo</Label>
            <Textarea id="staff-security-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} />
          </div>
          {staffNeedsPassword && (
            <div className="space-y-1">
              <Label htmlFor="staff-security-password">Sua senha atual</Label>
              <Input id="staff-security-password" type="password" autoComplete="current-password" value={staffPassword}
                onChange={(e) => setStaffPassword(e.target.value)} />
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setStaffAction(null)}>Cancelar</Button>
            <Button
              disabled={!reasonValid || (staffNeedsPassword && !staffPassword) || resetMfa.isPending || revokeSessions.isPending || issueGrant.isPending}
              onClick={() => {
                if (!staffAction) return;
                const input = { userId: staffAction.userId, reason: reason.trim() };
                if (staffAction.kind === "resetMfa") resetMfa.mutate({ ...input, currentPassword: staffPassword });
                else if (staffAction.kind === "issueGrant") issueGrant.mutate({ ...input, currentPassword: staffPassword });
                else revokeSessions.mutate(input);
              }}
            >
              {staffAction?.kind === "resetMfa" ? "Redefinir MFA" : staffAction?.kind === "issueGrant" ? "Gerar autorização" : "Encerrar sessões"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ControlCenterPage>
  );
}
