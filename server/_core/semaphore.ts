/**
 * Semáforo FIFO simples para limitar trabalhos simultâneos no processo (OCR, parse isolado de planilhas).
 * Extraído de `providers/ocr/tesseractOcrAdapter.ts` (PROMPT 11.6) para reutilização — sem dependências.
 */
export class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async acquire(): Promise<() => void> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    let released = false;
    return () => {
      if (released) return; // liberação idempotente
      released = true;
      this.active--;
      this.waiters.shift()?.();
    };
  }

  /** Observabilidade/testes: trabalhos em execução e na fila. */
  get stats(): { active: number; waiting: number; max: number } {
    return { active: this.active, waiting: this.waiters.length, max: this.max };
  }
}
