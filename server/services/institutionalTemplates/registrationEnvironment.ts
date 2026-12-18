/**
 * CD-PROG-01-REGISTRATION-DESTINATION-FIX — ambiente do PROCESSO para a verificação de destino do registro técnico de candidatas. Lê o MESMO
 * `APP_ENV` resolvido pela configuração central (`server/config/env.ts`); isolado aqui só para que os testes simulem o ambiente sem disparar as
 * exigências de boot de outros módulos. Nenhum parâmetro do operador participa.
 */
import { APP_ENV } from "../../config/env";

export function registrationAppEnv(): string | null {
  return APP_ENV ?? null;
}
