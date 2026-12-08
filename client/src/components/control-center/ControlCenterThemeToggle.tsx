/**
 * ADMIN-UX-01 (UX-01) — botão visível de tema claro/escuro do Control Center. Reutiliza o ThemeProvider ÚNICO do
 * produto (`useTheme().toggleTheme`): mesma regra do atalho Ctrl/Cmd + Shift + D, mesma persistência em localStorage
 * e mesmo suporte ao tema do sistema (enquanto ninguém escolhe, vale o do sistema). Nenhum estado de aparência novo.
 */
import React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { themeToggleCopy } from "./adminUx";

export function ControlCenterThemeToggle({ variant, className }: { variant: "sidebar" | "compact"; className?: string }) {
  const { resolvedTheme, toggleTheme } = useTheme();
  const copy = themeToggleCopy(resolvedTheme);
  const Icon = resolvedTheme === "dark" ? Sun : Moon;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={toggleTheme}
          aria-label={copy.ariaLabel}
          data-testid="control-center-theme-toggle"
          data-theme-current={resolvedTheme}
          className={cn(
            variant === "sidebar" && "w-full justify-start text-slate-300 hover:bg-slate-800 hover:text-slate-50",
            className,
          )}
        >
          <Icon className={cn("h-4 w-4", variant === "sidebar" && "mr-2")} aria-hidden="true" />
          {variant === "sidebar" && <span>{copy.label}</span>}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={variant === "sidebar" ? "right" : "bottom"}>{copy.tooltip}</TooltipContent>
    </Tooltip>
  );
}
