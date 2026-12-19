/**
 * ADMIN-2 — documentos da EMPRESA fornecedora (contrato social, CNPJ, certidões, alvará): upload governado (chave do
 * servidor, assinatura de bytes, SHA-256), versão por tipo, validade de calendário calculada, arquivamento lógico
 * justificado e download por URL assinada de curta duração. Linhas legadas (chave livre) aparecem, mas sem download.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Archive, FileCheck2, Upload } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  ControlCenterPage, EmptyBlock, ErrorBlock, LoadingBlock, formatCalendarDate, formatInstant, newIdempotencyKey,
} from "@/components/control-center/ControlCenterPage";
import {
  DownloadButton, GovernedFileButton, VALIDITY_TONES, formatBytes, type SelectedFile,
} from "@/components/control-center/commercialUi";

type DocType = "contrato_social" | "cartao_cnpj" | "certidao_federal" | "certidao_estadual" | "certidao_municipal" | "certidao_fgts" | "certidao_trabalhista" | "alvara_funcionamento" | "outros";
interface UploadForm { type: DocType; name: string; description: string; validUntil: string; file: SelectedFile | null; key: string }

export default function ControlCenterCompanyDocuments() {
  const utils = trpc.useUtils();
  const [includeArchived, setIncludeArchived] = useState(false);
  const catalog = trpc.controlCenter.commercialCatalog.useQuery(undefined, { staleTime: Infinity });
  const list = trpc.controlCenter.companyDocuments.list.useQuery({ includeArchived }, { retry: false });
  const [form, setForm] = useState<UploadForm | null>(null);
  const [archiving, setArchiving] = useState<{ id: number; name: string } | null>(null);
  const [reason, setReason] = useState("");

  const refresh = () => { void utils.controlCenter.companyDocuments.list.invalidate(); };
  const upload = trpc.controlCenter.companyDocuments.upload.useMutation({
    onSuccess: (r) => { toast.success(r.replayed ? "Documento já enviado." : `Versão ${r.document.version} registrada.`); setForm(null); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const archive = trpc.controlCenter.companyDocuments.archive.useMutation({
    onSuccess: () => { toast.success("Documento arquivado."); setArchiving(null); setReason(""); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const download = trpc.controlCenter.companyDocuments.downloadUrl.useMutation();

  const typeLabel = (t: string) => catalog.data?.companyDocumentTypes.find((x) => x.code === t)?.label ?? t;
  const validityLabel = (v: string) => (catalog.data?.validityLabels as Record<string, string> | undefined)?.[v] ?? v;
  const grouped = useMemo(() => {
    const m = new Map<string, NonNullable<typeof list.data>>();
    for (const d of list.data ?? []) m.set(d.type, [...(m.get(d.type) ?? []), d]);
    return Array.from(m.entries());
  }, [list.data]);

  const openUpload = (type: DocType = "certidao_federal") =>
    setForm({ type, name: typeLabel(type), description: "", validUntil: "", file: null, key: newIdempotencyKey("cdu") });

  return (
    <ControlCenterPage
      title="Documentos da empresa"
      description="Documentos institucionais do fornecedor (habilitação e regularidade). Cada envio cria uma nova versão; nada é apagado."
      icon={FileCheck2}
      actions={<Button onClick={() => openUpload()}><Upload className="mr-2 h-4 w-4" /> Enviar documento</Button>}
    >
      <div className="mb-4 flex items-center gap-2 text-sm">
        <Switch id="cd-archived" checked={includeArchived} onCheckedChange={setIncludeArchived} />
        <Label htmlFor="cd-archived">Mostrar arquivados</Label>
      </div>
      {list.isLoading && <LoadingBlock />}
      {list.error && <ErrorBlock message={list.error.message} />}
      {list.data && list.data.length === 0 && (
        <EmptyBlock icon={FileCheck2} title="Nenhum documento" description="Envie o contrato social, o cartão CNPJ e as certidões de regularidade." />
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {grouped.map(([type, docs]) => (
          <Card key={type}>
            <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
              <div>
                <CardTitle className="text-base">{typeLabel(type)}</CardTitle>
                <CardDescription>{docs.length} versão(ões){includeArchived ? " (inclui arquivadas)" : ""}</CardDescription>
              </div>
              <Button size="sm" variant="outline" onClick={() => openUpload(type as DocType)}>Nova versão</Button>
            </CardHeader>
            <CardContent className="space-y-2">
              {docs.map((d) => (
                <div key={d.id} className={`rounded-md border border-border p-2 text-sm ${d.archivedAt ? "opacity-60" : ""}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-foreground">v{d.version} · {d.name}</span>
                    <span className="flex flex-wrap gap-1">
                      {d.archivedAt
                        ? <StatusBadge label="Arquivado" tone="neutral" />
                        : d.isCurrent
                          ? <StatusBadge label={validityLabel(d.validity)} tone={VALIDITY_TONES[d.validity] ?? "neutral"} />
                          : <StatusBadge label="Versão anterior" tone="neutral" />}
                      {d.isCurrent && <StatusBadge label="Vigente" tone="info" />}
                      {!d.governed && <StatusBadge label="Legado" tone="warning" />}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {d.fileName} · {formatBytes(d.fileSize)} · enviado em {formatInstant(d.createdAt)}
                    {d.validUntil ? ` · válido até ${formatCalendarDate(d.validUntil)}` : ""}
                  </p>
                  {d.fileSha256 && <p className="truncate font-mono text-[10px] text-muted-foreground" title={d.fileSha256}>SHA-256 {d.fileSha256}</p>}
                  {d.archiveReason && <p className="text-xs text-muted-foreground">Arquivado: {d.archiveReason}</p>}
                  <div className="mt-1 flex flex-wrap gap-1">
                    <DownloadButton disabled={!d.governed} onRequest={() => download.mutateAsync({ id: d.id })} label={d.governed ? "Baixar" : "Download indisponível (legado)"} />
                    {!d.archivedAt && (
                      <Button size="sm" variant="ghost" onClick={() => { setReason(""); setArchiving({ id: d.id, name: `v${d.version} · ${d.name}` }); }}>
                        <Archive className="mr-1 h-4 w-4" /> Arquivar
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={form !== null} onOpenChange={(o) => { if (!o) setForm(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Enviar documento</DialogTitle>
            <DialogDescription>PDF, PNG ou JPEG até 10 MB. O tipo é conferido pelo conteúdo e o SHA-256 é registrado pelo servidor.</DialogDescription>
          </DialogHeader>
          {form && (
            <form className="grid gap-3" onSubmit={(e) => {
              e.preventDefault();
              if (!form.file) return;
              upload.mutate({
                type: form.type, name: form.name.trim(), description: form.description.trim() || null, validUntil: form.validUntil || null,
                ...form.file, idempotencyKey: form.key,
              });
            }}>
              <div className="grid gap-1.5">
                <Label>Tipo</Label>
                <Select value={form.type} onValueChange={(v) => setForm((f) => f && ({ ...f, type: v as DocType, name: typeLabel(v), key: newIdempotencyKey("cdu") }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(catalog.data?.companyDocumentTypes ?? []).map((t) => <SelectItem key={t.code} value={t.code}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cd-name">Nome</Label>
                <Input id="cd-name" value={form.name} onChange={(e) => setForm((f) => f && ({ ...f, name: e.target.value }))} required minLength={3} maxLength={255} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cd-valid">Válido até (vazio = sem validade)</Label>
                <Input id="cd-valid" type="date" value={form.validUntil} onChange={(e) => setForm((f) => f && ({ ...f, validUntil: e.target.value }))} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="cd-desc">Observação (opcional)</Label>
                <Textarea id="cd-desc" rows={2} value={form.description} onChange={(e) => setForm((f) => f && ({ ...f, description: e.target.value }))} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <GovernedFileButton label={form.file ? "Trocar arquivo" : "Selecionar arquivo"} onSelected={(file) => setForm((f) => f && ({ ...f, file, key: newIdempotencyKey("cdu") }))} />
                {form.file && <span className="truncate text-sm text-muted-foreground">{form.file.fileName}</span>}
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
                <Button type="submit" disabled={!form.file || form.name.trim().length < 3 || upload.isPending}>Enviar</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={archiving !== null} onOpenChange={(o) => { if (!o) setArchiving(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Arquivar {archiving?.name}</DialogTitle>
            <DialogDescription>O arquivo continua preservado e consultável no histórico; apenas deixa de ser a versão em uso.</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Justificativa do arquivamento" placeholder="Justificativa (obrigatória)" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setArchiving(null)}>Cancelar</Button>
            <Button disabled={reason.trim().length < 5 || archive.isPending} onClick={() => archiving && archive.mutate({ id: archiving.id, reason: reason.trim() })}>Arquivar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ControlCenterPage>
  );
}
