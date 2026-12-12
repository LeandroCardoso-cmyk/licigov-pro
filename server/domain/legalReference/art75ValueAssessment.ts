/**
 * DOC-MODELS (continuidade pós-#389) — Dispensa EM RAZÃO DO VALOR (Lei 14.133/2021, art. 75, I e II) — domínio PURO.
 *
 * Regras (texto legal; valores SEMPRE do conjunto de referência governado, nunca de constante):
 *  - inciso I: valores INFERIORES ao limite, para obras e serviços de engenharia OU serviços de manutenção de veículos automotores;
 *  - inciso II: valores INFERIORES ao limite, para outros serviços e compras;
 *  - § 1º: a aferição considera o somatório do exercício financeiro da RESPECTIVA UNIDADE GESTORA para objetos de mesma natureza
 *    (mesmo ramo de atividade). O sistema só apura INDÍCIO sobre as contratações registradas; o "mesmo ramo" é conferência humana — por
 *    isso o somatório nunca bloqueia sozinho: gera pendência de possível fracionamento. Tenant ≠ unidade gestora: sem a unidade gestora
 *    declarada não há enquadramento positivo do somatório (pendência). Não há cadastro AUTORITATIVO de unidade gestora: a unidade é
 *    texto DECLARADO (preservado como evidência), nunca prova de identidade — por isso nenhum registro do órgão é EXCLUÍDO do somatório
 *    por divergência de unidade (grafias diferentes podem ser a mesma unidade real); a soma é a do órgão inteiro (superconjunto seguro). Um ramo pode atravessar classes de natureza do MESMO inciso
 *    (ex.: fornecimento + instalação): se a soma do inciso inteiro atinge o limite, o enquadramento positivo também cede à pendência;
 *  - § 2º: limites DUPLICADOS para consórcio público e autarquia/fundação qualificadas como agência executiva (condição DECLARADA, não
 *    verificada pelo sistema — registrada como tal);
 *  - § 7º: o somatório do § 1º NÃO se aplica a contratações de manutenção de veículos automotores ATÉ o valor do § 7º. Não é
 *    fundamento autônomo: a contratação continua no inciso I e sujeita ao seu limite.
 *
 * Fail-safe: natureza não classificada, parâmetro indisponível ou de exercício anterior ⇒ PENDÊNCIA (sem enquadramento positivo e sem
 * bloquear a elaboração da minuta). Bloqueia apenas o que é comprovadamente incorreto: inciso incompatível com a natureza declarada ou
 * valor da própria contratação igual/superior ao limite vigente verificado.
 * Precisão monetária: inteiros em centavos; nenhuma divisão/ponto flutuante na decisão.
 * Não confundir com o limite de exclusividade ME/EPP (LC 123, art. 48) — módulo `lc123Exclusivity.ts`.
 */

export type Art75Inciso = "I" | "II";

export const ART75_OBJECT_NATURES = ["OBRA_ENGENHARIA", "SERVICO_ENGENHARIA", "MANUTENCAO_VEICULOS", "COMPRA", "OUTRO_SERVICO"] as const;
export type Art75ObjectNature = (typeof ART75_OBJECT_NATURES)[number];

export const ART75_NATURE_LABEL: Readonly<Record<Art75ObjectNature, string>> = Object.freeze({
  OBRA_ENGENHARIA: "obra de engenharia",
  SERVICO_ENGENHARIA: "serviço de engenharia",
  MANUTENCAO_VEICULOS: "serviço de manutenção de veículos automotores",
  COMPRA: "compra",
  OUTRO_SERVICO: "outro serviço (não de engenharia)",
});

/** Natureza ⇒ inciso aplicável (art. 75, I e II). */
export const ART75_NATURE_INCISO: Readonly<Record<Art75ObjectNature, Art75Inciso>> = Object.freeze({
  OBRA_ENGENHARIA: "I", SERVICO_ENGENHARIA: "I", MANUTENCAO_VEICULOS: "I", COMPRA: "II", OUTRO_SERVICO: "II",
});

export const ART75_LOCATORS = Object.freeze({
  I: "lei-14.133-2021/art-75/inc-I",
  II: "lei-14.133-2021/art-75/inc-II",
  PAR7: "lei-14.133-2021/art-75/par-7",
});

export const ART75_QUALIFIED_ENTITIES = ["CONSORCIO_PUBLICO", "AGENCIA_EXECUTIVA"] as const;
export type Art75QualifiedEntity = (typeof ART75_QUALIFIED_ENTITIES)[number];

/** Parâmetro normativo resolvido (subconjunto de `NormativeLimit`). */
export type Art75Parameter =
  | { readonly status: "verificado"; readonly valueCents: number; readonly effectiveFrom: string; readonly sourceIdentifier: string }
  | { readonly status: "indisponivel"; readonly reasonCode: string; readonly reason: string };

export interface Art75Input {
  /** Inciso que o fundamento escolhido declara (registro legado ou locator governado). */
  readonly declaredInciso: Art75Inciso;
  readonly nature: Art75ObjectNature | null;
  readonly valueCents: number;
  /** Data juridicamente relevante (AAAA-MM-DD). */
  readonly asOfDate: string;
  /** Limite do inciso APLICÁVEL pela natureza; sem natureza, o do inciso DECLARADO (só como teto — nunca enquadramento positivo). */
  readonly limit: Art75Parameter | null;
  /** Parâmetro do § 7º — só consultado para manutenção de veículos. */
  readonly par7: Art75Parameter | null;
  /** Soma das dispensas por valor do exercício com a MESMA classe de natureza (null = não apurada). */
  readonly priorSameNatureCents: number | null;
  /** Soma das dispensas por valor do exercício sem natureza registrada (históricos). */
  readonly priorUnclassifiedCents: number;
  readonly qualifiedEntity: Art75QualifiedEntity | null;
  /** Soma das dispensas por valor do exercício de OUTRAS classes de natureza do mesmo inciso (possível mesmo ramo; default 0). */
  readonly priorSameIncisoOtherClassesCents?: number;
  /** Unidade gestora DECLARADA (§ 1º). Ausente ⇒ o somatório não é atribuível à unidade gestora ⇒ sem enquadramento positivo. */
  readonly managingUnit?: string | null;
}

export type Art75Status =
  | "DENTRO_DO_LIMITE"
  | "ACIMA_DO_LIMITE"
  | "INCISO_INCOMPATIVEL_COM_NATUREZA"
  | "NATUREZA_NAO_CLASSIFICADA"
  | "LIMITE_NAO_VERIFICADO"
  | "SOMATORIO_PENDENTE";

export interface Art75Assessment {
  readonly status: Art75Status;
  /** true somente para o que é comprovadamente incorreto (impede o enquadramento). */
  readonly blocking: boolean;
  /** true somente em DENTRO_DO_LIMITE (enquadramento positivo do valor). */
  readonly positive: boolean;
  readonly declaredInciso: Art75Inciso;
  readonly applicableInciso: Art75Inciso | null;
  readonly asOfDate: string;
  readonly limitCents: number | null;
  readonly limitSource: string | null;
  readonly doubledBy: Art75QualifiedEntity | null;
  readonly summation: "APLICADA" | "DISPENSADA_PAR7" | "NAO_APURADA" | "NAO_APLICAVEL";
  readonly aggregateCents: number | null;
  readonly pendencias: readonly string[];
  readonly humanReview: "REQUIRED";
}

const yearOf = (iso: string) => iso.slice(0, 4);

/** Parâmetro só vale se for do mesmo exercício da data relevante (atualização anual — nunca reutilizar exercício anterior). */
export function currentYearParameter(p: Art75Parameter | null, asOfDate: string):
  | { readonly ok: true; readonly valueCents: number; readonly sourceIdentifier: string }
  | { readonly ok: false; readonly reason: string } {
  if (!p) return { ok: false, reason: "parâmetro não resolvido" };
  if (p.status !== "verificado") return { ok: false, reason: `${p.reason} (${p.reasonCode})` };
  if (yearOf(p.effectiveFrom) !== yearOf(asOfDate)) {
    return { ok: false, reason: `valor vigente desde ${p.effectiveFrom} sem atualização confirmada para ${yearOf(asOfDate)} (ANNUAL_UPDATE_NOT_CONFIRMED)` };
  }
  return { ok: true, valueCents: p.valueCents, sourceIdentifier: p.sourceIdentifier };
}

export function assessArt75Value(i: Art75Input): Art75Assessment {
  const base = {
    declaredInciso: i.declaredInciso, asOfDate: i.asOfDate, humanReview: "REQUIRED" as const,
  };
  if (!Number.isSafeInteger(i.valueCents) || i.valueCents <= 0) throw new Error("valueCents deve ser inteiro positivo (centavos)");

  if (i.nature == null) {
    // Sem natureza: nenhum enquadramento positivo, MAS o limite verificado do inciso DECLARADO ainda é teto seguro — qualquer natureza ou
    // cai nesse mesmo limite, ou é incompatível com o inciso (também bloqueante). Nada é presumido.
    const declaredLim = currentYearParameter(i.limit, i.asOfDate);
    if (declaredLim.ok) {
      const cap = i.qualifiedEntity ? declaredLim.valueCents * 2 : declaredLim.valueCents;
      if (i.valueCents >= cap) {
        return {
          ...base, status: "ACIMA_DO_LIMITE", blocking: true, positive: false, applicableInciso: null, limitCents: cap, limitSource: declaredLim.sourceIdentifier,
          doubledBy: i.qualifiedEntity, summation: "NAO_APURADA", aggregateCents: i.valueCents,
          pendencias: [`O valor precisa ser inferior ao limite vigente do art. 75, ${i.declaredInciso} (fundamento declarado).`, "Classifique também a natureza do objeto: o inciso aplicável depende dela."],
        };
      }
    }
    return {
      ...base, status: "NATUREZA_NAO_CLASSIFICADA", blocking: false, positive: false, applicableInciso: null, limitCents: null, limitSource: null,
      doubledBy: null, summation: "NAO_APURADA", aggregateCents: null,
      pendencias: ["Classifique a natureza do objeto (obra/serviço de engenharia, manutenção de veículos, compra ou outro serviço): o inciso aplicável do art. 75 depende dela."],
    };
  }
  const applicable = ART75_NATURE_INCISO[i.nature];
  if (applicable !== i.declaredInciso) {
    return {
      ...base, status: "INCISO_INCOMPATIVEL_COM_NATUREZA", blocking: true, positive: false, applicableInciso: applicable, limitCents: null, limitSource: null,
      doubledBy: null, summation: "NAO_APURADA", aggregateCents: null,
      pendencias: [`Para ${ART75_NATURE_LABEL[i.nature]}, o fundamento da dispensa em razão do valor é o art. 75, ${applicable} — não o inciso ${i.declaredInciso}.`],
    };
  }
  const lim = currentYearParameter(i.limit, i.asOfDate);
  if (!lim.ok) {
    return {
      ...base, status: "LIMITE_NAO_VERIFICADO", blocking: false, positive: false, applicableInciso: applicable, limitCents: null, limitSource: null,
      doubledBy: null, summation: "NAO_APURADA", aggregateCents: null,
      pendencias: [`Limite do art. 75, ${applicable}, vigente em ${i.asOfDate} não verificado: ${lim.reason}. Nenhum limite foi presumido.`],
    };
  }
  const limitCents = i.qualifiedEntity ? lim.valueCents * 2 : lim.valueCents;
  const pend: string[] = [];
  if (i.qualifiedEntity) pend.push(`Limite duplicado (art. 75, § 2º) pela condição DECLARADA de ${i.qualifiedEntity === "CONSORCIO_PUBLICO" ? "consórcio público" : "agência executiva"}: confira o ato de qualificação.`);

  // Valor da própria contratação: comparação ESTRITA ("valores inferiores a").
  if (i.valueCents >= limitCents) {
    return {
      ...base, status: "ACIMA_DO_LIMITE", blocking: true, positive: false, applicableInciso: applicable, limitCents, limitSource: lim.sourceIdentifier,
      doubledBy: i.qualifiedEntity, summation: "NAO_APURADA", aggregateCents: i.valueCents,
      pendencias: [...pend, `O valor precisa ser inferior ao limite vigente do art. 75, ${applicable}.`],
    };
  }

  // § 7º: dispensa o somatório (não o limite) para manutenção de veículos até o valor do parágrafo, do exercício corrente.
  if (i.nature === "MANUTENCAO_VEICULOS") {
    const p7 = currentYearParameter(i.par7, i.asOfDate);
    if (p7.ok && i.valueCents <= p7.valueCents) {
      return {
        ...base, status: "DENTRO_DO_LIMITE", blocking: false, positive: true, applicableInciso: applicable, limitCents, limitSource: lim.sourceIdentifier,
        doubledBy: i.qualifiedEntity, summation: "DISPENSADA_PAR7", aggregateCents: i.valueCents,
        pendencias: [...pend, `Somatório do § 1º não aplicado (art. 75, § 7º, até ${p7.sourceIdentifier}).`],
      };
    }
    if (!p7.ok) pend.push(`Valor do art. 75, § 7º, não verificado (${p7.reason}): o somatório do § 1º foi aplicado normalmente.`);
  }

  if (i.priorSameNatureCents == null) {
    return {
      ...base, status: "SOMATORIO_PENDENTE", blocking: false, positive: false, applicableInciso: applicable, limitCents, limitSource: lim.sourceIdentifier,
      doubledBy: i.qualifiedEntity, summation: "NAO_APURADA", aggregateCents: null,
      pendencias: [...pend, "Somatório do exercício (art. 75, § 1º) não apurado: confira as despesas de mesma natureza da unidade gestora."],
    };
  }
  const aggregate = i.valueCents + i.priorSameNatureCents;
  const withUnclassified = aggregate + i.priorUnclassifiedCents;
  const wholeInciso = withUnclassified + (i.priorSameIncisoOtherClassesCents ?? 0);
  const managingUnit = i.managingUnit?.trim() ? i.managingUnit.trim() : null;
  const pending = (aggregateCents: number, msg: string): Art75Assessment => ({
    ...base, status: "SOMATORIO_PENDENTE", blocking: false, positive: false, applicableInciso: applicable, limitCents, limitSource: lim.sourceIdentifier,
    doubledBy: i.qualifiedEntity, summation: "APLICADA", aggregateCents, pendencias: [...pend, msg],
  });
  if (aggregate >= limitCents) return pending(withUnclassified, "Possível fracionamento: o somatório do exercício para a mesma classe de natureza atinge o limite (art. 75, § 1º). Confira se os objetos são do mesmo ramo de atividade.");
  if (withUnclassified >= limitCents) return pending(withUnclassified, "Há dispensas do exercício sem natureza registrada que, somadas, atingem o limite: confira o ramo de atividade (art. 75, § 1º).");
  if (wholeInciso >= limitCents) return pending(wholeInciso, `Somadas às dispensas de outras classes do art. 75, ${applicable}, do exercício, o limite é atingido: confira se há objetos do MESMO ramo de atividade em outra classe (art. 75, § 1º).`);
  if (!managingUnit) return pending(withUnclassified, "Unidade gestora não informada: o somatório do art. 75, § 1º, é da respectiva unidade gestora — informe-a (os registros do órgão foram somados só como indício).");
  return {
    ...base, status: "DENTRO_DO_LIMITE", blocking: false, positive: true, applicableInciso: applicable, limitCents, limitSource: lim.sourceIdentifier,
    doubledBy: i.qualifiedEntity, summation: "APLICADA", aggregateCents: withUnclassified,
    pendencias: [...pend, `Unidade gestora declarada: "${managingUnit}". Somatório apurado sobre TODAS as contratações registradas do órgão no exercício (a identidade das unidades gestoras não é verificada pelo sistema; nenhuma foi excluída); despesas fora do LiciGov Pro e a identidade do ramo de atividade são conferência do responsável.`],
  };
}

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function art75AssessmentMessage(a: Art75Assessment, valueCents: number): string {
  switch (a.status) {
    case "DENTRO_DO_LIMITE":
      return `Valor (${brl(valueCents)}) inferior ao limite do art. 75, ${a.applicableInciso}, vigente em ${a.asOfDate} (${brl(a.limitCents!)}; fonte: ${a.limitSource}).`;
    case "ACIMA_DO_LIMITE":
      return `Valor estimado (${brl(valueCents)}) não é inferior ao limite do art. 75, ${a.applicableInciso}, vigente em ${a.asOfDate} (${brl(a.limitCents!)}; fonte: ${a.limitSource}).`;
    default:
      return a.pendencias.join(" ");
  }
}

/** Classe de natureza registrada num registro anterior (metadata.art75.objectNature), quando válida. */
export function recordedNature(metadata: unknown): Art75ObjectNature | null {
  const n = (metadata as { art75?: { objectNature?: unknown } } | null)?.art75?.objectNature;
  return typeof n === "string" && (ART75_OBJECT_NATURES as readonly string[]).includes(n) ? (n as Art75ObjectNature) : null;
}

/** Unidade gestora registrada num registro anterior (metadata.art75.managingUnit), normalizada para comparação. */
export function normalizeManagingUnit(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const n = v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  return n || null;
}
export function recordedManagingUnit(metadata: unknown): string | null {
  return normalizeManagingUnit((metadata as { art75?: { managingUnit?: unknown } } | null)?.art75?.managingUnit);
}

/**
 * Soma (inteira) dos registros anteriores do órgão — puro, para o serviço. A unidade gestora DECLARADA nos registros é texto não
 * verificado (sem cadastro autoritativo): nunca serve para excluir registro do somatório — "Sec. Saúde" e "Secretaria de Saúde" podem
 * ser a mesma unidade real. Todos os registros do órgão no exercício entram (superconjunto seguro: só pode somar a mais).
 */
export function priorSums(
  rows: readonly { readonly valueCents: number; readonly inciso: Art75Inciso | null; readonly nature: Art75ObjectNature | null; readonly managingUnit?: string | null }[],
  nature: Art75ObjectNature,
): { readonly sameNatureCents: number; readonly unclassifiedCents: number; readonly sameIncisoOtherClassesCents: number } {
  const inciso = ART75_NATURE_INCISO[nature];
  let same = 0; let unclassified = 0; let otherClasses = 0;
  for (const r of rows) {
    if (r.nature === nature) same += r.valueCents;
    else if (r.nature == null && (r.inciso === null || r.inciso === inciso)) unclassified += r.valueCents;
    else if (r.nature != null && ART75_NATURE_INCISO[r.nature] === inciso) otherClasses += r.valueCents;
  }
  return { sameNatureCents: same, unclassifiedCents: unclassified, sameIncisoOtherClassesCents: otherClasses };
}
