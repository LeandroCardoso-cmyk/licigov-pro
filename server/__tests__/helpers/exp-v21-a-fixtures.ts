/**
 * Fixtures SINTÉTICAS da Central de Julgamento: empresas, certames, certidões e valores inventados. Nada vem de processo real.
 */
import type { Bidder, JudgmentSettings, PageText, PageState } from "../../domain/bidJudgment/types";
import { DEFAULT_SETTINGS } from "../../domain/bidJudgment/types";

/** CNPJ sintético com dígitos verificadores válidos. */
export function cnpj(base12: string): string {
  const dv = (s: string) => { const w = s.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const r = [...s].reduce((a, c, i) => a + Number(c) * w[i], 0) % 11; return String(r < 2 ? 0 : 11 - r); };
  const a = base12 + dv(base12); return a + dv(a);
}
export const fmt = (c: string): string => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
export const ALFA = cnpj("990000010001"), ALFA_FILIAL = cnpj("990000010002"), BETA = cnpj("990000020001");

export const settings = (x: Partial<JudgmentSettings> = {}): JudgmentSettings => ({ ...DEFAULT_SETTINGS, noticeNumber: "Pregão 90/2027", referenceDate: "2027-03-10", ...x });
export const bidder = (x: Partial<Bidder> = {}): Bidder => ({ name: "Alfa Sintética Ltda", cnpj: ALFA, size: "demais", lots: [], recentCompany: false, ...x });
export const page = (text: string, n = 1, x: Partial<PageText> = {}): PageText => ({ documentId: "doc1", fileName: "habilitacao.pdf", page: n, state: "texto_nativo" as PageState, confidence: null, text, ...x });

export const NOTICE = `16. DA HABILITAÇÃO
16.1. Para habilitação, o licitante deverá apresentar os documentos a seguir:
HABILITAÇÃO JURÍDICA
16.2. Contrato social em vigor, devidamente registrado, com objeto compatível com a contratação.
REGULARIDADE FISCAL, SOCIAL E TRABALHISTA
16.3. Prova de inscrição no Cadastro Nacional de Pessoas Jurídicas (CNPJ).
16.4. Prova de regularidade com a Fazenda Federal, mediante certidão conjunta de tributos federais e Dívida Ativa da União.
16.5. Prova de regularidade com o Fundo de Garantia do Tempo de Serviço (FGTS).
16.6. Certidão Negativa de Débitos Trabalhistas (CNDT).
QUALIFICAÇÃO TÉCNICA
16.7. Atestado de capacidade técnica que comprove a execução de no mínimo 1.500 m² de pavimentação, admitido o somatório de atestados.
16.8. Declaração de visita técnica, quando exigida, ou de conhecimento das condições locais.
QUALIFICAÇÃO ECONÔMICO-FINANCEIRA
16.9. Balanço patrimonial e demonstrações contábeis dos 2 (dois) últimos exercícios sociais.
16.10. Índices de Liquidez Geral (LG), Solvência Geral (SG) e Liquidez Corrente (LC) iguais ou superiores a 1,0.
16.11. Patrimônio líquido mínimo de 10% do valor estimado, quando algum índice for inferior a 1,0.
16.12. Certidão negativa de falência expedida pelo distribuidor nos últimos 90 dias.
17. DOS RECURSOS
17.1. O recurso deverá ser apresentado em campo próprio do sistema.
`;
export const cndFederal = (c = ALFA, until = "20/06/2027", nature = "NEGATIVA") => `MINISTÉRIO DA FAZENDA
CERTIDÃO ${nature} DE DÉBITOS RELATIVOS AOS TRIBUTOS FEDERAIS E À DÍVIDA ATIVA DA UNIÃO
Nome: ALFA SINTETICA LTDA
CNPJ: ${fmt(c)}${nature === "NEGATIVA" ? "\nÉ certificado que não constam pendências em seu nome, relativas a créditos tributários administrados pela Receita Federal." : ""}
Esta certidão é válida para o estabelecimento matriz e suas filiais.
Emitida às 10:00 do dia 02/01/2027.
Válida até ${until}.`;
export const crf = (from = "01/03/2027", to = "30/03/2027", c = ALFA) => `CERTIFICADO DE REGULARIDADE DO FGTS - CRF
Inscrição: ${fmt(c)}
Razão Social: ALFA SINTETICA LTDA
A empresa acima identificada encontra-se em situação regular perante o Fundo de Garantia do Tempo de Serviço, segundo a Caixa Econômica Federal.
Validade: ${from} a ${to}
Certificação Número: 2027030100000000000000`;
export const attestation = (qty: string, c = ALFA) => `ATESTADO DE CAPACIDADE TÉCNICA
Atestamos que a empresa Alfa Sintética Ltda, CNPJ ${fmt(c)}, executou para esta entidade sintética
o serviço de pavimentação em blocos, no total de ${qty}, com qualidade satisfatória.`;
export const balanceSheet = (year: number, v: { ac: string; rlp: string; at: string; pc: string; pnc: string; pl: string }, c = ALFA) => `BALANÇO PATRIMONIAL
Empresa: ALFA SINTETICA LTDA
CNPJ: ${fmt(c)}
Exercício encerrado em 31/12/${year}
Ativo Circulante ${v.ac}
Realizável a Longo Prazo ${v.rlp}
Total do Ativo ${v.at}
Passivo Circulante ${v.pc}
Passivo Não Circulante ${v.pnc}
Patrimônio Líquido ${v.pl}
Recibo de entrega de escrituração contábil digital`;
export const incomeStatement = (year: number, c = ALFA) => `DEMONSTRAÇÃO DO RESULTADO DO EXERCÍCIO
Empresa: ALFA SINTETICA LTDA
CNPJ: ${fmt(c)}
Período encerrado em 31/12/${year}
Receita líquida 900.000,00
Lucro líquido 120.000,00`;
