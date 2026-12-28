-- 0331 — Control Center: despesas do fornecedor, câmbio declarado e atribuição do uso de IA (EXP-V21, frente D).
--
-- ADITIVO: duas tabelas novas (back-office do fornecedor, nunca do órgão cliente) e seis colunas NULÁVEIS em ai_usage_ledger.
-- NULL nas colunas novas = linha anterior à medição; não há preenchimento retroativo e NULL não participa da unicidade.
-- Sem FK. REPLAY-SAFE: CREATE TABLE IF NOT EXISTS e ALTERs guardados por INFORMATION_SCHEMA (reaplicar = no-op).
-- ROLLBACK lógico: o build anterior ignora tabelas e colunas.
CREATE TABLE IF NOT EXISTS `platform_expenses` (
	`id` int AUTO_INCREMENT NOT NULL,
	`vendor` varchar(160) NOT NULL,
	`description` varchar(255) NOT NULL,
	`category` varchar(24) NOT NULL,
	`behavior` varchar(8) NOT NULL,
	`recurrence` varchar(10) NOT NULL,
	`allocation` varchar(8) NOT NULL,
	`client_id` int,
	`ai_provider` varchar(32),
	`currency` char(3) NOT NULL,
	`amount_cents` bigint NOT NULL,
	`fx_brl_per_usd_micro` bigint,
	`fx_source` varchar(120),
	`fx_reference_on` varchar(10),
	`competence` varchar(7) NOT NULL,
	`competence_end` varchar(7),
	`source` varchar(16) NOT NULL DEFAULT 'manual',
	`document_ref` varchar(100),
	`status` varchar(16) NOT NULL DEFAULT 'active',
	`status_reason` varchar(500),
	`row_version` int NOT NULL DEFAULT 0,
	`created_by_user_id` int NOT NULL,
	`updated_by_user_id` int,
	`idempotency_key` varchar(64) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3),
	CONSTRAINT `platform_expenses_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_platform_expenses_idempotency` UNIQUE(`idempotency_key`),
	INDEX `idx_platform_expenses_competence` (`competence`,`status`),
	INDEX `idx_platform_expenses_client` (`client_id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `platform_fx_premises` (
	`competence` varchar(7) NOT NULL,
	`brl_per_usd_micro` bigint NOT NULL,
	`source` varchar(120) NOT NULL,
	`reference_on` varchar(10) NOT NULL,
	`row_version` int NOT NULL DEFAULT 0,
	`updated_by_user_id` int NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3),
	CONSTRAINT `platform_fx_premises_competence` PRIMARY KEY(`competence`)
);
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_aul0331_apply`
--> statement-breakpoint
CREATE PROCEDURE `_aul0331_apply`()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_ledger' AND COLUMN_NAME = 'execution_key') THEN
    ALTER TABLE `ai_usage_ledger` ADD COLUMN `execution_key` varchar(64);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_ledger' AND COLUMN_NAME = 'module_code') THEN
    ALTER TABLE `ai_usage_ledger` ADD COLUMN `module_code` varchar(32);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_ledger' AND COLUMN_NAME = 'process_ref') THEN
    ALTER TABLE `ai_usage_ledger` ADD COLUMN `process_ref` varchar(64);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_ledger' AND COLUMN_NAME = 'latency_ms') THEN
    ALTER TABLE `ai_usage_ledger` ADD COLUMN `latency_ms` int;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_ledger' AND COLUMN_NAME = 'outcome') THEN
    ALTER TABLE `ai_usage_ledger` ADD COLUMN `outcome` varchar(16);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_ledger' AND COLUMN_NAME = 'attempts') THEN
    ALTER TABLE `ai_usage_ledger` ADD COLUMN `attempts` int;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_ledger' AND INDEX_NAME = 'uq_aul_execution_key') THEN
    ALTER TABLE `ai_usage_ledger` ADD CONSTRAINT `uq_aul_execution_key` UNIQUE (`execution_key`);
  END IF;
END
--> statement-breakpoint
CALL `_aul0331_apply`()
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_aul0331_apply`
