import { identityFieldIssues, type IdentityField } from "@shared/institutionalIdentityRules";

/** MINUTA-REUSE-01 (B) — orientação junto do campo. Valor antigo inválido é explicado como pendência; valor novo inválido, como correção necessária. */
export default function IdentityFieldHint({ id, field, value, saved }: { id: string; field: IdentityField; value: string; saved?: string | null }) {
  const [issue] = identityFieldIssues({ [field]: value });
  if (!issue) return <p id={id} className="sr-only">{field === "cnpj" ? "Catorze dígitos." : "Endereço completo, começando por https://."}</p>;
  const legacy = value.trim() === (saved ?? "").trim();
  return (
    <p id={id} data-identity-issue={legacy ? "cadastro" : "novo"} className={`text-xs ${legacy ? "text-amber-700 dark:text-amber-300" : "text-destructive"}`}>
      {issue.message}{legacy ? " Este valor já estava no cadastro: os demais campos podem ser salvos, mas documentos que o usam só são emitidos depois da correção." : ""}
    </p>
  );
}
