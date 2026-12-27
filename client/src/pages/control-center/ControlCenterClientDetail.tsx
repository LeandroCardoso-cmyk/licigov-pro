/**
 * ADMIN-1 — Detalhe do cliente comercial: dados e contatos (CAS), situação comercial justificada e auditada, vínculo
 * explícito com organização existente, implantação pelo onboarding existente (com recuperação de implantação
 * incompleta) e solicitações de origem. Suspensão COMERCIAL não bloqueia o órgão nem altera licenças.
 * ADMIN-2 — propostas com valor explícito, contratos comerciais (anexo governado) e relacionamento (CRM).
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "wouter";
import { toast } from "sonner";
import { ArrowLeft, Briefcase, Building2, Link2, Rocket } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { slugify } from "@/utils/slugify";
import {
  ControlCenterPage, ErrorBlock, LoadingBlock, formatCnpj, formatInstant,
} from "@/components/control-center/ControlCenterPage";
import { CLIENT_STATUS_TONES } from "./ControlCenterClients";
import { LocationFields } from "@/components/control-center/LocationFields";
import { CnpjLookupButton } from "@/components/control-center/CnpjLookupPanel";
import { ClientStatusSuggestion } from "@/components/control-center/ClientStatusSuggestion";
import { type ClientEditState, type ClientEditKey, hasPendingClientEdits, reconcileClientEdit } from "@/components/control-center/clientEditState";
import { commercialClientStatusLabel } from "@shared/commercialClientStatus";
import { ClientInteractionsCard } from "./client-commercial/ClientInteractionsCard";
import { ClientProposalsCard } from "./client-commercial/ClientProposalsCard";
import { ClientContractsCard } from "./client-commercial/ClientContractsCard";
import { ClientEconomicsCard } from "@/components/control-center/economics/ClientEconomicsCard";
import { useControlCenterAuthority } from "@/components/control-center/useControlCenterAuthority";

type ClientStatus = "prospect" | "onboarding" | "active" | "suspended" | "terminated";
const REASON_REQUIRED: readonly string[] = ["suspended", "terminated"];
const ONBOARDING_RESULT: Record<string, string> = {
  created: "Organização criada e convite enviado ao 1º administrador.",
  pending_invitation: "Organização já registrada; o convite do 1º administrador continua pendente.",
  recovered: "Implantação incompleta recuperada: novo convite emitido.",
  has_members: "A organização já possui vínculos; nenhum convite de titular foi emitido.",
  already_linked: "O cliente já está vinculado a uma organização.",
};

export default function ControlCenterClientDetail() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const utils = trpc.useUtils();
  const { can } = useControlCenterAuthority();
  const detail = trpc.controlCenter.clients.get.useQuery({ id }, { enabled: Number.isSafeInteger(id) && id > 0, retry: false });
  const statuses = trpc.controlCenter.clients.statuses.useQuery(undefined, { staleTime: Infinity });
  const orgsWithoutClient = trpc.controlCenter.clients.organizationsWithoutClient.useQuery(undefined, { retry: false });

  // Formulário reconciliado com o servidor: recargas (situação, vínculo…) não descartam o que está sendo digitado.
  const [form, setForm] = useState<ClientEditState | null>(null);
  const edit: Partial<Record<ClientEditKey, string>> = form?.edit ?? {};
  const setEdit = (fn: (s: ClientEditState["edit"]) => ClientEditState["edit"]) =>
    setForm((f) => (f ? { ...f, edit: fn(f.edit) } : f));
  const [newStatus, setNewStatus] = useState<ClientStatus | "">("");
  const [reason, setReason] = useState("");
  const [linkOrg, setLinkOrg] = useState("");
  const [onb, setOnb] = useState({ slug: "", firstAdminName: "", firstAdminEmail: "" });

  const client = detail.data?.client;
  useEffect(() => {
    if (!client) return;
    setForm((f) => reconcileClientEdit(f, client));
    setOnb((o) => ({
      slug: o.slug || slugify(client.legalName),
      firstAdminName: o.firstAdminName || client.contactName || "",
      firstAdminEmail: o.firstAdminEmail || client.contactEmail || "",
    }));
  }, [client]);

  const refresh = () => {
    void utils.controlCenter.clients.get.invalidate({ id });
    void utils.controlCenter.clients.list.invalidate();
    void utils.controlCenter.clients.organizationsWithoutClient.invalidate();
  };
  const onErr = (e: { message: string }) => toast.error(e.message);
  const update = trpc.controlCenter.clients.update.useMutation({
    // Salvo: o formulário passa a ser exatamente o que o servidor gravou (nova versão).
    onSuccess: (r) => { toast.success("Dados atualizados."); if (r?.client) setForm((f) => reconcileClientEdit(f, r.client, { force: true })); refresh(); },
    onError: (e) => { onErr(e); refresh(); },
  });
  const setStatusM = trpc.controlCenter.clients.setStatus.useMutation({
    onSuccess: () => { toast.success("Situação comercial registrada."); setNewStatus(""); setReason(""); refresh(); },
    onError: (e) => { onErr(e); refresh(); },
  });
  const link = trpc.controlCenter.clients.linkOrganization.useMutation({ onSuccess: () => { toast.success("Organização vinculada."); setLinkOrg(""); refresh(); }, onError: onErr });
  const onboard = trpc.controlCenter.clients.startOnboarding.useMutation({
    onSuccess: (r) => { toast.success(ONBOARDING_RESULT[r.state] ?? "Implantação processada."); refresh(); },
    onError: onErr,
  });

  if (!Number.isSafeInteger(id) || id <= 0) return <ControlCenterPage title="Cliente"><ErrorBlock message="Identificador inválido." /></ControlCenterPage>;

  const labels = statuses.data?.labels as Record<string, string> | undefined;
  const statusLabel = (s: string) => labels?.[s] ?? commercialClientStatusLabel(s);
  const field = (k: ClientEditKey, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`ccd-${k}`}>{label}</Label>
      <Input id={`ccd-${k}`} value={edit[k] ?? ""} onChange={(e) => setEdit((s) => ({ ...s, [k]: e.target.value }))} {...props} />
    </div>
  );

  return (
    <ControlCenterPage
      title={client?.legalName ?? "Cliente"}
      description="Cliente comercial — separado da organização (tenant) e das licenças."
      icon={Briefcase}
      actions={<Button variant="outline" asChild><Link href="/admin/clientes"><ArrowLeft className="mr-2 h-4 w-4" /> Clientes</Link></Button>}
    >
      {detail.isLoading && <LoadingBlock />}
      {detail.error && <ErrorBlock message={detail.error.message} />}
      {client && detail.data && (
        <div className="grid items-start gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Dados e contatos</CardTitle>
              <CardDescription>Versão {client.rowVersion}. Edição concorrente é detectada (nada é sobrescrito em silêncio).</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!form || form.stale) return;
                  const v = form.edit;
                  update.mutate({
                    // Versão sobre a qual a edição foi feita (não a mais recente): o CAS recusa sobrescrever outra sessão.
                    id, expectedRowVersion: form.baseVersion,
                    legalName: v.legalName.trim(), cnpj: v.cnpj.trim() || null, uf: v.uf.trim().toUpperCase() || null,
                    municipio: v.municipio.trim() || null, contactName: v.contactName.trim() || null,
                    contactRole: v.contactRole.trim() || null, contactEmail: v.contactEmail.trim() || null,
                    contactPhone: v.contactPhone.trim() || null, notes: v.notes.trim() || null,
                  });
                }}
              >
                {form?.stale && (
                  <div role="alert" className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-testid="client-edit-stale">
                    <span>
                      Os dados deste cliente foram alterados em outra sessão depois que você começou a editar. Para não sobrescrever
                      essa alteração, salvar está bloqueado. Copie o que precisar e descarte suas alterações para carregar a versão atual.
                    </span>
                    <div>
                      <Button type="button" size="sm" variant="outline" data-testid="client-edit-discard"
                        onClick={() => client && setForm((f) => reconcileClientEdit(f, client, { force: true }))}>
                        Descartar minhas alterações
                      </Button>
                    </div>
                  </div>
                )}
                {field("legalName", "Razão social / órgão", { required: true, minLength: 3 })}
                <div className="grid gap-1.5">
                  {field("cnpj", "CNPJ", { inputMode: "numeric" })}
                  <CnpjLookupButton
                    cnpj={edit.cnpj ?? ""}
                    form={{ legalName: edit.legalName ?? "", uf: edit.uf ?? "", municipio: edit.municipio ?? "" }}
                    onApply={(next) => setEdit((s) => ({ ...s, legalName: next.legalName, uf: next.uf, municipio: next.municipio }))}
                    testIdPrefix="ccd"
                  />
                </div>
                {/* Só depois de carregar o formulário: o Select (Radix) dispara onValueChange ao trocar o valor inicial
                    vazio pelo valor gravado, o que apagaria a UF do registro. */}
                {edit.legalName !== undefined && <LocationFields
                  idPrefix="ccd"
                  value={{ uf: edit.uf ?? "", municipio: edit.municipio ?? "" }}
                  onChange={(loc) => setEdit((s) => ({ ...s, uf: loc.uf, municipio: loc.municipio }))}
                />}
                <div className="grid gap-3 sm:grid-cols-2">
                  {field("contactName", "Contato")}
                  {field("contactRole", "Cargo")}
                  {field("contactEmail", "E-mail", { type: "email" })}
                  {field("contactPhone", "Telefone")}
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="ccd-notes">Observações internas</Label>
                  <Textarea id="ccd-notes" rows={3} value={edit.notes ?? ""} onChange={(e) => setEdit((s) => ({ ...s, notes: e.target.value }))} />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="submit" disabled={update.isPending || !form || form.stale}>Salvar dados</Button>
                  {hasPendingClientEdits(form) && !form?.stale && (
                    <span className="text-xs text-muted-foreground" data-testid="client-edit-pending">Alterações não salvas.</span>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <ClientStatusSuggestion
              clientId={id}
              commercialStatus={client.commercialStatus}
              statusLabel={statusLabel(client.commercialStatus)}
              expectedRowVersion={client.rowVersion}
              onChanged={refresh}
            />
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  Situação comercial
                  <StatusBadge label={statusLabel(client.commercialStatus)} tone={CLIENT_STATUS_TONES[client.commercialStatus] ?? "neutral"} />
                </CardTitle>
                <CardDescription>Informativa (CRM). Não suspende licenças nem bloqueia o órgão.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                <Select value={newStatus} onValueChange={(v) => setNewStatus(v as ClientStatus)}>
                  <SelectTrigger><SelectValue placeholder="Nova situação" /></SelectTrigger>
                  <SelectContent>
                    {(statuses.data?.statuses ?? []).filter((s) => s !== client.commercialStatus).map((s) => (
                      <SelectItem key={s} value={s}>{statusLabel(s)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {newStatus && REASON_REQUIRED.includes(newStatus) && (
                  <Textarea placeholder="Justificativa (obrigatória)" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                )}
                <Button
                  disabled={!newStatus || setStatusM.isPending || (REASON_REQUIRED.includes(newStatus) && reason.trim().length < 5)}
                  onClick={() => newStatus && setStatusM.mutate({ id, status: newStatus, reason: reason.trim() || null, expectedRowVersion: client.rowVersion })}
                >
                  Registrar situação
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Building2 className="h-4 w-4" /> Organização</CardTitle>
                <CardDescription>Vínculo explícito 1:1. A organização é o tenant onde o órgão trabalha.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm">
                {detail.data.organization ? (
                  <div className="space-y-1">
                    <p className="font-medium text-foreground">{detail.data.organization.nome}</p>
                    <p className="text-muted-foreground">#{detail.data.organization.id} · {detail.data.organization.slug} · CNPJ {formatCnpj(detail.data.organization.cnpj)}</p>
                    {!detail.data.organization.ativo && <StatusBadge label="Bloqueio institucional ativo" tone="danger" />}
                    <Link href="/admin/licencas" className="text-emerald-700 underline dark:text-emerald-300">Ver licenças</Link>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-2">
                      <Label>Vincular organização existente</Label>
                      <Select value={linkOrg} onValueChange={setLinkOrg}>
                        <SelectTrigger><SelectValue placeholder={orgsWithoutClient.isLoading ? "Carregando…" : "Organização sem cliente"} /></SelectTrigger>
                        <SelectContent>
                          {(orgsWithoutClient.data ?? []).map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.nome} (#{o.id})</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Button variant="outline" disabled={!linkOrg || link.isPending}
                        onClick={() => link.mutate({ id, organizationId: Number(linkOrg), expectedRowVersion: client.rowVersion })}>
                        <Link2 className="mr-2 h-4 w-4" /> Vincular
                      </Button>
                    </div>
                    <div className="grid gap-2 border-t border-border pt-3">
                      <Label className="flex items-center gap-2"><Rocket className="h-4 w-4" /> Implantar nova organização</Label>
                      <p className="text-xs text-muted-foreground">Usa os dados do cliente (sem redigitação) e convida o 1º administrador do órgão. Repetir recupera implantação interrompida.</p>
                      <Input aria-label="Identificador (slug)" placeholder="slug-da-organizacao" value={onb.slug} onChange={(e) => setOnb((o) => ({ ...o, slug: e.target.value }))} />
                      <Input aria-label="Nome do 1º administrador" placeholder="Nome do 1º administrador" value={onb.firstAdminName} onChange={(e) => setOnb((o) => ({ ...o, firstAdminName: e.target.value }))} />
                      <Input aria-label="E-mail do 1º administrador" type="email" placeholder="E-mail do 1º administrador" value={onb.firstAdminEmail} onChange={(e) => setOnb((o) => ({ ...o, firstAdminEmail: e.target.value }))} />
                      <Button disabled={onboard.isPending || !onb.slug || !onb.firstAdminName || !onb.firstAdminEmail}
                        onClick={() => onboard.mutate({ id, slug: onb.slug.trim(), firstAdminName: onb.firstAdminName.trim(), firstAdminEmail: onb.firstAdminEmail.trim() })}>
                        Implantar e convidar
                      </Button>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Solicitações de origem</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {detail.data.requests.length === 0 && <p className="text-muted-foreground">Nenhuma solicitação vinculada.</p>}
                {detail.data.requests.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2">
                    <span className="text-foreground">#{r.id} · {r.orgaoNome}</span>
                    <span className="text-xs text-muted-foreground">{formatInstant(r.createdAt)}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
      {client && detail.data && (
        <div className="mt-6 grid items-start gap-6 xl:grid-cols-2">
          {can("finance.manage") && <div className="xl:col-span-2"><ClientEconomicsCard clientId={id} /></div>}
          <ClientProposalsCard clientId={id} />
          <ClientContractsCard clientId={id} />
          <div className="xl:col-span-2"><ClientInteractionsCard clientId={id} /></div>
        </div>
      )}
    </ControlCenterPage>
  );
}
