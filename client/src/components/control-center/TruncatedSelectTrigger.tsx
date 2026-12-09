/**
 * ADMIN-UX-02 (UX-12 / UX-15) — causa raiz comum: o `SelectTrigger` compartilhado é `w-fit whitespace-nowrap` e o
 * valor selecionado não trunca (o `line-clamp` do componente é anulado pelo `display:flex` do valor). Com opções longas
 * ("Nº 3 — título extenso (R$ …)") o gatilho crescia além da coluna e invadia o campo ao lado.
 *
 * Correção LOCAL (não altera o componente compartilhado, usado em ~60 telas): gatilho ocupa a coluna (`w-full min-w-0`),
 * o valor é envolvido num bloco com reticências e o texto completo fica acessível no `title` e na lista aberta, cuja
 * largura é limitada à viewport (as opções quebram linha em vez de vazar).
 */
import React from "react";
import { SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export function TruncatedSelectTrigger({
  fullText,
  placeholder,
  id,
  className,
  testId,
}: {
  /** Texto completo da opção selecionada (tooltip nativo / leitores de tela). */
  fullText?: string;
  placeholder?: string;
  id?: string;
  className?: string;
  testId?: string;
}) {
  return (
    <SelectTrigger id={id} title={fullText || undefined} className={cn("w-full min-w-0", className)} data-testid={testId}>
      <span className="block min-w-0 flex-1 truncate text-left">
        <SelectValue placeholder={placeholder} />
      </span>
    </SelectTrigger>
  );
}

/** Lista aberta com largura limitada à viewport; opções longas quebram linha. */
export function BoundedSelectContent({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <SelectContent className={cn("max-w-[min(36rem,calc(100vw-2rem))] [&_[data-slot=select-item]]:whitespace-normal [&_[data-slot=select-item]]:break-words", className)}>
      {children}
    </SelectContent>
  );
}
