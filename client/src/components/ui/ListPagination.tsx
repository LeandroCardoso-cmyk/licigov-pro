import React from "react";
import { Button } from "./button";

export interface ListPaginationProps {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  /** Nome do conjunto para leitores de tela (ex.: "processos"). */
  label: string;
  disabled?: boolean;
  onPage: (page: number) => void;
}

/** Paginação de listas vindas do servidor: intervalo exibido, total e navegação. Some quando há uma página só. */
export function ListPagination({ page, pageCount, pageSize, total, label, disabled = false, onPage }: ListPaginationProps) {
  if (total === 0) return null;
  const first = (page - 1) * pageSize + 1;
  return (
    <nav aria-label={`Paginação de ${label}`} className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <p className="tabular-nums">{first} a {Math.min(total, page * pageSize)} de {total}</p>
      {pageCount > 1 && (
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>Anterior</Button>
          <span className="tabular-nums" aria-live="polite">Página {page} de {pageCount}</span>
          <Button type="button" size="sm" variant="outline" disabled={disabled || page >= pageCount} onClick={() => onPage(page + 1)}>Próxima</Button>
        </div>
      )}
    </nav>
  );
}
