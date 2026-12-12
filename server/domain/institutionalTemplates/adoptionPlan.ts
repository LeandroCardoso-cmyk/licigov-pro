/**
 * DOC-MODELS §7 — plano de ADOÇÃO dos modelos da plataforma por um órgão (setup inicial assistido, preparação em lote, atualização que
 * preserva customizações). Domínio PURO e somente leitura: não cria, não aprova, não publica, não vincula.
 *
 * Para cada pacote PUBLICÁVEL da plataforma (candidatos nunca entram), cruza com os modelos do órgão que o adotaram (derivados do pacote,
 * lineage PLATFORM_PACKAGE, ou registrados com o mesmo templateKey) e classifica:
 *  - NOT_ADOPTED       ⇒ ação DERIVE (rascunho idempotente, pelo fluxo de derivação existente);
 *  - ADOPTED_CURRENT   ⇒ nada a fazer;
 *  - UPDATE_AVAILABLE  ⇒ há versão mais nova do pacote. A atualização é um RASCUNHO NA MESMA IDENTIDADE do órgão (fusão de 3 vias:
 *    base = pacote adotado, órgão = revisão atual, plataforma = pacote novo — `TemplateUpdateService`). Sem customização ⇒
 *    DERIVE_UPDATE_DRAFT (o lote pode preparar); com customização ⇒ REVIEW_UPDATE (prévia individual; conflitos são decisão humana).
 */

export interface PlatformPackageView {
  readonly modelKey: string; readonly displayName: string; readonly documentKind: string; readonly slug: string;
  readonly version: string; readonly semanticHash: string; readonly declaredScope: Readonly<Record<string, string>>;
  readonly legalReviewStatus: string;
}

export interface AdoptedModelView {
  readonly identityId: string; readonly slug: string; readonly modelKey: string;
  /** Versão do pacote adotado (lineage/procedência); `null` = não determinável. */
  readonly adoptedVersion: string | null;
  /** Hash semântico do pacote na versão adotada, quando o pacote dessa versão ainda existe no servidor. */
  readonly adoptedPackageSemanticHash: string | null;
  readonly latestRevision: { readonly id: string; readonly revision: number; readonly status: string; readonly semanticHash: string } | null;
  readonly activelyBound: boolean;
}

export type AdoptionState = "NOT_ADOPTED" | "ADOPTED_CURRENT" | "UPDATE_AVAILABLE";
export type AdoptionAction = "DERIVE" | "NONE" | "DERIVE_UPDATE_DRAFT" | "REVIEW_UPDATE";
export type Customization = "NOT_CUSTOMIZED" | "CUSTOMIZED" | "UNKNOWN";

export interface AdoptionPlanItem {
  readonly package: PlatformPackageView;
  readonly state: AdoptionState;
  readonly action: AdoptionAction;
  readonly adopted: readonly (AdoptedModelView & { readonly customization: Customization })[];
  readonly notes: readonly string[];
}

export function customizationOf(a: AdoptedModelView): Customization {
  if (!a.latestRevision || !a.adoptedPackageSemanticHash) return "UNKNOWN";
  return a.latestRevision.semanticHash === a.adoptedPackageSemanticHash ? "NOT_CUSTOMIZED" : "CUSTOMIZED";
}

export function planAdoption(packages: readonly PlatformPackageView[], adopted: readonly AdoptedModelView[]): readonly AdoptionPlanItem[] {
  return packages.map((pkg) => {
    const mine = adopted.filter((a) => a.modelKey === pkg.modelKey).map((a) => ({ ...a, customization: customizationOf(a) }));
    const notes: string[] = [];
    if (pkg.legalReviewStatus !== "APROVADO_COM_EVIDENCIA") notes.push("Modelo da plataforma com revisão jurídica pendente: a adoção cria rascunho do órgão; a aprovação é decisão do próprio órgão.");
    if (mine.length === 0) return { package: pkg, state: "NOT_ADOPTED" as const, action: "DERIVE" as const, adopted: mine, notes };
    const current = mine.some((a) => a.adoptedVersion === pkg.version);
    if (current) return { package: pkg, state: "ADOPTED_CURRENT" as const, action: "NONE" as const, adopted: mine, notes };
    const anyCustom = mine.some((a) => a.customization !== "NOT_CUSTOMIZED");
    notes.push(anyCustom
      ? "Há versão nova do modelo e o órgão tem customizações (ou não foi possível compará-las): revise a atualização; nada é sobrescrito automaticamente."
      : "Há versão nova do modelo e o modelo do órgão não foi customizado: a atualização entra como novo rascunho na MESMA identidade (pode ser preparada no lote), com revisão humana normal.");
    if (anyCustom) notes.push("Abra a prévia da atualização: mudanças sem conflito são aproveitadas; cada conflito pede a escolha entre a versão do órgão e a da plataforma.");
    if (mine.some((a) => a.activelyBound)) notes.push("O vínculo vigente continua apontando para a revisão publicada atual até uma decisão humana trocar o vínculo.");
    return { package: pkg, state: "UPDATE_AVAILABLE" as const, action: anyCustom ? "REVIEW_UPDATE" as const : "DERIVE_UPDATE_DRAFT" as const, adopted: mine, notes };
  });
}
