-- ADMIN-3 — Financeiro do fornecedor no LiciGov Control Center (back-office da empresa; nunca ERP do órgão cliente).
-- ADITIVA e NÃO destrutiva: 4 tabelas NOVAS (commercial_commitments, commercial_commitment_movements, commercial_invoices,
-- commercial_receipts); nenhuma tabela existente é alterada. Valores em CENTAVOS inteiros (BIGINT). Os empenhos legados em
-- proposal_requests (ADMIN-0.1) não são lidos, migrados nem reinterpretados (sem presunção de escala monetária).
-- Compatível com o build anterior (tabelas novas ignoradas por ele). Replay-safe pelo ledger do Drizzle.
-- ROLLBACK lógico: reverter o código; as tabelas novas podem permanecer sem efeito (sem DDL de reversão).
CREATE TABLE `commercial_commitment_movements` (
	`id` int AUTO_INCREMENT NOT NULL,
	`commitment_id` int NOT NULL,
	`client_id` int NOT NULL,
	`kind` varchar(16) NOT NULL,
	`amount_cents` bigint NOT NULL,
	`occurred_on` varchar(10) NOT NULL,
	`reason` varchar(500),
	`created_by_user_id` int NOT NULL,
	`idempotency_key` varchar(64) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `commercial_commitment_movements_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_commitment_movements_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `commercial_commitments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`client_id` int NOT NULL,
	`contract_id` int NOT NULL,
	`commitment_number` varchar(64) NOT NULL,
	`issued_on` varchar(10) NOT NULL,
	`original_cents` bigint NOT NULL,
	`notes` varchar(500),
	`row_version` int NOT NULL DEFAULT 0,
	`created_by_user_id` int NOT NULL,
	`idempotency_key` varchar(64) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `commercial_commitments_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_commitments_contract_number` UNIQUE(`contract_id`,`commitment_number`),
	CONSTRAINT `commercial_commitments_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `commercial_invoices` (
	`id` int AUTO_INCREMENT NOT NULL,
	`client_id` int NOT NULL,
	`contract_id` int NOT NULL,
	`commitment_id` int NOT NULL,
	`competence` varchar(7) NOT NULL,
	`invoice_number` varchar(64) NOT NULL,
	`issued_on` varchar(10) NOT NULL,
	`due_on` varchar(10),
	`gross_cents` bigint NOT NULL,
	`iss_cents` bigint NOT NULL DEFAULT 0,
	`irrf_cents` bigint NOT NULL DEFAULT 0,
	`inss_cents` bigint NOT NULL DEFAULT 0,
	`csrf_cents` bigint NOT NULL DEFAULT 0,
	`other_withholding_cents` bigint NOT NULL DEFAULT 0,
	`net_cents` bigint NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'issued',
	`status_reason` varchar(500),
	`active_competence_key` varchar(32),
	`active_invoice_number_key` varchar(64),
	`row_version` int NOT NULL DEFAULT 0,
	`created_by_user_id` int NOT NULL,
	`updated_by_user_id` int,
	`idempotency_key` varchar(64) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3),
	CONSTRAINT `commercial_invoices_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_invoices_active_number` UNIQUE(`active_invoice_number_key`),
	CONSTRAINT `commercial_invoices_active_competence_key` UNIQUE(`active_competence_key`),
	CONSTRAINT `commercial_invoices_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `commercial_receipts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`invoice_id` int NOT NULL,
	`client_id` int NOT NULL,
	`received_on` varchar(10) NOT NULL,
	`amount_cents` bigint NOT NULL,
	`reference` varchar(100),
	`status` varchar(16) NOT NULL DEFAULT 'confirmed',
	`status_reason` varchar(500),
	`created_by_user_id` int NOT NULL,
	`updated_by_user_id` int,
	`idempotency_key` varchar(64) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3),
	CONSTRAINT `commercial_receipts_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_receipts_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE INDEX `idx_ccmm_commitment` ON `commercial_commitment_movements` (`commitment_id`);--> statement-breakpoint
CREATE INDEX `idx_ccm_client` ON `commercial_commitments` (`client_id`);--> statement-breakpoint
CREATE INDEX `idx_cinv_number` ON `commercial_invoices` (`invoice_number`);--> statement-breakpoint
CREATE INDEX `idx_cinv_contract` ON `commercial_invoices` (`contract_id`,`competence`);--> statement-breakpoint
CREATE INDEX `idx_cinv_commitment` ON `commercial_invoices` (`commitment_id`);--> statement-breakpoint
CREATE INDEX `idx_cinv_client` ON `commercial_invoices` (`client_id`);--> statement-breakpoint
CREATE INDEX `idx_crc_invoice` ON `commercial_receipts` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `idx_crc_client` ON `commercial_receipts` (`client_id`);