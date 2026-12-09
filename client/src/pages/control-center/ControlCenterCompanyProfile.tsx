/**
 * ADMIN-UX-03 — "Dados da empresa": identidade do FORNECEDOR (a empresa dona do LiciGov Pro), cadastrada uma vez e
 * reaproveitada nas propostas comerciais. Não é o cliente comercial nem a organização institucional.
 *
 * Salvar = um clique, com CAS (`row_version`) e auditoria no servidor; o servidor revalida tudo (inclusive a capacidade
 * `commercial.manage`). Edição pendente é sinalizada e protegida contra saída acidental. Logotipo: PNG/JPEG até 1 MB.
 */
import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Building, ImageOff, Loader2, Save, Trash2, Undo2, Upload } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useLeaveGuard } from "@/lib/leaveGuard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ControlCenterPage, ErrorBlock, LoadingBlock, formatInstant } from "@/components/control-center/ControlCenterPage";
import {
  applyFieldMask,
  emptySupplierForm,
  formFromProfile,
  supplierFormDirty,
  toProfileInput,
  type SupplierForm,
} from "@/components/control-center/supplierProfileForm";
import {
  SUPPLIER_CONDITION_KEYS,
  SUPPLIER_CONDITION_LABELS,
  SUPPLIER_CONDITION_MAX,
  SUPPLIER_PROFILE_FIELDS,
  validateSupplierProfile,
  type SupplierProfileField,
} from "@shared/supplierCompanyProfile";
import { BRAZILIAN_STATES } from "@shared/geo/brazilianStates";

const LEAVE_MESSAGE = "Há alterações não salvas nos dados da empresa. Sair e descartá-las?";
const LOGO_STATUS: Record<string, string> = {
  missing: "O logotipo registrado não está mais no armazenamento. Envie-o novamente.",
  integrity: "O logotipo encontrado não confere com o registrado (integridade). Envie-o novamente.",
  unavailable: "Armazenamento indisponível para exibir o logotipo agora.",
};

function readImage(file: File, maxBytes: number): Promise<{ mimeType: "image/png" | "image/jpeg"; fileBase64: string }> {
  return new Promise((resolve, reject) => {
    if (file.type !== "image/png" && file.type !== "image/jpeg") return reject(new Error("Envie o logotipo em PNG ou JPEG."));
    if (file.size > maxBytes) return reject(new Error("Logotipo acima de 1 MB."));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não foi possível ler a imagem."));
    reader.onload = () => {
      const r = String(reader.result ?? "");
      resolve({ mimeType: file.type as "image/png" | "image/jpeg", fileBase64: r.slice(r.indexOf(",") + 1) });
    };
    reader.readAsDataURL(file);
  });
}

export default function ControlCenterCompanyProfile() {
  const utils = trpc.useUtils();
  const query = trpc.controlCenter.companyProfile.get.useQuery(undefined, { retry: false });
  const profile = query.data?.profile ?? null;
  const preview = trpc.controlCenter.companyProfile.logoPreview.useQuery(undefined, { retry: false, enabled: !!profile?.logo });
  const [form, setForm] = useState<SupplierForm>(emptySupplierForm());
  const [base, setBase] = useState<SupplierForm>(emptySupplierForm());
  const [baseVersion, setBaseVersion] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [conflict, setConflict] = useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const dirty = supplierFormDirty(form, base);
  useLeaveGuard(dirty ? LEAVE_MESSAGE : null);

  // Carrega a base do servidor; com edição pendente, nunca sobrescreve o que a pessoa digitou.
  useEffect(() => {
    if (!query.data) return;
    const serverForm = formFromProfile(query.data.profile);
    const serverVersion = query.data.profile?.rowVersion ?? null;
    if (!loaded || !dirty) {
      setForm(serverForm);
      setBase(serverForm);
      setBaseVersion(serverVersion);
      setLoaded(true);
      setConflict(false);
    } else if (serverVersion !== baseVersion) {
      setConflict(true);
    }
  }, [query.data]);

  const validation = useMemo(() => validateSupplierProfile(toProfileInput(form)), [form]);
  const errors = showErrors && !validation.ok ? validation.errors : {};

  const afterWrite = (next: typeof profile) => {
    const f = formFromProfile(next);
    setForm(f);
    setBase(f);
    setBaseVersion(next?.rowVersion ?? null);
    setConflict(false);
    setShowErrors(false);
    void utils.controlCenter.companyProfile.get.invalidate();
    void utils.controlCenter.companyProfile.logoPreview.invalidate();
  };
  const onError = (e: { message: string; data?: { code?: string } | null }) => {
    if (e.data?.code === "CONFLICT") setConflict(true);
    toast.error(e.message);
  };
  const save = trpc.controlCenter.companyProfile.save.useMutation({
    onSuccess: (next) => { afterWrite(next); toast.success("Dados da empresa salvos."); },
    onError,
  });
  const uploadLogo = trpc.controlCenter.companyProfile.uploadLogo.useMutation({
    onSuccess: (next) => { afterWrite(next); toast.success("Logotipo atualizado."); },
    onError,
  });
  const removeLogo = trpc.controlCenter.companyProfile.removeLogo.useMutation({
    onSuccess: (next) => { afterWrite(next); toast.success("Logotipo removido do cadastro."); },
    onError,
  });

  const set = (field: SupplierProfileField, value: string) => setForm((f) => ({ ...f, [field]: applyFieldMask(field, value) }));
  const discard = () => {
    if (conflict) {
      // Aplica a versão do servidor no retorno do refetch (o useEffect pode não rodar: mesma referência de dados).
      void query.refetch().then((r) => {
        if (!r.data) return;
        const f = formFromProfile(r.data.profile);
        setForm(f); setBase(f); setBaseVersion(r.data.profile?.rowVersion ?? null); setConflict(false); setShowErrors(false);
      });
      return;
    }
    setForm(base);
    setShowErrors(false);
  };
  const onSave = () => {
    setShowErrors(true);
    if (!validation.ok) { toast.error("Revise os campos destacados."); return; }
    save.mutate({ ...toProfileInput(form), expectedRowVersion: baseVersion });
  };

  const field = (key: SupplierProfileField, opts: { required?: boolean; inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]; placeholder?: string; className?: string } = {}) => (
    <div className={`grid gap-1.5 ${opts.className ?? ""}`}>
      <Label htmlFor={`sp-${key}`}>{SUPPLIER_PROFILE_FIELDS[key].label}{opts.required ? " *" : ""}</Label>
      <Input
        id={`sp-${key}`}
        data-testid={`sp-${key}`}
        value={form[key]}
        inputMode={opts.inputMode}
        placeholder={opts.placeholder}
        maxLength={SUPPLIER_PROFILE_FIELDS[key].max}
        aria-invalid={!!errors[key]}
        onChange={(e) => set(key, e.target.value)}
      />
      {errors[key] && <p className="text-xs text-destructive" data-testid={`sp-${key}-error`}>{errors[key]}</p>}
    </div>
  );

  const busy = save.isPending || uploadLogo.isPending || removeLogo.isPending;

  return (
    <ControlCenterPage
      title="Dados da empresa"
      icon={Building}
      description="Identificação da empresa fornecedora do LiciGov Pro, cadastrada uma vez e usada nas propostas comerciais. Não é o cliente nem a organização (prefeitura)."
    >
      {query.isLoading && <LoadingBlock />}
      {query.error && <ErrorBlock message={query.error.message} />}
      {query.data && (
        <div className="space-y-5 pb-24">
          {!profile && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm" data-testid="sp-empty">
              Ainda não há dados da empresa cadastrados. Enquanto isso, as propostas mostram "não informado" nesses campos. Preencha ao menos razão social e CNPJ.
            </p>
          )}
          {conflict && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm" data-testid="sp-conflict">
              Os dados da empresa foram alterados em outra sessão. Use "Descartar e recarregar" para ver a versão atual; suas alterações não salvas serão perdidas.
            </p>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Identificação</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {field("legalName", { required: true, className: "sm:col-span-2" })}
              {field("tradeName")}
              {field("cnpj", { required: true, inputMode: "numeric", placeholder: "00.000.000/0000-00" })}
              {field("legalRepName")}
              {field("legalRepRole", { placeholder: "Ex.: Sócio-administrador" })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Endereço</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-6">
              {field("cep", { inputMode: "numeric", placeholder: "00000-000", className: "sm:col-span-2" })}
              {field("street", { className: "sm:col-span-4" })}
              {field("streetNumber", { className: "sm:col-span-2" })}
              {field("complement", { className: "sm:col-span-2" })}
              {field("district", { className: "sm:col-span-2" })}
              {field("city", { className: "sm:col-span-4" })}
              <div className="grid gap-1.5 sm:col-span-2">
                <Label htmlFor="sp-uf">UF</Label>
                <Select value={form.uf || "__none"} onValueChange={(v) => set("uf", v === "__none" ? "" : v)}>
                  <SelectTrigger id="sp-uf" data-testid="sp-uf" aria-invalid={!!errors.uf}><SelectValue placeholder="Selecione" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Não informada</SelectItem>
                    {BRAZILIAN_STATES.map((s) => <SelectItem key={s.uf} value={s.uf}>{s.uf} — {s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {errors.uf && <p className="text-xs text-destructive">{errors.uf}</p>}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Contatos</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-3">
              {field("commercialEmail", { inputMode: "email", placeholder: "comercial@empresa.com.br" })}
              {field("phone", { inputMode: "tel", placeholder: "(00) 00000-0000" })}
              {field("website", { inputMode: "url", placeholder: "https://www.empresa.com.br" })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Logotipo</CardTitle>
              <CardDescription>PNG ou JPEG de até 1 MB, exibido no topo das propostas. Trocar o logotipo não altera propostas já enviadas.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-4">
              <div className="flex h-20 w-48 items-center justify-center rounded-md border border-dashed border-border bg-muted/30" data-testid="sp-logo-preview">
                {preview.data?.status === "ok" ? (
                  <img src={preview.data.dataUrl} alt="Logotipo cadastrado" className="max-h-16 max-w-44 object-contain" />
                ) : (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground"><ImageOff className="h-4 w-4" /> {profile?.logo ? (preview.isLoading ? "Carregando…" : "Indisponível") : "Sem logotipo"}</span>
                )}
              </div>
              <div className="grid gap-2 text-sm">
                {preview.data && preview.data.status !== "ok" && preview.data.status !== "none" && (
                  <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="sp-logo-status">{LOGO_STATUS[preview.data.status]}</p>
                )}
                {profile?.logo?.updatedAt && <p className="text-xs text-muted-foreground">Atualizado em {formatInstant(profile.logo.updatedAt)}</p>}
                {!profile && <p className="text-xs text-muted-foreground">Salve os dados da empresa antes de enviar o logotipo.</p>}
                {profile && dirty && <p className="text-xs text-muted-foreground">Salve ou descarte as alterações antes de trocar o logotipo.</p>}
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    aria-label="Arquivo do logotipo"
                    data-testid="sp-logo-input"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file || !profile) return;
                      try {
                        const img = await readImage(file, query.data!.logoRules.maxBytes);
                        uploadLogo.mutate({ ...img, expectedRowVersion: profile.rowVersion });
                      } catch (err) { toast.error((err as Error).message); }
                    }}
                  />
                  <Button type="button" size="sm" variant="outline" disabled={!profile || dirty || busy} onClick={() => fileRef.current?.click()} data-testid="sp-logo-upload">
                    {uploadLogo.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
                    {profile?.logo ? "Trocar logotipo" : "Enviar logotipo"}
                  </Button>
                  {profile?.logo && (
                    <Button type="button" size="sm" variant="ghost" disabled={dirty || busy} onClick={() => removeLogo.mutate({ expectedRowVersion: profile.rowVersion })} data-testid="sp-logo-remove">
                      <Trash2 className="mr-2 h-4 w-4" /> Remover
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Condições comerciais padrão</CardTitle>
              <CardDescription>
                Sugestões que pré-preenchem cada proposta nova — ajustáveis em cada proposta. Mudar aqui não altera propostas já criadas, enviadas ou aceitas.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              {SUPPLIER_CONDITION_KEYS.map((k) => (
                <div key={k} className="grid gap-1.5">
                  <Label htmlFor={`sp-cond-${k}`}>{SUPPLIER_CONDITION_LABELS[k]}</Label>
                  <Textarea
                    id={`sp-cond-${k}`}
                    data-testid={`sp-cond-${k}`}
                    rows={3}
                    maxLength={SUPPLIER_CONDITION_MAX}
                    value={form.conditions[k]}
                    onChange={(e) => setForm((f) => ({ ...f, conditions: { ...f.conditions, [k]: e.target.value } }))}
                  />
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
            <p className="text-sm text-muted-foreground" data-testid="sp-status">
              {dirty ? <span className="font-medium text-amber-700 dark:text-amber-400">Alterações não salvas</span>
                : profile ? `Salvo${profile.updatedAt ? ` em ${formatInstant(profile.updatedAt)}` : ""}` : "Nada cadastrado ainda"}
            </p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" disabled={(!dirty && !conflict) || busy} onClick={discard} data-testid="sp-discard">
                <Undo2 className="mr-2 h-4 w-4" /> {conflict ? "Descartar e recarregar" : "Descartar"}
              </Button>
              <Button type="button" disabled={!dirty || busy || conflict} onClick={onSave} data-testid="sp-save">
                {save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Salvar
              </Button>
            </div>
          </div>
        </div>
      )}
    </ControlCenterPage>
  );
}
