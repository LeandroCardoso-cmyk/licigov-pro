import React from "react";
import { useLocation } from "wouter";
import { useTheme } from "@/contexts/ThemeContext";
import { leaveTvFullscreen, requestTvFullscreen } from "@/components/department-operation/tv/fullscreen";
import { isStale, type TvBlock } from "@/components/department-operation/tv/tvState";
import { nextView, ROTATION_MS, TV_VIEW_LABELS, TV_VIEWS, tvDate, tvLongDate, tvTime, type TvViewMode } from "@/components/department-operation/tv/tvView";
import { useTvPanel } from "@/components/department-operation/tv/useTvPanel";
import TvBoard from "@/components/department-operation/tv/TvBoard";
import "@/components/department-operation/tv/tv.css";

/**
 * Modo TV — Painel Operacional em tela cheia, fora do shell: sem menu, formulário ou ação que altere dados. Só lê
 * `departmentOperation.tvPanel`, que já devolve a lista mínima de campos. Os controles mudam apenas a exibição.
 */
const BLOCK_TEXT: Record<TvBlock, { title: string; text: string }> = {
  session: { title: "Sessão encerrada", text: "A agenda foi retirada da tela. Entre novamente para voltar a exibir o painel." },
  access: { title: "Acesso não autorizado", text: "Esta conta não tem vínculo ativo com o órgão. A agenda foi retirada da tela." },
  organization: { title: "Selecione o órgão", text: "Esta conta tem acesso a mais de um ambiente. Escolha o órgão no menu e abra o Modo TV de novo." },
  context: { title: "Usuário ou órgão alterado", text: "A sessão mudou neste navegador. A agenda anterior foi retirada da tela." },
};
const EXIT_PATH = "/centro-operacoes?aba=calendario";

const prefersReducedMotion = (): boolean => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

export default function ModoTV() {
  const [, navigate] = useLocation();
  const { toggleTheme, resolvedTheme } = useTheme();
  const [view, setView] = React.useState<TvViewMode>("semana");
  const [rotate, setRotate] = React.useState(() => !prefersReducedMotion());
  const [paused, setPaused] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const { state, reload, restart } = useTvPanel(paused);
  const { panel, blocked } = state;

  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);

  React.useEffect(() => {
    if (!rotate || paused || !panel) return;
    const t = setTimeout(() => setView(nextView), ROTATION_MS);
    return () => clearTimeout(t);
  }, [rotate, paused, view, Boolean(panel)]);

  const leaveTo = React.useCallback((path: string) => { leaveTvFullscreen(); navigate(path); }, [navigate]);
  const exit = React.useCallback(() => leaveTo(EXIT_PATH), [leaveTo]);

  // Esc: em tela cheia o navegador só encerra a tela cheia (sem entregar a tecla); sair dela também sai do Modo TV.
  React.useEffect(() => {
    let wasFullscreen = Boolean(document.fullscreenElement);
    const onFullscreen = () => {
      const active = Boolean(document.fullscreenElement);
      if (wasFullscreen && !active) exit();
      wasFullscreen = active;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement) exit();
    };
    document.addEventListener("fullscreenchange", onFullscreen);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      window.removeEventListener("keydown", onKey);
    };
  }, [exit]);

  // Relógio pelo servidor: aparelho com hora errada não desloca a agenda.
  const offset = React.useRef(0);
  const lastGenerated = React.useRef<string | null>(null);
  if (panel && state.lastOkAt !== null && lastGenerated.current !== panel.generatedAt) {
    lastGenerated.current = panel.generatedAt;
    offset.current = Date.parse(panel.generatedAt) - state.lastOkAt;
  }
  const timeZone = panel?.timeZone ?? "America/Sao_Paulo";
  const clock = now + offset.current;
  const today = tvDate(clock, timeZone);

  // Virada do dia: contadores e janela vêm do servidor.
  const panelDay = panel?.today;
  React.useEffect(() => {
    if (panelDay && panelDay !== today && !paused) void reload();
  }, [today]);

  const stale = isStale(state, now);

  return (
    <main className="tv-root" aria-label="Modo TV, Painel Operacional">
      <header className="tv-header">
        <div>
          <h1>Painel Operacional</h1>
          <p>{panel?.organizationName || "Departamento de Licitações"}</p>
        </div>
        <div className="tv-clock">
          <strong>{tvTime(clock, timeZone)}</strong>
          <p>{tvLongDate(clock, timeZone)} · horário de Brasília</p>
        </div>
      </header>

      {stale && state.lastOkAt !== null && <p role="status" className="tv-alert">Dados desatualizados. Última atualização às {tvTime(state.lastOkAt + offset.current, timeZone)}.</p>}
      {panel?.incomplete && <p role="status" className="tv-alert">Agenda incompleta: parte das fontes não pôde ser lida. Confira no Centro de Operações.</p>}

      {blocked ? (
        <div role="alert" className="tv-message">
          <h2>{BLOCK_TEXT[blocked].title}</h2>
          <p>{BLOCK_TEXT[blocked].text}</p>
          {blocked === "session" ? <button type="button" onClick={() => leaveTo("/login?returnTo=%2Fcentro-operacoes%2Ftv")}>Entrar</button>
            : blocked === "organization" ? <button type="button" onClick={() => leaveTo("/dashboard")}>Escolher órgão</button>
              : <button type="button" onClick={restart}>Tentar novamente</button>}
        </div>
      ) : panel ? <TvBoard panel={panel} today={today} view={view} /> : state.expired ? (
        <div role="alert" className="tv-message">
          <h2>Agenda retirada da tela</h2>
          <p>O servidor não responde há mais de 10 minutos. Novas tentativas continuam.</p>
          <button type="button" onClick={() => { setPaused(false); void reload(true); }}>Atualizar agora</button>
        </div>
      ) : state.failures > 0 ? (
        <div role="alert" className="tv-message">
          <h2>Não foi possível carregar a agenda</h2>
          <p>Uma nova tentativa será feita em instantes.</p>
          <button type="button" onClick={() => void reload(true)}>Tentar agora</button>
        </div>
      ) : <div role="status" className="tv-message"><p>Carregando a agenda…</p></div>}

      <footer className="tv-footer">
        <p>
          {panel && state.lastOkAt !== null && !stale ? `Atualizado às ${tvTime(state.lastOkAt + offset.current, timeZone)}` : "Somente leitura"}
          {paused ? " · Pausado" : ""}
          {panel?.elevatedSession ? " · Conta com permissão de edição: para deixar na TV, use uma conta de Visualizador" : ""}
        </p>
        <div className="tv-controls" role="group" aria-label="Controles de exibição">
          {TV_VIEWS.map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{TV_VIEW_LABELS[v]}</button>)}
          <button type="button" aria-pressed={rotate} onClick={() => setRotate((r) => !r)}>Alternar visões</button>
          <button type="button" aria-pressed={paused} onClick={() => { if (paused) void reload(true); setPaused((p) => !p); }}>{paused ? "Retomar" : "Pausar"}</button>
          <button type="button" onClick={toggleTheme}>Tema {resolvedTheme === "dark" ? "claro" : "escuro"}</button>
          <button type="button" onClick={requestTvFullscreen}>Tela cheia</button>
          <button type="button" onClick={exit}>Sair (Esc)</button>
        </div>
      </footer>
    </main>
  );
}
