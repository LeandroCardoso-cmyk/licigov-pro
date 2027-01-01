import { useEffect, useState } from "react";

/** Valor estabilizado: só muda depois de `delayMs` sem novas alterações (busca enquanto digita). */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [stable, setStable] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setStable(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return stable;
}
