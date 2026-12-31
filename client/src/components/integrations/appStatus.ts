/** MCP-REAL-READINESS-02 — texto do estado de um aplicativo no órgão: o que vale agora, separado do que foi decidido. */
export interface AppStatusInput {
  readonly state: "available" | "flag_off" | "policy_off" | "app_not_released" | "app_off";
  readonly released: boolean;
  readonly policy: { readonly enabled: boolean };
}

export function appStatus(app: AppStatusInput): { label: string; detail: string } {
  if (app.state === "available") return { label: "Habilitado", detail: "As pessoas do órgão podem autorizar a própria conexão. Só consultas." };
  if (!app.released) {
    return { label: "Não liberado", detail: app.policy.enabled ? "O órgão habilitou, mas a liberação do LiciGov Pro não está vigente. Ninguém consegue usar." : "Ainda não liberado pelo LiciGov Pro para este órgão." };
  }
  if (app.state === "policy_off") return { label: "Desligado", detail: "Libere antes a conexão de assistentes na política do órgão." };
  if (app.state === "flag_off") return { label: "Desligado", detail: "A conexão com assistentes não está liberada para este órgão." };
  return { label: "Desligado", detail: "Liberado para este órgão, à espera da decisão da administração." };
}
