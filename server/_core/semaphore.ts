/**
 * Semáforo FIFO por processo (concorrência máxima). Extraído do adapter de OCR para reuso (PROMPT 11.6 —
 * leitura isolada de planilhas). Ao liberar, a vaga é ENTREGUE diretamente ao próximo da fila (sem janela
 * em que um `acquire()` síncrono "fure a fila" e ultrapasse `max`). `release` é idempotente.
 */
export class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.max) this.active++;
    else await new Promise<void>((resolve) => this.waiters.push(resolve)); // a vaga chega transferida
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) next(); // transfere a vaga: `active` permanece igual
      else this.active--;
    };
  }

  get stats(): { active: number; waiting: number; max: number } {
    return { active: this.active, waiting: this.waiters.length, max: this.max };
  }
}
