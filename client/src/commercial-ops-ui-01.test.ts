/**
 * COMMERCIAL-OPS-UI-01 — interface mínima da recuperação excepcional de acesso (D2) no Control Center.
 * Modelo puro (disponibilidade, ações por estado) + garantias estáticas: só Owner na navegação, sem token de convite na tela,
 * atestação nunca pré-marcada, paridade de mensagens com o servidor e nenhuma API nova.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ACCESS_RECOVERY_MESSAGES, ACCESS_RECOVERY_CODES } from "../../server/domain/tenantAccessRecovery";
import {
  ELIGIBILITY_MESSAGES, RECOVERY_STATE_LABELS, countActiveOwners, eligibilityMessage, offeredActions, recoveryAvailability, validateRecoveryForm,
  type RecoveryState,
} from "./components/control-center/accessRecoveryModel";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const PAGE = "client/src/pages/control-center/ControlCenterAccessRecovery.tsx";

describe("disponibilidade (indisponível sem dois Owners ativos)", () => {
  it("conta Owners pela capacidade platform.owner", () => {
    expect(countActiveOwners(undefined)).toBe(0);
    expect(countActiveOwners([{ capabilities: ["platform.owner"] }, { capabilities: ["commercial.manage"] }])).toBe(1);
    expect(countActiveOwners([{ capabilities: ["platform.owner"] }, { capabilities: ["platform.owner", "finance.manage"] }])).toBe(2);
  });

  it("um Owner só ⇒ indisponível, com mensagem do segundo Owner; dois ⇒ disponível", () => {
    const one = recoveryAvailability({ isOwner: true, governed: true, ownerCount: 1 });
    expect(one.available).toBe(false);
    if (!one.available) {
      expect(one.reason).toBe("second-owner-required");
      expect(one.message).toContain("SEGUNDO Owner");
      expect(one.message).toContain("Nenhuma pessoa nem conta técnica");
    }
    expect(recoveryAvailability({ isOwner: true, governed: true, ownerCount: 0 }).available).toBe(false);
    expect(recoveryAvailability({ isOwner: true, governed: true, ownerCount: 2 }).available).toBe(true);
  });

  it("fail-closed: sem governança, sem ser Owner ou sem contagem conhecida ⇒ indisponível", () => {
    const reasons = [
      recoveryAvailability({ isOwner: true, governed: false, ownerCount: 3 }),
      recoveryAvailability({ isOwner: false, governed: true, ownerCount: 3 }),
      recoveryAvailability({ isOwner: true, governed: true, ownerCount: undefined }),
    ].map((a) => (a.available ? "available" : a.reason));
    expect(reasons).toEqual(["not-governed", "not-owner", "owners-unknown"]);
  });
});

describe("ações oferecidas por estado", () => {
  const st = (state: RecoveryState, extra: object = {}) => ({ state, eligibility: null, activeOwners: 2, requestedBy: null, confirmedBy: null, ...extra });
  it("sem status ou com menos de dois Owners nada é oferecido", () => {
    expect(Object.values(offeredActions(undefined, 1)).some(Boolean)).toBe(false);
    expect(Object.values(offeredActions(st("none", { activeOwners: 1 }), 1)).some(Boolean)).toBe(false);
  });
  it("none/revoked/expired/executed permitem nova solicitação; requested só confirma por OUTRO Owner", () => {
    for (const s of ["none", "revoked", "expired", "executed"] as RecoveryState[]) expect(offeredActions(st(s), 1).request).toBe(true);
    expect(offeredActions(st("requested", { requestedBy: 1 }), 1)).toMatchObject({ confirm: false, confirmBlockedSameActor: true, revoke: true, request: false });
    expect(offeredActions(st("requested", { requestedBy: 1 }), 2)).toMatchObject({ confirm: true, confirmBlockedSameActor: false });
  });
  it("confirmed oferece convite e revogação; nenhum outro estado oferece convite", () => {
    expect(offeredActions(st("confirmed", { requestedBy: 1, confirmedBy: 2 }), 1)).toMatchObject({ issueInvitation: true, revoke: true, confirm: false });
    for (const s of ["none", "requested", "executed", "revoked", "expired"] as RecoveryState[]) expect(offeredActions(st(s), 1).issueInvitation).toBe(false);
  });
});

describe("formulário e mensagens", () => {
  it("valida órgão, e-mail, referência e justificativa nos mesmos mínimos do servidor", () => {
    expect(validateRecoveryForm({ organizationId: "", email: "a@b.co" }, false)).toMatch(/órgão/);
    expect(validateRecoveryForm({ organizationId: "0", email: "a@b.co" }, false)).toMatch(/órgão/);
    expect(validateRecoveryForm({ organizationId: "12", email: "nao-e-email" }, false)).toMatch(/e-mail/);
    expect(validateRecoveryForm({ organizationId: "12", email: "a@b.co" }, false)).toBeNull();
    expect(validateRecoveryForm({ organizationId: "12", email: "a@b.co", reference: "curta", justification: "x".repeat(20) }, true)).toMatch(/referência/);
    expect(validateRecoveryForm({ organizationId: "12", email: "a@b.co", reference: "x".repeat(8), justification: "curta" }, true)).toMatch(/justificativa/);
    expect(validateRecoveryForm({ organizationId: "12", email: "a@b.co", reference: "x".repeat(8), justification: "x".repeat(20) }, true)).toBeNull();
  });

  it("textos de elegibilidade são idênticos aos do servidor (todos os códigos)", () => {
    for (const c of Object.values(ACCESS_RECOVERY_CODES)) {
      expect(ELIGIBILITY_MESSAGES[c], c).toBe(ACCESS_RECOVERY_MESSAGES[c]);
      expect(eligibilityMessage(c)).toBe(ACCESS_RECOVERY_MESSAGES[c]);
    }
    expect(eligibilityMessage(null)).toBeNull();
    expect(eligibilityMessage("OUTRO")).toBeNull();
  });

  it("todos os estados do domínio têm rótulo", () => {
    expect(Object.keys(RECOVERY_STATE_LABELS).sort()).toEqual(["confirmed", "executed", "expired", "none", "requested", "revoked"]);
  });
});

describe("garantias estáticas da tela", () => {
  it("rota e navegação: rota protegida por admin de plataforma; link só para platform.owner", () => {
    const app = read("client/src/App.tsx");
    expect(app).toContain('<Route path={"/admin/recuperacao-acesso"} component={ControlCenterAccessRecoveryRoute} />');
    expect(app).toMatch(/const ControlCenterAccessRecoveryRoute = withPlatformAdmin\(/);
    expect(read("client/src/components/control-center/AdminLayout.tsx")).toMatch(/path: "\/admin\/recuperacao-acesso"[^}]*capability: "platform\.owner"/);
  });

  it("reaproveita as APIs entregues, sem procedure nova nem acesso a tenant", () => {
    const src = code(PAGE);
    const procs = new Set((src.match(/trpc\.controlCenter\.[A-Za-z.]+/g) ?? []).map((p) => p.replace(/\.(use\w+|invalidate)$/, "")));
    expect([...procs].sort()).toEqual([
      "trpc.controlCenter.accessRecovery.confirm", "trpc.controlCenter.accessRecovery.issueInvitation", "trpc.controlCenter.accessRecovery.request",
      "trpc.controlCenter.accessRecovery.revoke", "trpc.controlCenter.accessRecovery.status", "trpc.controlCenter.staff.list",
    ]);
    expect(src).not.toMatch(/trpc\.(organizations|admin)\./);
    expect(src).not.toMatch(/process\.env|localStorage|sessionStorage/);
  });

  it("a atestação de independência é declaração pessoal: nunca pré-marcada nem marcada por código", () => {
    const src = code(PAGE);
    expect(src).toMatch(/useState\(false\)/);
    expect(src).toMatch(/const \[attest, setAttest\] = useState\(false\)/);
    expect(src.match(/setAttest\(true\)/g)).toBeNull();
    expect(src).toMatch(/onCheckedChange=\{\(v\) => setAttest\(v === true\)\}/);
    expect(src).toMatch(/disabled=\{busy \|\| !attest\}/);
    expect(src).toMatch(/if \(actError\(\) \|\| !attest\) return;/);
    expect(src.match(/attestIndependentPerson: true/g)?.length).toBe(1);
  });

  it("o token do convite não é exibido nem solicitado pela tela", () => {
    const src = code(PAGE).replace(/skipToken/g, "");
    expect(src).not.toMatch(/token/i);
    expect(src).toMatch(/segue só por e-mail/);
  });

  it("auditoria: chave de idempotência descartada após sucesso, atestação/campos zerados a cada mudança de ato, revogar sempre possível", () => {
    const src = code(PAGE);
    for (const a of ["request", "confirm", "revoke"]) expect(src).toContain(`keys.current.delete("${a}")`);
    expect(src).toMatch(/useEffect\(\(\) => \{ setAttest\(false\); setReference\(""\); setJustification\(""\); \}, \[s\?\.state, s\?\.revision, s\?\.requestedBy, target\]\)/);
    expect(src).toMatch(/useEffect\(\(\) => \{ if \(!actions\.confirm\) setAttest\(false\); \}, \[actions\.confirm\]\)/);
    expect(src).toMatch(/revoke: offered\.revoke/);
    // O quadro que contém o botão "Revogar" não pode ser escondido pela inelegibilidade (as ações já são filtradas acima).
    expect(src).toContain("{s && showActForm && (");
    expect(src).toContain("skipToken");
    expect(src).not.toMatch(/organizationId: 1,/);
    expect(src).toContain('/\\s*\\(ACCESS_RECOVERY_[A-Z_]+\\)\\s*$/');
  });
});
