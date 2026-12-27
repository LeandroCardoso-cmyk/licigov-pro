/**
 * EXP-V21 B1 — tela em que a pessoa autoriza um assistente a agir em seu nome, em UM órgão.
 *
 * Rota pública na navegação (sem `AuthenticatedRoute`): sem sessão, a consulta devolve 401 e o tratador global leva ao login com retorno
 * para este mesmo pedido. Pedido recusado pelo servidor fica nesta tela: nunca se redireciona a um endereço não conferido.
 */
import { useMemo, useState } from "react";
import { useSearch } from "wouter";
import { AlertTriangle, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { readAuthorizationParams, type AuthorizationParams } from "./authorizationParams";
import { mcpTrpc, type McpInputs } from "./mcpTrpc";

type Scope = McpInputs["approveAuthorization"]["selectedScopes"][number];

export default function AuthorizeConnection() {
  const search = useSearch();
  const params = useMemo(() => readAuthorizationParams(search), [search]);
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      {params ? <Consent params={params} /> : <Refused message="O pedido chegou incompleto. Volte ao aplicativo e tente conectar de novo." />}
    </main>
  );
}

function Refused({ message }: { message: string }) {
  return (
    <Card className="w-full max-w-lg" role="alert">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-destructive" aria-hidden />Não foi possível conectar</CardTitle>
        <CardDescription>{message}</CardDescription>
      </CardHeader>
    </Card>
  );
}

function Consent({ params }: { params: AuthorizationParams }) {
  const query = mcpTrpc.describeAuthorization.useQuery(params, { retry: false, refetchOnWindowFocus: false });
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const go = (r: { redirectTo: string }) => { window.location.assign(r.redirectTo); };
  const approve = mcpTrpc.approveAuthorization.useMutation({ onSuccess: go });
  const deny = mcpTrpc.denyAuthorization.useMutation({ onSuccess: go });

  if (query.isLoading) return <Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Carregando" />;
  if (query.error || !query.data) return <Refused message={query.error?.message ?? "Tente novamente."} />;
  const d = query.data;
  const selected = d.scopes.filter((s) => !s.blocked && !unchecked.has(s.scope)).map((s) => s.scope as Scope);
  const leaving = approve.isPending || approve.isSuccess || deny.isPending || deny.isSuccess;
  const error = approve.error ?? deny.error;

  return (
    <Card className="w-full max-w-lg">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" aria-hidden />Conectar {d.clientName}</CardTitle>
        <CardDescription>
          O aplicativo vai agir em seu nome no órgão <strong className="text-foreground">{d.organizationName}</strong>, com o seu papel atual, por até {d.expiresInDays} dias.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {d.unavailable && <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert">{d.unavailable}</p>}
        <fieldset className="space-y-3" disabled={leaving || !!d.unavailable}>
          <legend className="mb-2 text-sm font-medium">Permissões</legend>
          {d.scopes.map((s) => (
            <div key={s.scope} className="flex items-start gap-3">
              <Checkbox
                id={`scope-${s.scope}`} checked={!s.blocked && !unchecked.has(s.scope)} disabled={!!s.blocked || !!d.unavailable}
                onCheckedChange={(v) => setUnchecked((prev) => { const next = new Set(prev); if (v) next.delete(s.scope); else next.add(s.scope); return next; })}
              />
              <Label htmlFor={`scope-${s.scope}`} className="block font-normal leading-snug">
                <span className="font-medium">{s.label}</span>
                <span className="block text-xs text-muted-foreground">{s.blocked ?? s.description}</span>
              </Label>
            </div>
          ))}
        </fieldset>
        <p className="text-xs text-muted-foreground">
          O aplicativo não emite, aprova, assina nem publica documentos. O que ele consultar será enviado ao provedor do assistente. Você pode desconectar quando quiser.
        </p>
        <p className="text-xs text-muted-foreground">
          Ao autorizar, você volta para <strong className="text-foreground">{d.redirectHost}</strong>.
          {d.loopback && " Esse endereço é o seu próprio computador: só autorize se você acabou de iniciar a conexão no terminal."}
        </p>
        {error && <p className="text-sm text-destructive" role="alert">{error.message}</p>}
      </CardContent>
      <CardFooter className="flex justify-end gap-2">
        <Button variant="outline" disabled={leaving} onClick={() => deny.mutate(params)}>Recusar</Button>
        <Button disabled={leaving || !!d.unavailable || selected.length === 0} onClick={() => approve.mutate({ ...params, selectedScopes: selected })}>
          {approve.isPending || approve.isSuccess ? "Conectando…" : "Autorizar"}
        </Button>
      </CardFooter>
    </Card>
  );
}
