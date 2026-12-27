import React from "react";
import { HelpCircle } from "lucide-react";
import { PageShell } from "@/components/ui/PageHeader";
import TirarDuvidasHome from "@/components/tirar-duvidas/TirarDuvidasHome";

/**
 * Página do Tira Dúvidas: conversa contínua sobre o domínio de consulta institucional.
 */
export default function TirarDuvidas() {
  return (
    <PageShell
      icon={HelpCircle}
      breadcrumbs={[{ label: "Tirar Dúvidas" }]}
      title="Tirar Dúvidas"
      description="Converse sobre licitações e contratos, com respostas apoiadas na legislação, nos Tribunais de Contas e nas normas do seu município."
      showBack
    >
      <TirarDuvidasHome />
    </PageShell>
  );
}
