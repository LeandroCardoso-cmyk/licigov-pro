import { trpc } from "../../lib/trpc";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import { pieceTypeLabel } from "@/lib/projetoBasicoView";
import { usePieceDownload } from "./TechnicalPiecesPanel";

/**
 * PB-DOC-JOURNEY-01 — o que acompanha o Edital EMITIDO: o documento oficial exato do Anexo I (integral no “Edital completo”) e, no Projeto Básico, as peças
 * técnicas que ele relaciona. As peças são arquivos ao lado, não fazem parte do PDF, e a tela afirma isso.
 */
export default function EditalAnnexPackagePanel({ processId }: { processId: string }) {
  const query = trpc.procurementProcess.editalAnnexPackage.useQuery({ processId }, { enabled: !!processId, retry: false });
  const download = usePieceDownload(processId);
  if (query.error) return <p role="status" className="mt-3 text-xs text-muted-foreground">{plainMessage(query.error.message) ?? "Não foi possível ler o que acompanha o Edital emitido."}</p>;
  const pack = query.data;
  if (!pack) return null;
  return (
    <section aria-label="O que acompanha o Edital emitido" data-testid="edital-annex-package" className="mt-4 space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <h3 className="font-semibold text-foreground">O que acompanha o Edital emitido</h3>
      <p className="text-foreground">Anexo I: {pack.annex.label} oficial, emissão {pack.annex.emissionNumber}, integral no arquivo “Edital completo”.</p>
      {pack.newerAnnexVersion && <p role="status" className="text-amber-800 dark:text-amber-200">Há uma emissão mais nova do {pack.annex.label}. Este Edital continua com a que foi fixada na emissão dele; para usar a nova, atualize e emita o Edital de novo.</p>}
      {pack.annex.label === "Projeto Básico" && (pack.pieces.length === 0
        ? <p className="text-muted-foreground">Nenhum arquivo técnico foi identificado pelo código SHA-256 no Projeto Básico oficial. Confira a relação de peças no próprio documento.</p>
        : <>
            <p className="text-muted-foreground">Arquivos técnicos relacionados no Projeto Básico. Eles não estão dentro do PDF nem do DOCX do Edital: baixe e divulgue cada um junto com ele.</p>
            <ul className="divide-y divide-border">
              {pack.pieces.map((p) => (
                <li key={p.sha256} data-sha256={p.sha256} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
                  {p.piece ? (
                    <>
                      <div className="min-w-0">
                        <p className="break-words text-foreground">{p.piece.declaration.title}</p>
                        <p className="break-words text-xs text-muted-foreground">{pieceTypeLabel(p.piece.declaration.type)}, versão {p.piece.declaration.externalVersion}, {p.piece.file.name}</p>
                        {p.laterChange === "SUBSTITUIDA" && <p className="text-xs text-amber-800 dark:text-amber-200">O registro desta peça mudou depois da emissão; o Edital emitido continua com esta versão.</p>}
                        {p.laterChange === "RETIRADA" && <p className="text-xs text-amber-800 dark:text-amber-200">A peça foi retirada do processo depois da emissão; o arquivo emitido continua disponível.</p>}
                      </div>
                      <button type="button" disabled={download.busy} onClick={() => void download.run(p.piece!.pieceId, p.piece!.revision)} className="font-medium text-primary underline disabled:text-muted-foreground">Baixar</button>
                    </>
                  ) : <p role="alert" className="break-all text-xs text-destructive">O Projeto Básico oficial cita um arquivo que não está registrado neste processo (SHA-256 {p.sha256.slice(0, 12)}…).</p>}
                </li>
              ))}
            </ul>
            {download.error && <p role="alert" className="text-xs text-destructive">{download.error}</p>}
          </>)}
    </section>
  );
}
