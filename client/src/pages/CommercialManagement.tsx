import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import {
  RegisterEmpenhoDialog,
  type EmpenhoData,
} from "@/components/commercial/RegisterEmpenhoDialog";
import { CommercialProposalsTable, type CommercialProposalRow } from "@/components/commercial/CommercialProposalsTable";
import { useControlCenterAuthority } from "@/components/control-center/useControlCenterAuthority";

const EMPTY_EMPENHO: EmpenhoData = { numeroEmpenho: "", dataEmpenho: "", valorEmpenho: "", observacoes: "" };

export default function CommercialManagement() {
  const [selectedProposal, setSelectedProposal] = useState<CommercialProposalRow | null>(null);
  const [showEmpenhoDialog, setShowEmpenhoDialog] = useState(false);
  const [empenhoData, setEmpenhoData] = useState<EmpenhoData>(EMPTY_EMPENHO);

  const [, navigate] = useLocation();
  const { can } = useControlCenterAuthority();
  const { data: proposals, isLoading, error, refetch } = trpc.commercial.list.useQuery(undefined, { retry: false });
  const registerEmpenhoMutation = trpc.commercial.registerEmpenho.useMutation();
  // ADMIN-1 — conversão em cliente comercial: prefill a partir da solicitação, sem redigitação; mesmo CNPJ ⇒ vincula ao cliente existente.
  const convertMutation = trpc.controlCenter.clients.convertFromRequest.useMutation({
    onSuccess: (res) => {
      toast.success(res.outcome === "created" ? "Cliente criado a partir da solicitação." : res.outcome === "linked_existing"
        ? "Solicitação vinculada ao cliente já existente com o mesmo CNPJ." : "A solicitação já estava vinculada a um cliente.");
      void refetch();
      navigate(`/admin/clientes/${res.clientId}`);
    },
    onError: (e) => toast.error(e.message),
  });

  const handleRegisterEmpenho = async () => {
    if (!selectedProposal) return;
    try {
      await registerEmpenhoMutation.mutateAsync({
        proposalId: selectedProposal.id,
        numeroEmpenho: empenhoData.numeroEmpenho,
        dataEmpenho: new Date(empenhoData.dataEmpenho),
        // ADMIN-0.1 — contrato monetário explícito: o TEXTO em reais vai ao servidor, que converte para centavos (sem float).
        valorEmpenhoReais: empenhoData.valorEmpenho,
        observacoes: empenhoData.observacoes.trim() || undefined,
      });
      toast.success("Empenho registrado com sucesso");
      refetch();
      setShowEmpenhoDialog(false);
      setEmpenhoData(EMPTY_EMPENHO);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao registrar empenho");
    }
  };

  if (isLoading) {
    return <div className="flex items-center justify-center py-16"><Loader2 className="w-8 h-8 animate-spin" /></div>;
  }
  if (error) {
    return <div className="container mx-auto py-8 text-sm text-destructive">{error.message}</div>;
  }

  return (
    <div className="container mx-auto py-8 space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Solicitações</CardTitle>
          <CardDescription>
            Solicitações de demonstração e proposta (manifestações de interesse). A contratação segue o procedimento
            administrativo do órgão, fora do LiciGov Pro; o acesso é concedido por organização em{" "}
            <Link href="/admin/organizacoes" className="underline">Control Center › Organizações</Link> (criação do órgão e
            convite do administrador). Converta a solicitação em cliente para acompanhar a relação comercial sem redigitar dados.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <CommercialProposalsTable
            proposals={(proposals ?? []) as CommercialProposalRow[]}
            onRegisterEmpenho={(proposal) => { setSelectedProposal(proposal); setShowEmpenhoDialog(true); }}
            canRegisterEmpenho={can("finance.manage")}
            onConvertToClient={(proposal) => convertMutation.mutate({ proposalRequestId: proposal.id })}
            onOpenClient={(clientId) => navigate(`/admin/clientes/${clientId}`)}
            convertPending={convertMutation.isPending}
          />
        </CardContent>
      </Card>

      <RegisterEmpenhoDialog
        open={showEmpenhoDialog}
        onOpenChange={setShowEmpenhoDialog}
        empenhoData={empenhoData}
        onEmpenhoDataChange={setEmpenhoData}
        onSubmit={handleRegisterEmpenho}
        isPending={registerEmpenhoMutation.isPending}
      />
    </div>
  );
}
