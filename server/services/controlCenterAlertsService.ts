/**
 * ADMIN-4 — alertas do back-office do fornecedor: lista na tela (sempre) e enfileiramento IDEMPOTENTE no
 * `email_outbox` (somente com a política `CONTROL_CENTER_ALERT_EMAILS_ENABLED`, desligada por padrão, e por ação do
 * Owner). Este serviço NÃO envia nada: o envio é do dispatcher do outbox, com o provider configurado no ambiente
 * (em desenvolvimento/testes, `console`/`fake`).
 *
 * Destinatários: equipe da plataforma com a capacidade da área do alerta (financeiro ⇒ `finance.manage`; licenças ⇒
 * `licensing.manage`), resolvida pela autoridade efetiva de cada conta. Chave do e-mail = alerta + destinatário: reexecutar
 * não duplica; o mesmo fato não volta a gerar e-mail; fato novo (ex.: outra data) gera.
 */
import { inArray } from "drizzle-orm";
import { emailOutbox } from "../../drizzle/schema";
import { EMAIL_CONFIG } from "../config/email";
import { getControlCenterPolicyConfig } from "../config/controlCenter";
import {
  alertEmailIdempotencyKey, computeControlCenterAlerts, CONTROL_CENTER_ALERT_LABELS, type ControlCenterAlert, type ControlCenterAlertType,
} from "../domain/controlCenterAlerts";
import { hasPlatformCapability, type PlatformCapability } from "../domain/platformCapabilities";
import { calendarDateInSaoPaulo } from "../domain/licenseResolution";
import { getAlertSnapshot } from "../db/controlCenterInsights";
import { insertControlCenterAudit, requireControlCenterDb, type ControlCenterActor } from "../db/controlCenterShared";
import { listPlatformStaff, loadPlatformAuthority } from "../db/platformAuthority";
import { enqueueEmail } from "./email/emailOutboxService";

export const ALERT_CAPABILITY: Record<ControlCenterAlertType, PlatformCapability> = {
  contract_expiring: "finance.manage",
  invoice_overdue: "finance.manage",
  commitment_low_balance: "finance.manage",
  license_expiring: "licensing.manage",
  // Coerência contrato × cliente × licença (COMMERCIAL-GOVERNANCE-FAST-01 D3): só painel, área de licenciamento.
  license_without_client: "licensing.manage",
  license_without_active_contract: "licensing.manage",
  client_not_active_with_license: "licensing.manage",
};

/** Alertas de coerência são informativos e exclusivos do painel: não geram mensagem externa nova. */
export const PANEL_ONLY_ALERT_TYPES: ReadonlySet<ControlCenterAlertType> = new Set<ControlCenterAlertType>([
  "license_without_client", "license_without_active_contract", "client_not_active_with_license",
]);

export class ControlCenterAlertsDisabledError extends Error {
  constructor() {
    super("O envio de alertas por e-mail está desligado (CONTROL_CENTER_ALERT_EMAILS_ENABLED). Os alertas seguem visíveis no painel.");
    this.name = "ControlCenterAlertsDisabledError";
  }
}

export async function listActiveAlerts(now: Date = new Date()): Promise<ControlCenterAlert[]> {
  return computeControlCenterAlerts(await getAlertSnapshot(now), calendarDateInSaoPaulo(now));
}

/** Alertas visíveis para quem tem a capacidade de cada área. */
export function alertsVisibleTo(alerts: readonly ControlCenterAlert[], can: (c: PlatformCapability) => boolean): ControlCenterAlert[] {
  return alerts.filter((a) => can(ALERT_CAPABILITY[a.type]));
}

/**
 * Enfileira os e-mails dos alertas ativos (Owner). Numa transação: lê as chaves já existentes, insere as novas (as
 * repetidas são no-op pela UNIQUE do outbox) e audita a contagem. Devolve quantos alertas, destinatários e e-mails NOVOS.
 */
export async function enqueueAlertEmails(actor: ControlCenterActor, now: Date = new Date()) {
  if (!getControlCenterPolicyConfig().alertEmailsEnabled) throw new ControlCenterAlertsDisabledError();
  const alerts = (await listActiveAlerts(now)).filter((a) => !PANEL_ONLY_ALERT_TYPES.has(a.type));
  const staff = await listPlatformStaff();
  const recipients: Array<{ userId: number; email: string; can: (c: PlatformCapability) => boolean }> = [];
  for (const member of staff) {
    if (!member.email) continue;
    const authority = await loadPlatformAuthority(member.id, "admin");
    recipients.push({ userId: member.id, email: member.email, can: (c) => hasPlatformCapability(authority, c) });
  }
  const messages = alerts.flatMap((alert) =>
    recipients.filter((r) => r.can(ALERT_CAPABILITY[alert.type])).map((r) => ({
      recipient: r.email,
      idempotencyKey: alertEmailIdempotencyKey(alert.key, r.userId),
      payload: { typeLabel: CONTROL_CENTER_ALERT_LABELS[alert.type], title: alert.title, detail: alert.detail, url: `${EMAIL_CONFIG.appBaseUrl}${alert.href}` },
    })));
  const db = await requireControlCenterDb();
  return db.transaction(async (tx) => {
    const keys = messages.map((m) => m.idempotencyKey);
    const existing = keys.length
      ? new Set((await tx.select({ k: emailOutbox.idempotencyKey }).from(emailOutbox).where(inArray(emailOutbox.idempotencyKey, keys))).map((r) => r.k))
      : new Set<string>();
    const fresh = messages.filter((m) => !existing.has(m.idempotencyKey));
    for (const m of fresh) {
      await enqueueEmail({
        messageType: "control_center_alert", templateKey: "control_center_alert", recipient: m.recipient,
        payload: m.payload, idempotencyKey: m.idempotencyKey, correlationId: actor.correlationId,
      }, tx);
    }
    await insertControlCenterAudit(tx, actor, {
      operation: "control_center_alerts_enqueued", alerts: alerts.length, recipients: recipients.length, enqueued: fresh.length,
      alreadyEnqueued: messages.length - fresh.length,
    });
    return { alerts: alerts.length, recipients: recipients.length, enqueued: fresh.length, alreadyEnqueued: messages.length - fresh.length };
  });
}
