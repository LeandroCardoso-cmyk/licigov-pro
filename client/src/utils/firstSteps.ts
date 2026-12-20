/**
 * COMMERCIAL-READINESS-01 — "Primeiros passos" da tela de boas-vindas. Lógica pura (testável sem DOM) e só de APRESENTAÇÃO:
 * a autoridade continua no backend (RBAC por papel). Reutiliza as rotas existentes; não cria fluxo, formulário ou estado novo.
 * Papéis que administram o órgão (owner/admin) veem a configuração mínima; os demais, só a entrada de trabalho.
 */
import type { OrgRoleKey } from "./orgRoleLabels";

export interface FirstStep { readonly key: string; readonly title: string; readonly hint: string; readonly path: string }

const STEP_IDENTITY: FirstStep = { key: "identidade", title: "Confirmar a identidade do órgão", hint: "Nome, CNPJ e endereço aparecem no cabeçalho dos documentos.", path: "/personalizacao-documentos" };
const STEP_TEAM: FirstStep = { key: "equipe", title: "Convidar a equipe", hint: "Cada pessoa recebe um convite por e-mail e entra com o papel definido.", path: "/usuarios" };
const STEP_MODELS: FirstStep = { key: "modelos", title: "Adotar os modelos de documentos", hint: "Escolha os modelos disponíveis para o órgão; a versão usada fica fixada em cada documento.", path: "/modelos-institucionais" };
const STEP_FIRST_PROCESS: FirstStep = { key: "processo", title: "Iniciar o primeiro processo", hint: "Comece pelo processo licitatório ou pela contratação que você já tem em andamento.", path: "/processos" };

export function firstStepsForRole(role: string | null | undefined): readonly FirstStep[] {
  const admin = role === "owner" || role === ("admin" satisfies OrgRoleKey);
  return admin ? [STEP_IDENTITY, STEP_TEAM, STEP_MODELS, STEP_FIRST_PROCESS] : [STEP_FIRST_PROCESS];
}
