/**
 * Modo TV — contrato do payload (LISTA FECHADA de campos). Compartilhado entre servidor e tela.
 *
 * Tudo o que chega à TV está aqui. Título livre, objeto, contratado, responsável, observação, documento, minuta, parecer e
 * identificador interno não têm campo neste contrato, de propósito.
 */
import type { AgendaCategory } from "./operationalAgenda";

export interface TvItem {
  /** Posição no payload (só para renderização; não é identificador do sistema). */
  readonly key: string;
  readonly eventType: string;
  readonly category: AgendaCategory;
  /** Número administrativo validado (processo ou contrato), ou null. */
  readonly number: string | null;
  readonly date: string;
  readonly endDate: string;
  readonly time: string;
}

export interface TvPanel {
  readonly organizationName: string;
  /** Impressão opaca de usuário + órgão: a tela bloqueia se mudar sem recarregar. */
  readonly scope: string;
  readonly generatedAt: string;
  readonly today: string;
  readonly timeZone: string;
  /** Sessão com papel acima de Visualizador (a tela recomenda conta própria para a TV). */
  readonly elevatedSession: boolean;
  /** Alguma fonte não pôde ser lida ou o volume passou do limite: a tela avisa que a agenda está incompleta. */
  readonly incomplete: boolean;
  readonly counters: { readonly today: number; readonly sessions7d: number; readonly expirations30d: number };
  readonly items: readonly TvItem[];
}
