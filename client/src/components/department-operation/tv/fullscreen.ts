/**
 * Tela cheia do Modo TV. O pedido precisa sair do próprio clique; por isso ocorre antes da navegação. Navegador que recusa ou não
 * oferece tela cheia abre o painel do mesmo jeito.
 */
export function enterTvMode(navigate: () => void): void {
  requestTvFullscreen();
  navigate();
}

export function requestTvFullscreen(): void {
  try {
    void document.documentElement.requestFullscreen?.()?.catch(() => undefined);
  } catch { /* sem suporte */ }
}

export function leaveTvFullscreen(): void {
  try {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  } catch { /* sem suporte */ }
}
