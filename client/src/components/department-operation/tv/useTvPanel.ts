import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { SESSION_SCOPED_STORAGE_KEYS } from "@/_core/sessionState";
import { trpc } from "@/lib/trpc";
import { errorCode, INITIAL_TV_STATE, nextDelay, tvReducer } from "./tvState";

const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Na pausa a tela congela, mas o acesso continua sendo reconferido: revogação e sessão encerrada valem no mesmo intervalo.
 *
 * Leitura periódica do Modo TV. A resposta fica SÓ no estado deste componente: não entra no cache de consultas nem em storage, então
 * sair da tela, bloquear ou expirar não deixa cópia. Nenhuma chamada renova ou prolonga a sessão.
 */
export function useTvPanel(paused: boolean) {
  const utils = trpc.useUtils();
  const [state, dispatch] = useReducer(tvReducer, INITIAL_TV_STATE);
  const [nonce, setNonce] = useState(0);
  const request = useRef(0);
  const client = useRef(utils.client);
  client.current = utils.client;

  const frozen = useRef(paused);
  frozen.current = paused;

  const load = useCallback(async (force = false) => {
    const id = ++request.current;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const panel = await client.current.departmentOperation.tvPanel.query(undefined, { signal: controller.signal });
      if (id === request.current) dispatch({ type: "ok", panel, at: Date.now(), frozen: frozen.current && !force });
    } catch (error) {
      if (id === request.current) dispatch({ type: "error", code: errorCode(error) });
    } finally {
      clearTimeout(timer);
      if (id === request.current) setNonce((n) => n + 1);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { request.current++; };
  }, [load]);

  // Agenda a próxima leitura só depois que a anterior termina (nunca há duas em paralelo por temporizador).
  useEffect(() => {
    if (nonce === 0 || state.blocked) return;
    const t = setTimeout(() => void load(), nextDelay(state.failures));
    return () => clearTimeout(t);
  }, [nonce, state.blocked, state.failures, load]);

  useEffect(() => {
    const t = setInterval(() => dispatch({ type: "tick", at: Date.now() }), 5_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const keys: readonly string[] = SESSION_SCOPED_STORAGE_KEYS;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && !keys.includes(e.key)) return;
      if (e.key === "navigationHistory") return;
      dispatch({ type: "context" });
      void load();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      dispatch({ type: "tick", at: Date.now() });
      void load();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("online", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("online", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const restart = useCallback(() => { dispatch({ type: "restart" }); void load(); }, [load]);
  return { state, reload: load, restart };
}
