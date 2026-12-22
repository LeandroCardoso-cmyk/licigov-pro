/**
 * MODEL-ONBOARDING-FAST-01 — aviso leve de primeiro acesso aos modelos. Puramente apresentacional: NÃO consulta nem escreve nada; cada botão
 * só chama o callback da página (a adoção acontece apenas depois da prévia e de uma confirmação única no diálogo coordenado).
 */
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export interface ModelOnboardingPromptProps {
  readonly recommendedNames: readonly string[];
  readonly onUseRecommended: () => void;
  readonly onChoose: () => void;
  readonly onOwnModel: () => void;
  readonly onDefer: () => void;
}

export function ModelOnboardingPrompt({ recommendedNames, onUseRecommended, onChoose, onOwnModel, onDefer }: ModelOnboardingPromptProps) {
  return (
    <Card aria-label="Primeiros modelos do órgão" className="border-primary/40">
      <CardHeader>
        <CardTitle className="text-base">Comece com os modelos da plataforma</CardTitle>
        <CardDescription>
          Seu órgão ainda não tem modelos. Você pode usar os recomendados ({recommendedNames.join(", ")}), escolher quais usar ou enviar o seu próprio.
          Nada é criado antes de você ver o resumo e confirmar.
        </CardDescription>
      </CardHeader>
      <div className="flex flex-wrap gap-2 p-6 pt-0">
        <Button onClick={onUseRecommended}>Usar modelos recomendados</Button>
        <Button variant="outline" onClick={onChoose}>Escolher modelos</Button>
        <Button variant="outline" onClick={onOwnModel}>Usar meu modelo</Button>
        <Button variant="ghost" onClick={onDefer}>Agora não</Button>
      </div>
    </Card>
  );
}
