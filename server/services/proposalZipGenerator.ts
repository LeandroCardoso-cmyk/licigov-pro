/**
 * Serviço para gerar ZIP contendo proposta + documentos da empresa
 */

import archiver from 'archiver';
import * as db from '../db';
import { generatePropostaComercial, generateMinutaContrato, generateTermoReferencia } from './proposalGenerator';
import { storageGet } from '../storage';
import { safeArchiveEntryName, sanitizeFileSegment, UniqueFileNamer } from './packageAuthority';

interface ProposalData {
  orgaoNome: string;
  orgaoCnpj: string;
  orgaoEndereco: string;
  orgaoCidade: string;
  orgaoEstado: string;
  orgaoCep: string;
  responsavelNome: string;
  responsavelCargo?: string;
  responsavelEmail: string;
  responsavelTelefone: string;
  planName: string;
  planPrice: number;
  planSlug: string;
}

/**
 * PROMPT 11.6 — caminho da entrada ZIP de um documento da empresa. `fileName` vem do banco (cadastro sem
 * sanitização): nunca é usado como caminho — só o nome-base seguro, sempre dentro de `Documentos-Empresa/`.
 */
export function companyDocumentEntryName(namer: UniqueFileNamer, fileName: string | null | undefined, type: string | null | undefined): string {
  const fallback = `${sanitizeFileSegment(type ?? '', 40)}.pdf`;
  return namer.claim(`Documentos-Empresa/${safeArchiveEntryName(fileName, fallback)}`);
}

/**
 * Gera ZIP contendo:
 * - Proposta Comercial (PDF)
 * - Minuta de Contrato (DOCX)
 * - Termo de Referência (DOCX)
 * - Documentos da empresa (certidões, CNPJ, etc.)
 */
export async function generateProposalZip(proposalData: ProposalData): Promise<Buffer> {
  return new Promise(async (resolve, reject) => {
    try {
      // Gerar documentos da proposta
      const [propostaBuffer, contratoBuffer, trBuffer] = await Promise.all([
        generatePropostaComercial(proposalData),
        generateMinutaContrato(proposalData),
        generateTermoReferencia(proposalData),
      ]);

      // Buscar documentos da empresa
      const companyDocs = await db.getAllCompanyDocuments();

      // Criar ZIP
      const archive = archiver('zip', {
        zlib: { level: 9 } // Máxima compressão
      });

      const chunks: Buffer[] = [];
      
      archive.on('data', (chunk) => chunks.push(chunk));
      archive.on('end', () => resolve(Buffer.concat(chunks)));
      archive.on('error', reject);

      // PROMPT 11.6 — nomes de entrada reservados e únicos no pacote (anti Zip Slip / colisão).
      const namer = new UniqueFileNamer();

      // Adicionar documentos da proposta
      archive.append(propostaBuffer, { name: namer.claim('1-Proposta-Comercial.pdf') });
      archive.append(contratoBuffer, { name: namer.claim('2-Minuta-Contrato.docx') });
      archive.append(trBuffer, { name: namer.claim('3-Termo-Referencia.docx') });

      // Adicionar documentos da empresa
      if (companyDocs && companyDocs.length > 0) {
        for (const doc of companyDocs) {
          if (doc.fileKey) {
            try {
              // Buscar arquivo do S3
              const { url } = await storageGet(doc.fileKey);
              
              // Fazer download do arquivo
              const response = await fetch(url);
              if (response.ok) {
                const buffer = Buffer.from(await response.arrayBuffer());
                archive.append(buffer, { name: companyDocumentEntryName(namer, doc.fileName, doc.type) });
              }
            } catch (error) {
              console.error(`Erro ao adicionar documento ${doc.type}:`, error);
              // Continua mesmo se um documento falhar
            }
          }
        }
      }

      // Finalizar ZIP
      archive.finalize();
    } catch (error) {
      reject(error);
    }
  });
}
