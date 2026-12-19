-- ADMIN-4 — LiciGov Control Center: segurança da equipe da plataforma e medidor de uso de IA (back-office do fornecedor).
-- ADITIVA e NÃO destrutiva: 2 tabelas NOVAS — platform_user_mfa (MFA TOTP opcional da equipe da plataforma; segredo
-- CIFRADO, recuperação só por hash) e ai_usage_ledger (medidor append-only: tokens reportados pelo provider e custo
-- estimado gravado no registro com a versão da tabela de preços). Nenhuma tabela existente é alterada; ai_usage_tracking
-- (legado, sem escritor) permanece intocada. Sem linha de MFA ⇒ login exatamente como antes (ninguém é bloqueado).
-- Compatível com o build anterior (tabelas novas ignoradas). Replay-safe pelo ledger do Drizzle.
-- ROLLBACK lógico: reverter o código; as tabelas novas podem permanecer sem efeito (sem DDL de reversão).
CREATE TABLE `ai_usage_ledger` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organization_id` int,
	`user_id` int,
	`source` varchar(24) NOT NULL,
	`task` varchar(60),
	`provider` varchar(40),
	`model` varchar(80),
	`usage_reported` tinyint NOT NULL DEFAULT 0,
	`input_tokens` int,
	`output_tokens` int,
	`cost_micro_usd` bigint,
	`price_version` varchar(32),
	`correlation_id` varchar(64),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `ai_usage_ledger_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `platform_user_mfa` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`status` varchar(16) NOT NULL,
	`secret_ciphertext` varchar(255) NOT NULL,
	`key_version` int NOT NULL DEFAULT 1,
	`last_used_step` bigint,
	`recovery_codes` json NOT NULL,
	`enabled_at` datetime(3),
	`row_version` int NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `platform_user_mfa_id` PRIMARY KEY(`id`),
	CONSTRAINT `platform_user_mfa_user` UNIQUE(`user_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_aul_created` ON `ai_usage_ledger` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_aul_org_created` ON `ai_usage_ledger` (`organization_id`,`created_at`);