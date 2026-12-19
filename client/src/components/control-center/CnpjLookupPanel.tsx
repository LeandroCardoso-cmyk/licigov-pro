/**
 * ADMIN-UX-02 (UX-06) — botão "Consultar CNPJ" + painel de revisão do que foi encontrado/preenchido.
 * A consulta é sempre ação explícita; preenche só campos vazios (`applyCnpjLookup`); nada é salvo aqui.
 */
import React, { useState } from "react";
import { Loader2, Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { applyCnpjLookup, type LookupMergeResult, type LookupTargetForm } from "./cnpjLookup";

type Feedback =
  | { kind: "result"; source: string; registrationStatus: string | null; tradeName: string | null; municipioMatchesIbge: boolean; merge: LookupMergeResult<LookupTargetForm> }
  | { kind: "message"; tone: "warning" | "error"; text: string };

export function CnpjLookupButton<T extends LookupTargetForm>({
  cnpj,
  form,
  onApply,
  testIdPrefix,
}: {
  cnpj: string;
  form: T;
  onApply: (next: T) => void;
  testIdPrefix: string;
}) {
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const lookup = trpc.controlCenter.clients.lookupCnpj.useMutation({
    onSuccess: (res) => {
      if (res.status !== "found") {
        setFeedback({ kind: "message", tone: res.status === "invalid" ? "error" : "warning", text: res.message });
        return;
      }
      const merge = applyCnpjLookup(form, res.data);
      onApply(merge.next);
      setFeedback({
        kind: "result",
        source: res.source,
        registrationStatus: res.data.registrationStatus,
        tradeName: res.data.tradeName,
        municipioMatchesIbge: res.data.municipioMatchesIbge,
        merge: merge as unknown as LookupMergeResult<LookupTargetForm>,
      });
    },
    onError: (e) => setFeedback({ kind: "message", tone: "error", text: e.message || "Consulta indisponível. Preencha manualmente." }),
  });
  const digits = cnpj.replace(/\D/g, "");

  return (
    <div className="grid gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        disabled={digits.length !== 14 || lookup.isPending}
        onClick={() => { setFeedback(null); lookup.mutate({ cnpj }); }}
        data-testid={`${testIdPrefix}-cnpj-lookup`}
      >
        {lookup.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
        {lookup.isPending ? "Consultando…" : "Consultar CNPJ"}
      </Button>
      {feedback?.kind === "message" && (
        <p
          role="status"
          className={feedback.tone === "error" ? "text-xs text-destructive" : "text-xs text-amber-700 dark:text-amber-300"}
          data-testid={`${testIdPrefix}-cnpj-lookup-message`}
        >
          {feedback.text}
        </p>
      )}
      {feedback?.kind === "result" && (
        <div role="status" className="grid gap-1 rounded-md border border-border bg-muted/40 p-3 text-xs" data-testid={`${testIdPrefix}-cnpj-lookup-result`}>
          <p className="font-medium text-foreground">Dados importados — revise antes de salvar.</p>
          {feedback.registrationStatus && <p>Situação cadastral: <span className="font-medium">{feedback.registrationStatus}</span></p>}
          {feedback.tradeName && <p>Nome fantasia: {feedback.tradeName}</p>}
          {feedback.merge.filled.length > 0 ? (
            <p>Preenchidos (estavam vazios): {feedback.merge.filled.map((f) => `${f.label}: ${f.value}`).join(" · ")}</p>
          ) : (
            <p>Nenhum campo vazio a preencher.</p>
          )}
          {feedback.merge.kept.map((k) => (
            <p key={k.field} className="text-amber-700 dark:text-amber-300">
              {k.label} mantido como digitado ({k.current}); a consulta indicou “{k.found}”.
            </p>
          ))}
          {!feedback.municipioMatchesIbge && feedback.merge.filled.some((f) => f.field === "municipio") && (
            <p className="text-amber-700 dark:text-amber-300">O município retornado não coincide com a lista oficial do IBGE — confira.</p>
          )}
          <p className="text-muted-foreground">Fonte: {feedback.source}.</p>
        </div>
      )}
    </div>
  );
}
