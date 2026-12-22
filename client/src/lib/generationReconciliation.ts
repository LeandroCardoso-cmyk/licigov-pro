/**
 * OPERATIONAL-READINESS-02 (C5) — ciclo mutação → persistência → invalidação → atualização documental.
 *
 * Nas rodadas R04/R05 o botão de geração voltava a ficar disponível antes de as consultas refletirem a nova versão: os `onSuccess`
 * disparavam `invalidate()` sem devolver a promessa, e o TanStack Query só mantém a mutação PENDENTE enquanto aguarda a promessa
 * devolvida pelo `onSuccess`. Devolver esta promessa mantém o botão indisponível até a reconciliação terminar.
 *
 * `allSettled`: falha de uma releitura não transforma a geração (já persistida) em erro. Isto é só apresentação: a garantia contra
 * geração duplicada continua sendo a idempotência do backend (chave por tentativa lógica + CAS do conteúdo).
 */
export function awaitReconciliation(pending: ReadonlyArray<Promise<unknown> | undefined | null>): Promise<void> {
  return Promise.allSettled(pending.filter((p): p is Promise<unknown> => !!p)).then(() => undefined);
}
