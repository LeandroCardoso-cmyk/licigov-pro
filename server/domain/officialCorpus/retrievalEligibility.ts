/**
 * LEGAL-READINESS-2027-01 — fontes que ficam no catálogo, mas não sustentam resposta nova.
 *
 * O documento continua registrado (id, hash, link e histórico das respostas que o citaram não mudam); só deixa de concorrer nas
 * buscas. Volta a ser fonte quando houver texto legível, atual, aplicável e com direito de uso conferido: basta retirar a entrada daqui.
 */
import type { OfficialDocument } from "./officialDocument";

export const CATALOGUE_ONLY_SOURCES: Readonly<Record<string, string>> = {
  "manual-tcu-licitacoes-5ed": "Texto extraído ilegível (codificação trocada). Consulte a publicação atual no portal do TCU.",
  "manual-tce-pr": "Material de 2021, escrito sob a Lei nº 8.666/1993, revogada. Não fundamenta procedimento regido pela Lei nº 14.133/2021.",
};

export const isActiveForRetrieval = (d: Pick<OfficialDocument, "normId">): boolean => !Object.hasOwn(CATALOGUE_ONLY_SOURCES, d.normId);
