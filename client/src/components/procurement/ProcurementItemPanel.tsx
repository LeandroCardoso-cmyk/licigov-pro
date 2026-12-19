import React from "react";
import { trpc } from "../../lib/trpc";
import {
  catmatPayloadFingerprint, isRetryableCatmatError, selectCatmatKey,
  type CatmatDecisionPayload, type CatmatKeyState,
} from "./catmatKeyPolicy";
import { formatCentsBRL } from "@/lib/money";
import { provenanceLabel, riskTypeLabel, sessionByResearchId, severityLabel, type SessionHistoryView } from "@/lib/ingestionHistoryView";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import ItemSourceUpdateConfirm from "./ItemSourceUpdateConfirm";
import { ITEM_STATUS_LABELS, approveAction, outlierSummary, quoteCountText } from "./itemSourceUpdateView";
import ItemSpecificationBlock from "./ItemSpecificationBlock";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { confirmGate, currentDecisionText, isPastSuggestion, SUGGESTION_STATE_LABEL, type CurrentCatmatDecisionUI } from "./catmatConfirmGate";
import { quantityDisplay } from "./itemIntelligenceView";
import { RECOMMENDATION_LABELS } from "@/lib/recommendationLabels";

/**
 * ProcurementItemPanel — REAL (wired to tRPC).
 *
 * UX: painel lateral de INTELIGÊNCIA de um item. A experiência é de REVISÃO:
 * o servidor já decidiu o CATMAT e produziu recomendações; cada recomendação
 * SEMPRE mostra reasoning, explainability, provenance e confidence. A decisão de
 * CATMAT/CATSER passa pelo contrato GOVERNADO (`decidirCATMAT`: ledger imutável,
 * threshold institucional, idempotência) e a aprovação final do item é humana.
 */

/** id do título do painel — nome acessível do diálogo que o hospeda (ex.: ItemDrawer). */
export const ITEM_PANEL_TITLE_ID = "item-intelligence-panel-title";

const brl = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const SEVERITY_CLASSES: Record<string, string> = {
  baixo: "bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300",
  medio: "bg-yellow-100 dark:bg-yellow-900 text-yellow-800 dark:text-yellow-200",
  alto: "bg-orange-100 dark:bg-orange-900 text-orange-700 dark:text-orange-300",
  critico: "bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300",
};

const ITEM_STATUS_CLASSES: Record<string, string> = {
  pendente: "bg-muted text-foreground",
  em_analise: "bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300",
  aprovado: "bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300",
  rejeitado: "bg-red-100 dark:bg-red-900 text-red-700 dark:text-red-300",
};

function Block({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-border px-5 py-4">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

export type ProcurementItemPanelProps = {
  itemId?: string;
  onClose?: () => void;
};

export default function ProcurementItemPanel({
  itemId = "",
  onClose,
}: ProcurementItemPanelProps) {
  const utils = trpc.useUtils();
  // PROMPT 11 / Frente E — Visualizador: painel somente leitura (o backend continua exigindo operator nas decisões).
  const { hasRole, isLoading: roleLoading } = useOrgRole();
  const canOperate = !roleLoading && hasRole("operator");
  const { data, isLoading } = trpc.itemIntelligence.getItem.useQuery(
    { itemId },
    { enabled: !!itemId },
  );
  // M8 — origem das cotações: Pesquisa de Preços → importação (sessão) que a gerou, pelo histórico somente leitura.
  const itemProcessId = data?.item?.processId ?? "";
  const historyQuery = trpc.ingestion.listSessionHistory.useQuery(
    { procurementProcessId: itemProcessId, limit: 50, offset: 0 },
    { enabled: !!itemProcessId, retry: false },
  );
  // PROMPT 14 / INT-019 — quantidade PREVISTA (Itens da contratação) pela mesma lista da tela (cache compartilhado).
  const listForQty = trpc.procurementProcess.listItems.useQuery({ processId: itemProcessId }, { enabled: !!itemProcessId, refetchOnWindowFocus: false });
  const qtyRow = listForQty.data?.items.find((x) => x.id === itemId) ?? null;
  const originByResearch = sessionByResearchId((historyQuery.data?.sessions ?? []) as SessionHistoryView[]);

  const invalidate = () => {
    if (itemId) utils.itemIntelligence.getItem.invalidate({ itemId });
  };

  // C — decisão CATMAT/CATSER pelo CONTRATO GOVERNADO (`itemIntelligence.decidirCATMAT`): decisão
  // humana + immutable ledger + threshold institucional + idempotência/replay + tenant isolation.
  // A justificativa é OBRIGATÓRIA (domínio) em rejeitar/substituir/sem_correspondencia_segura; apenas
  // confirmar dispensa. A idempotencyKey segue a política pura `catmatKeyPolicy`: um erro transitório
  // com o MESMO payload reusa a key (replay-safe, sem 2ª entrada no ledger); mudança de payload ou
  // sucesso rotaciona. Nunca fabrica CATMAT: o código vem de sugestão existente ou input humano.
  const [decisionMsg, setDecisionMsg] = React.useState<string>("");
  const [thresholdBlocked, setThresholdBlocked] = React.useState<boolean>(false);
  const [manualCode, setManualCode] = React.useState<string>("");
  const [manualDesc, setManualDesc] = React.useState<string>("");
  const [justification, setJustification] = React.useState<string>("");
  const [searchTerm, setSearchTerm] = React.useState<string>("");
  const [searchMsg, setSearchMsg] = React.useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  // Explicação de cada alternativa na última consulta (não persiste nem decide): termos do objeto em comum, termos que
  // a descrição oficial não contém e se a atividade principal da descrição é a do objeto.
  type CandidateWhy = { matched: string[]; missing: string[]; activityMatch: boolean | null };
  const [why, setWhy] = React.useState<Record<string, CandidateWhy>>({});
  const whyOf = (c: { matchedTokens: string[]; missingTokens: string[]; activityMatch: boolean | null }): CandidateWhy =>
    ({ matched: c.matchedTokens, missing: c.missingTokens, activityMatch: c.activityMatch });
  const keyStateRef = React.useRef<CatmatKeyState | null>(null);
  const lastRetryableRef = React.useRef<boolean>(false);

  const genKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/-/g, "").slice(0, 48);

  // SEM-061 — estado GOVERNADO do item (decisão vigente do ledger + limiar) que condiciona o "Confirmar".
  const decisionsQuery = trpc.itemIntelligence.getCATMATDecisions.useQuery({ itemId }, { enabled: !!itemId, refetchOnWindowFocus: false });
  const thresholdQuery = trpc.itemIntelligence.getCATMATThreshold.useQuery(undefined, { refetchOnWindowFocus: false });
  const currentDecision = (decisionsQuery.data?.current ?? null) as CurrentCatmatDecisionUI | null;

  const decidirCATMAT = trpc.itemIntelligence.decidirCATMAT.useMutation({
    onSuccess: (res) => {
      keyStateRef.current = null; // sucesso rotaciona a tentativa lógica
      lastRetryableRef.current = false;
      setThresholdBlocked(false);
      setJustification("");
      const d = res.decision;
      setDecisionMsg(
        res.replayed
          ? "Decisão já registrada (replay idempotente)."
          : `Decisão registrada: ${d.decision}${d.catmatCode ? ` (${d.catmatCode})` : ""}.`,
      );
      invalidate();
      void decisionsQuery.refetch();
    },
    onError: (err) => {
      // Outcome transitório (rede/INTERNAL/TIMEOUT) ou CONFLICT de "processing" (duplicata em voo) ⇒ o
      // próximo retry do MESMO payload reusa a key. CONFLICT por payload/negócio rotaciona.
      lastRetryableRef.current = isRetryableCatmatError(err.data?.code, err.message);
      const msg = err.message ?? "Falha ao registrar a decisão.";
      const isThreshold = /limiar|threshold|configurad/i.test(msg);
      setThresholdBlocked(isThreshold);
      setDecisionMsg(
        isThreshold
          ? "Limiar institucional (threshold) não configurado. Um gestor precisa configurá-lo antes de decisões seguras de CATMAT/CATSER."
          : msg,
      );
    },
  });

  // "Buscar classificação": consulta o catálogo oficial e persiste as alternativas REAIS (nada decidido aqui).
  const buscar = trpc.itemIntelligence.buscarClassificacaoOficial.useMutation({
    onSuccess: (res) => {
      if (res.status === "unavailable" || res.status === "index_unavailable") {
        setSearchMsg({ tone: "warn", text: res.message });
        return;
      }
      setWhy(Object.fromEntries(res.candidates.map((c) => [c.id, whyOf(c)])));
      // Ressalvas globais só no CATSER (índice de serviços); no CATMAT as descrições oficiais são listas de atributos.
      const serviceIndex = res.catalogType === "catser" && res.candidates.length > 0;
      const partial = (serviceIndex && res.candidates.every((c) => c.activityMatch === false)
        ? " Nenhuma alternativa tem o objeto como atividade principal: as descrições oficiais apenas o mencionam."
        : "") + (serviceIndex && res.candidates.every((c) => c.missingTokens.length > 0)
        ? " Nenhuma alternativa contém todos os termos do objeto: são correspondências relacionadas, não equivalências comprovadas."
        : "");
      const label = res.catalogType === "catmat" ? "CATMAT" : "CATSER";
      const via = res.method === "indice-sincronizado" ? (res.catalogType === "catser" ? " (índice de serviços, cada código verificado na fonte)" : " (índice CATMAT sincronizado — busca por palavras-chave, cada código verificado na fonte)") : "";
      const conflicts = res.identityConflicts.length > 0
        ? ` Código(s) ${res.identityConflicts.join(", ")} não apresentado(s): já registrado(s) neste item com outra descrição oficial (outro catálogo ou redação anterior) — para não confundir CATMAT e CATSER; se for o correto, use a substituição manual com justificativa.`
        : "";
      const msg: { tone: "ok" | "warn"; text: string } = res.candidates.length > 0
        ? { tone: "ok", text: `${res.candidates.length} alternativa(s) oficial(is) do ${label} para "${res.term}"${via}. Revise e confirme a que corresponde ao item.${partial}` }
        : res.filterIgnoredSuspected
          ? { tone: "warn", text: `O ${label} devolveu ${res.returned} registro(s) sem relação com "${res.term}" — nada foi sugerido. Informe o código em "Verificar código".` }
          : res.catalogType === "catmat"
            ? { tone: "warn", text: `Nenhuma correspondência no CATMAT para "${res.term}". A busca oficial do CATMAT só encontra a descrição oficial completa e exata do item — informe o código em "Verificar código", busque no outro catálogo ou declare "sem correspondência segura".` }
            : { tone: "warn", text: `Nenhuma correspondência no ${label} para "${res.term}". Ajuste o termo, busque no outro catálogo, verifique um código ou declare "sem correspondência segura".` };
      setSearchMsg(conflicts ? { tone: "warn", text: msg.text + conflicts } : msg);
      invalidate();
    },
    onError: (err) => setSearchMsg({ tone: "warn", text: err.message ?? "Falha ao consultar o catálogo oficial." }),
  });

  // "Verificar código": consulta oficial POR CÓDIGO (o servidor informa o código; a fonte confirma).
  const [verifyCode, setVerifyCode] = React.useState<string>("");
  const verificar = trpc.itemIntelligence.verificarCodigoOficial.useMutation({
    onSuccess: (res) => {
      const label = res.catalogType === "catmat" ? "CATMAT" : "CATSER";
      if (res.status === "verified") {
        setWhy((m) => ({ ...m, [res.candidate.id]: whyOf(res.candidate) }));
        setSearchMsg({ tone: "ok", text: `Código ${res.candidate.catmatCode} verificado no ${label}: "${res.candidate.catmatDescription}". Confirme abaixo se corresponde ao item.` });
        setVerifyCode("");
        invalidate();
        return;
      }
      setSearchMsg({ tone: "warn", text: res.message });
    },
    onError: (err) => setSearchMsg({ tone: "warn", text: err.message ?? "Falha ao verificar o código no catálogo oficial." }),
  });

  const decide = (opts: {
    decision: "confirmado" | "substituido" | "rejeitado" | "sem_correspondencia_segura";
    suggestionId?: string;
    catmatCode?: string;
    catmatDescription?: string;
  }) => {
    if (!item) return;
    const just = justification.trim();
    // Espelha a regra do domínio (fail-closed também na UI): só confirmar dispensa justificativa.
    if (opts.decision !== "confirmado" && just.length === 0) {
      setDecisionMsg("Justificativa obrigatória para rejeitar, substituir ou declarar sem correspondência segura.");
      return;
    }
    const payload: CatmatDecisionPayload = {
      itemId: item.id, decision: opts.decision, suggestionId: opts.suggestionId,
      catmatCode: opts.catmatCode, catmatDescription: opts.catmatDescription,
      justification: opts.decision === "confirmado" ? undefined : just,
    };
    const fp = catmatPayloadFingerprint(payload);
    const st = selectCatmatKey(keyStateRef.current, fp, lastRetryableRef.current, genKey);
    keyStateRef.current = st;
    lastRetryableRef.current = false;
    setDecisionMsg("");
    decidirCATMAT.mutate({
      itemId: item.id,
      decision: opts.decision,
      idempotencyKey: st.key,
      suggestionId: opts.suggestionId,
      catmatCode: opts.catmatCode,
      catmatDescription: opts.catmatDescription,
      justification: payload.justification,
    });
  };
  const justificationMissing = justification.trim().length === 0;

  const item = data?.item ?? null;
  // R9 / SEM-052 — invalida também a lista do processo (status/fonte mudam após aprovar/aplicar).
  const invalidateAll = () => {
    invalidate();
    if (item?.processId) utils.procurementProcess.listItems.invalidate({ processId: item.processId });
  };
  const approveItem = trpc.procurementProcess.approveItem.useMutation({
    onSuccess: invalidateAll,
  });
  const [confirmingSourceUpdate, setConfirmingSourceUpdate] = React.useState<boolean>(false);
  // R9 / SEM-054 — o que a aprovação confirmaria (servidor): bloqueio da fonte, referência canônica e outliers.
  const governance = data?.governance ?? null;
  const approve = approveAction(governance?.sourceState, item?.status, approveItem.isPending);
  const outliers = outlierSummary(governance?.priceOutliers);
  const fictitious = governance?.fictitiousQuoteCount ?? 0;
  // M8 (política de 20/10/2026) — o servidor decide se a fonte fictícia suspende a referência (fora da homologação autorizada).
  const referenceBlocked = governance?.referenceBlockedReason === "FICTITIOUS_SOURCE";

  return (
    <aside className="flex h-full w-full flex-col border-l border-border bg-card">
      <header className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 id={ITEM_PANEL_TITLE_ID} className="font-semibold text-foreground">Inteligência do Item</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
            aria-label="Fechar"
          >
            ✕
          </button>
        )}
      </header>

      {!itemId ? (
        <div className="p-6 text-sm text-muted-foreground">
          Selecione um item para ver sua inteligência.
        </div>
      ) : isLoading ? (
        <div className="animate-pulse space-y-3 p-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-16 rounded-lg bg-muted" />
          ))}
        </div>
      ) : !item || !data ? (
        <div className="p-6 text-sm text-muted-foreground">Item não encontrado.</div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          {/* Cabeçalho do item */}
          <div className="px-5 py-4">
            <div className="flex items-start justify-between gap-2">
              <p className="font-medium text-foreground">{item.description}</p>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                  ITEM_STATUS_CLASSES[item.status] ??
                  "bg-muted text-foreground"
                }`}
              >
                {ITEM_STATUS_LABELS[item.status] ?? item.status}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {qtyRow ? `${quantityDisplay(qtyRow).text} ` : ""}{item.unit} · {item.suppliers.length === 0 ? "sem cotações (análise financeira indisponível)" : `média ${brl(item.averagePrice)}`}
            </p>
            {!canOperate && !roleLoading && (
              <p data-testid="read-only-notice" className="mt-2 rounded border border-border bg-muted px-2 py-1 text-xs text-muted-foreground">
                Somente leitura — seu perfil permite consultar e exportar; decisões são registradas por operadores.
              </p>
            )}
          </div>

          {/* PROMPT 11 / INT-001 — análise técnica da especificação (sem depender de preços) */}
          <ItemSpecificationBlock itemId={item.id} processId={item.processId} canOperate={canOperate} onApplied={invalidateAll} />

          {/* 1. Pesquisa / fornecedores */}
          <Block title="Pesquisa de preços (fornecedores)">
            {item.suppliers.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem cotações.</p>
            ) : (
              <ul className="space-y-1">
                {item.suppliers.map((s, i) => {
                  const prov = provenanceLabel(s.provenanceKind);
                  const origin = s.researchId ? originByResearch.get(s.researchId) : undefined;
                  return (
                    <li key={`${s.name}-${i}`} className="text-sm text-foreground">
                      <div className="flex justify-between gap-2">
                        <span>{s.name}</span>
                        <span className="font-mono">{brl(s.value)}</span>
                      </div>
                      {/* M8 — proveniência registrada da cotação e o arquivo de origem (promoção da ingestão). */}
                      <p className="text-[11px] text-muted-foreground">
                        <span className={prov.tone === "warn" ? "font-medium text-amber-700 dark:text-amber-300" : prov.tone === "ok" ? "text-green-700 dark:text-green-300" : ""}>
                          {prov.label}
                        </span>
                        {origin ? <> · origem: importação nº {origin.id} ({origin.sourceFileName})</> : s.researchId ? <> · origem: pesquisa {s.researchId}</> : null}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Block>

          {/* 2. Histórico */}
          <Block title="Histórico de contratações">
            {data.history.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem histórico.</p>
            ) : (
              <ul className="space-y-2">
                {data.history.map((h) => (
                  <li key={h.id} className="rounded-md bg-muted p-2 text-xs">
                    <p className="font-medium text-foreground">
                      {h.object} ({h.year})
                    </p>
                    <p className="text-muted-foreground">
                      {h.winningSupplier} · {brl(h.homologatedPrice)} · CATMAT{" "}
                      {h.catmatUsed} · {h.outcome}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Block>

          {/* 3. CATMAT sugerido + alternativas (servidor decide) */}
          <Block title="CATMAT (decisão do servidor)">
            <fieldset disabled={!canOperate} className="contents">
            {/* Classificação sobre o catálogo OFICIAL: o servidor indica a natureza (material/serviço) e o sistema consulta o
                CATMAT/CATSER; só códigos retornados pela fonte viram alternativas confirmáveis. Nada é fabricado. */}
            <div data-testid="catmat-official-search" className="rounded-lg border border-border p-3">
              <p className="text-xs text-muted-foreground">
                Buscar a classificação no catálogo oficial (Compras.gov.br) com a descrição do item. Indique a natureza:
              </p>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Termo de busca (opcional — padrão: descrição do item)"
                className="mt-2 w-full rounded border border-border px-2 py-1 text-xs"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {(["catmat", "catser"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => buscar.mutate({ itemId: item.id, catalogType: t, term: searchTerm.trim() || undefined })}
                    disabled={buscar.isPending}
                    className="rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                  >
                    {buscar.isPending && buscar.variables?.catalogType === t ? "Consultando…" : t === "catmat" ? "Buscar no CATMAT (material)" : "Buscar no CATSER (serviço)"}
                  </button>
                ))}
              </div>
              <div data-testid="catmat-verify-code" className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="Código CATMAT/CATSER"
                  className="w-36 rounded border border-border px-2 py-1 font-mono text-xs"
                />
                {(["catmat", "catser"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => verificar.mutate({ itemId: item.id, catalogType: t, code: verifyCode })}
                    disabled={verificar.isPending || verifyCode.length === 0}
                    className="rounded border border-border px-2 py-1 text-xs text-foreground hover:bg-muted disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                  >
                    {t === "catmat" ? "Verificar código no CATMAT" : "Verificar código no CATSER"}
                  </button>
                ))}
              </div>
              {searchMsg && (
                <p data-testid="catmat-search-result" role="status" className={`mt-2 text-xs ${searchMsg.tone === "warn" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
                  {searchMsg.text}
                </p>
              )}
            </div>
            {/* Justificativa humana — OBRIGATÓRIA para rejeitar / substituir / sem correspondência segura
                (o domínio exige; confirmar dispensa). */}
            <div className="mt-3">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Justificativa (obrigatória para rejeitar/substituir/sem correspondência)
              </label>
              <textarea
                value={justification}
                onChange={(e) => setJustification(e.target.value)}
                rows={2}
                placeholder="Fundamente a decisão do servidor…"
                className="w-full rounded border border-border px-2 py-1 text-xs"
              />
            </div>

            <p data-testid="catmat-current-decision" className="mt-2 text-xs font-medium text-foreground">
              {currentDecisionText(currentDecision, !decisionsQuery.isLoading)}
            </p>
            {/* Candidatos: busca atual / código verificado (confirmáveis) × anteriores (só consulta). Decisão vigente: ledger, acima. */}
            {(() => {
              const current = data.catmat.filter((c) => !isPastSuggestion(c.state));
              const previous = data.catmat.filter((c) => isPastSuggestion(c.state));
              const renderCandidate = (c: (typeof data.catmat)[number], past: boolean) => (
                  <li
                    key={c.id}
                    data-testid={past ? "catmat-candidate-past" : "catmat-candidate-current"}
                    className={`rounded-md border border-border p-2 text-xs ${past ? "opacity-80" : ""}`}
                  >
                    <p data-testid="catmat-candidate-state" className={`mb-1 text-[11px] font-medium ${past ? "text-muted-foreground" : "text-foreground"}`}>
                      {SUGGESTION_STATE_LABEL[c.state]}
                      {currentDecision && (currentDecision.decision === "confirmado" || currentDecision.decision === "substituido") && currentDecision.catmatCode === c.catmatCode
                        ? " · decisão vigente (ledger)" : ""}
                    </p>
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-foreground">
                        {c.state === "busca_atual" ? `#${c.rank + 1} ` : ""}{c.catmatCode}
                      </span>
                      <span className="text-muted-foreground">
                        similaridade textual {Math.round(c.score * 100)}%
                      </span>
                    </div>
                    <p className="text-muted-foreground">{c.catmatDescription}</p>
                    {(why[c.id]?.matched.length ?? 0) > 0 && (
                      <p data-testid="catmat-candidate-matched-terms" className="text-[11px] text-muted-foreground">
                        Termos do objeto em comum: {why[c.id].matched.join(", ")}
                      </p>
                    )}
                    {(why[c.id]?.missing.length ?? 0) > 0 && (
                      <p data-testid="catmat-candidate-missing-terms" className="text-[11px] text-amber-700 dark:text-amber-300">
                        Não consta da descrição oficial: {why[c.id].missing.join(", ")} — avalie se o código atende ao objeto.
                      </p>
                    )}
                    {why[c.id]?.activityMatch === false && (
                      <p data-testid="catmat-candidate-activity-mismatch" className="text-[11px] text-amber-700 dark:text-amber-300">
                        A atividade principal desta descrição oficial é outra; o código apenas menciona o objeto.
                      </p>
                    )}
                    <p data-testid="catmat-candidate-provenance" className={`mt-0.5 ${c.verified ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>
                      {c.verified
                        ? `Verificado no catálogo oficial ${c.catalogType === "catser" ? "CATSER" : "CATMAT"}${c.retrievedAt ? ` · consultado em ${new Date(c.retrievedAt).toLocaleDateString("pt-BR")}` : ""} — ${past ? "verificação não é recomendação atual" : "ainda não é decisão"}`
                        : `Sem proveniência verificável (${c.verificationNote ?? "não consta de consulta oficial"}) — não pode ser confirmado`}
                    </p>
                    {(() => {
                      const gate = confirmGate({
                        candidateCode: c.catmatCode, current: currentDecision, currentLoaded: !decisionsQuery.isLoading,
                        thresholdConfigured: thresholdQuery.data?.configured, pending: decidirCATMAT.isPending,
                        verified: c.verified, verificationNote: c.verificationNote, state: c.state,
                      });
                      return (<>
                    {gate.note && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">{gate.note}</p>}
                    {gate.reason && <p role="status" className="mt-1 text-[11px] text-muted-foreground">{gate.reason}</p>}
                    {!past && <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          decide({
                            decision: "confirmado",
                            suggestionId: c.id,
                            catmatCode: c.catmatCode,
                            catmatDescription: c.catmatDescription,
                          })
                        }
                        disabled={!gate.enabled}
                        title={gate.reason ?? undefined}
                        className="rounded bg-green-600 px-2 py-1 text-xs text-white hover:bg-green-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                      >
                        {gate.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => decide({ decision: "rejeitado", suggestionId: c.id })}
                        disabled={decidirCATMAT.isPending || justificationMissing}
                        title={justificationMissing ? "Informe a justificativa para rejeitar" : undefined}
                        className="rounded border border-red-300 px-2 py-1 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                      >
                        Rejeitar
                      </button>
                    </div>}
                      </>);
                    })()}
                  </li>
              );
              return (<>
                {current.length > 0 && (
                  <ul className="mt-3 space-y-2">{current.map((c) => renderCandidate(c, false))}</ul>
                )}
                {previous.length > 0 && (
                  <details data-testid="catmat-previous-suggestions" className="mt-3 rounded-md border border-dashed border-border p-2">
                    <summary className="cursor-pointer text-xs text-muted-foreground">
                      Sugestões anteriores ({previous.length}) — não pertencem à busca mais recente; não podem ser confirmadas
                    </summary>
                    <ul className="mt-2 space-y-2">{previous.map((c) => renderCandidate(c, true))}</ul>
                  </details>
                )}
              </>);
            })()}

            {/* Substituição manual (decisão governada = substituido) — código explícito do servidor */}
            <div className="mt-3 rounded-md border border-border p-2">
              <p className="mb-1 text-xs font-medium text-muted-foreground">
                Substituir por código manual
              </p>
              <p className="mb-1 text-[11px] text-muted-foreground">
                Código declarado pelo servidor, com justificativa e responsabilidade registradas. Só aparece como verificado se o
                mesmo código constar de uma consulta oficial deste item.
              </p>
              <div className="flex flex-col gap-1">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="Código CATMAT/CATSER"
                  className="rounded border border-border px-2 py-1 font-mono text-xs"
                />
                <input
                  type="text"
                  value={manualDesc}
                  onChange={(e) => setManualDesc(e.target.value)}
                  placeholder="Descrição (opcional)"
                  className="rounded border border-border px-2 py-1 text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      decide({
                        decision: "substituido",
                        catmatCode: manualCode.trim(),
                        catmatDescription: manualDesc.trim() || undefined,
                      })
                    }
                    disabled={decidirCATMAT.isPending || manualCode.trim().length === 0 || justificationMissing}
                    title={justificationMissing ? "Informe a justificativa para substituir" : undefined}
                    className="rounded bg-indigo-600 px-2 py-1 text-xs text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                  >
                    Substituir
                  </button>
                  <button
                    type="button"
                    onClick={() => decide({ decision: "sem_correspondencia_segura" })}
                    disabled={decidirCATMAT.isPending || justificationMissing}
                    title={justificationMissing ? "Informe a justificativa" : undefined}
                    className="rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
                  >
                    Sem correspondência segura
                  </button>
                </div>
              </div>
            </div>

            {decisionMsg && (
              <p
                className={`mt-2 text-xs ${
                  thresholdBlocked ? "text-orange-700 dark:text-orange-300" : "text-muted-foreground"
                }`}
              >
                {decisionMsg}
              </p>
            )}
            </fieldset>
          </Block>

          {/* 4. Especificações */}
          <Block title="Especificações">
            {item.specifications.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem especificações.</p>
            ) : (
              <ul className="list-disc pl-4 text-sm text-foreground">
                {item.specifications.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            )}
          </Block>

          {/* 5. Alertas / riscos (com severity) */}
          <Block title="Alertas e riscos">
            {data.risks.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem riscos identificados.</p>
            ) : (
              <ul className="space-y-2">
                {data.risks.map((r) => (
                  <li key={r.id} className="rounded-md bg-muted p-2 text-xs">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-medium text-foreground">{riskTypeLabel(r.type)}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          SEVERITY_CLASSES[r.severity] ??
                          "bg-muted text-muted-foreground"
                        }`}
                      >
                        {severityLabel(r.severity)}
                      </span>
                    </div>
                    <p className="text-muted-foreground">{r.description}</p>
                    <p className="mt-0.5 italic text-muted-foreground">{r.explanation}</p>
                  </li>
                ))}
              </ul>
            )}
          </Block>

          {/* 6. Cláusulas (derivadas das especificações) */}
          <Block title="Cláusulas sugeridas">
            {item.specifications.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma cláusula sugerida.</p>
            ) : (
              <ul className="space-y-1 text-sm text-foreground">
                {item.specifications.map((s, i) => (
                  <li key={i} className="rounded bg-muted px-2 py-1">
                    {s}
                  </li>
                ))}
              </ul>
            )}
          </Block>

          {/* 7. Justificativas / recomendações textuais do item */}
          <Block title="Justificativas">
            {item.recommendations.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem justificativas.</p>
            ) : (
              <ul className="list-disc pl-4 text-sm text-foreground">
                {item.recommendations.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
          </Block>

          {/* 8. Knowledge graph */}
          <Block title="Relações do item">
            <p className="text-sm text-muted-foreground">
              {data.graphNodeIds.length} nó(s) conectados a este item.
            </p>
          </Block>

          {/* 9. Recomendações (reasoning + explainability + provenance + confidence) */}
          <Block title="Recomendações do sistema">
            {data.recommendations.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sem recomendações.</p>
            ) : (
              <ul className="space-y-3">
                {data.recommendations.map((r) => (
                  <li
                    key={r.id}
                    className="rounded-lg border border-border p-3 text-xs"
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-medium text-foreground">
                        {r.type}
                      </span>
                      <span className="rounded-full bg-blue-50 dark:bg-blue-950 px-2 py-0.5 text-blue-700 dark:text-blue-300">
                        {r.type === "catmat" ? "similaridade textual" : "confiança"} {Math.round(r.confidence * 100)}%
                      </span>
                    </div>
                    <p className="text-foreground">{r.summary}</p>
                    <p className="mt-1 text-muted-foreground">
                      <strong>{RECOMMENDATION_LABELS.reasoning}:</strong> {r.reasoning}
                    </p>
                    <p className="mt-0.5 text-muted-foreground">
                      <strong>{RECOMMENDATION_LABELS.explainability}:</strong> {r.explainability}
                    </p>
                    <p className="mt-0.5 text-muted-foreground">
                      <strong>Proveniência:</strong> {r.provenance}
                    </p>
                    {r.accepted !== null && (
                      <p className="mt-1 text-muted-foreground">
                        {r.accepted ? "Aceita" : "Rejeitada"}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Block>

          {/* Ação final: aprovar item — R9 / SEM-054: o servidor recusa fonte não vigente; a UI mostra o
              motivo, a referência canônica que a aprovação confirmaria e as cotações fora da curva. */}
          <div className="space-y-3 px-5 py-4">
            {governance && (
              <div className="rounded-md border border-border p-3 text-xs" data-testid="approval-impact">
                {governance.validQuoteCount === 0 ? (
                  <p className="text-muted-foreground" data-testid="approval-no-price">
                    Sem cotações: aprovar registra a análise técnica do item. Não há preço de referência — a estimativa fica
                    indisponível até a pesquisa de preços (nunca R$ 0,00).
                  </p>
                ) : (<>
                <p className="text-muted-foreground">
                  {referenceBlocked
                    ? (item.status === "aprovado" ? "Média operacional (fonte fictícia) — suspensa como preço de referência" : "Média operacional (fonte fictícia) — ao aprovar, NÃO vira preço de referência oficial")
                    : fictitious > 0
                      ? (item.status === "aprovado" ? "Valor demonstrativo em uso como referência (homologação sintética autorizada)" : "Valor demonstrativo (homologação sintética autorizada) — ao aprovar, vira a referência do item")
                      : (item.status === "aprovado" ? "Preço de referência canônico vigente" : "Ao aprovar, o preço de referência canônico será")}
                </p>
                <p className="font-mono text-sm font-semibold text-foreground">
                  {formatCentsBRL(governance.referencePriceCents)}
                </p>
                <p className="text-muted-foreground">
                  Média de {quoteCountText(governance.validQuoteCount, fictitious)}.
                </p>
                </>)}
                {fictitious > 0 && (
                  <p role="status" data-testid="fictitious-quotes-warning" className="mt-2 rounded border border-amber-400 p-2 text-amber-800 dark:border-amber-700 dark:text-amber-300">
                    {referenceBlocked
                      ? `Esta média inclui ${fictitious} cotação(ões) identificada(s) como fictícia(s), que não constitui(em) pesquisa de preços oficial. A aprovação operacional continua disponível, mas o preço fica suspenso na referência da contratação e nos documentos oficiais até que cotações reais substituam as fictícias.`
                      : `Esta média inclui ${fictitious} cotação(ões) de fonte fictícia: valores demonstrativos permitidos só nesta organização de homologação sintética — não constituem pesquisa de preços oficial.`}
                  </p>
                )}
                {outliers.length > 0 ? (
                  <div className="mt-2 text-orange-700 dark:text-orange-300">
                    <p className="font-medium">{outliers.length} cotação(ões) fora da curva (&gt;50% da média) — compõem esta média:</p>
                    <ul className="list-disc pl-4">
                      {outliers.map((o) => <li key={o}>{o}</li>)}
                    </ul>
                  </div>
                ) : governance.validQuoteCount > 0 ? (
                  <p className="mt-2 text-muted-foreground">Nenhuma cotação fora da curva.</p>
                ) : null}
              </div>
            )}
            {approve.block && (
              <div role="status" className="rounded-md border border-amber-400 p-3 text-xs text-amber-800 dark:border-amber-700 dark:text-amber-300">
                <p className="font-medium">Aprovação bloqueada</p>
                <p>{approve.block.reason}</p>
                {governance?.sourceStateReason && governance.sourceState === "source_changed" && (
                  <p className="mt-1 text-muted-foreground">{governance.sourceStateReason}</p>
                )}
                {canOperate && governance?.sourceState === "source_changed" && !confirmingSourceUpdate && (
                  <button
                    type="button"
                    onClick={() => setConfirmingSourceUpdate(true)}
                    className="mt-2 rounded-md border border-amber-400 px-3 py-1 font-medium hover:bg-amber-50 dark:hover:bg-amber-950"
                  >
                    Revisar cotações atualizadas
                  </button>
                )}
              </div>
            )}
            {confirmingSourceUpdate && governance?.sourceState === "source_changed" && (
              <ItemSourceUpdateConfirm
                itemId={item.id}
                onClose={() => setConfirmingSourceUpdate(false)}
                onApplied={invalidateAll}
              />
            )}
            {approveItem.error && (
              <p role="alert" className="text-xs text-destructive">
                {domainErrorMessage(approveItem.error.message, "Não foi possível aprovar o item.")}
              </p>
            )}
            {canOperate && (
            <button
              type="button"
              onClick={() => approveItem.mutate({ itemId: item.id })}
              disabled={approve.disabled}
              title={approve.block?.reason}
              className="w-full rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
            >
              {approve.label}
            </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
