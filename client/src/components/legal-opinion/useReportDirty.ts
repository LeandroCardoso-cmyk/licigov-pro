import { useEffect } from "react";

/** Informa à tela que há texto digitado e ainda não salvo. Nenhuma chamada ao servidor nem à IA. */
export function useReportDirty(dirty: boolean, onDirtyChange?: (dirty: boolean) => void): void {
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
}
