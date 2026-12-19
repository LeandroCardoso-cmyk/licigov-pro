-- ADMIN-2 — Gestão comercial do LiciGov Control Center (back-office do fornecedor).
-- ADITIVA e NÃO destrutiva: 4 tabelas novas (commercial_client_interactions, commercial_proposals, commercial_contracts,
-- commercial_files) e colunas ANULÁVEIS em company_documents (SHA-256, validade de calendário, chave de versão, chave de
-- idempotência do upload, arquivamento lógico, correlação) com UNIQUE sobre colunas NULL em TODAS as linhas existentes —
-- o MySQL admite múltiplos NULL sob UNIQUE: nenhuma linha legada é lida, reescrita, reinterpretada ou apagada.
-- Valores monetários em CENTAVOS inteiros (BIGINT). Contratos comerciais separados de `contracts` (tenant).
-- Compatível com o build anterior (tabelas/colunas novas ignoradas por ele). Replay-safe pelo ledger do Drizzle.
-- ROLLBACK lógico: reverter o código; as estruturas novas podem permanecer sem efeito (sem DDL de reversão).
CREATE TABLE `commercial_client_interactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`client_id` int NOT NULL,
	`kind` varchar(24) NOT NULL,
	`occurred_on` varchar(10) NOT NULL,
	`summary` text NOT NULL,
	`next_step` varchar(500),
	`next_step_on` varchar(10),
	`created_by_user_id` int NOT NULL,
	`idempotency_key` varchar(64) NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `commercial_client_interactions_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_client_interactions_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `commercial_contracts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`client_id` int NOT NULL,
	`proposal_id` int,
	`contract_number` varchar(64) NOT NULL,
	`object` text NOT NULL,
	`signed_on` varchar(10),
	`starts_on` varchar(10),
	`ends_on` varchar(10),
	`total_cents` bigint NOT NULL,
	`monthly_cents` bigint,
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`status_reason` varchar(500),
	`row_version` int NOT NULL DEFAULT 0,
	`created_by_user_id` int NOT NULL,
	`updated_by_user_id` int,
	`idempotency_key` varchar(64) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3),
	CONSTRAINT `commercial_contracts_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_contracts_client_number` UNIQUE(`client_id`,`contract_number`),
	CONSTRAINT `commercial_contracts_proposal_id` UNIQUE(`proposal_id`),
	CONSTRAINT `commercial_contracts_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `commercial_files` (
	`id` int AUTO_INCREMENT NOT NULL,
	`entity_type` varchar(32) NOT NULL,
	`entity_id` int NOT NULL,
	`client_id` int NOT NULL,
	`file_key` varchar(255) NOT NULL,
	`file_name` varchar(255) NOT NULL,
	`mime_type` varchar(100) NOT NULL,
	`file_size` int NOT NULL,
	`file_sha256` varchar(64) NOT NULL,
	`uploaded_by_user_id` int NOT NULL,
	`idempotency_key` varchar(64) NOT NULL,
	`archived_at` datetime(3),
	`archived_by_user_id` int,
	`archive_reason` varchar(500),
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `commercial_files_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_files_file_key` UNIQUE(`file_key`),
	CONSTRAINT `commercial_files_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `commercial_proposals` (
	`id` int AUTO_INCREMENT NOT NULL,
	`client_id` int NOT NULL,
	`sequence_no` int NOT NULL,
	`title` varchar(255) NOT NULL,
	`scope` text,
	`modules_json` text,
	`amount_cents` bigint NOT NULL,
	`billing_period` varchar(16) NOT NULL,
	`term_months` int,
	`valid_until` varchar(10),
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`status_reason` varchar(500),
	`sent_at` datetime(3),
	`decided_at` datetime(3),
	`row_version` int NOT NULL DEFAULT 0,
	`created_by_user_id` int NOT NULL,
	`updated_by_user_id` int,
	`idempotency_key` varchar(64) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3),
	CONSTRAINT `commercial_proposals_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_proposals_client_sequence` UNIQUE(`client_id`,`sequence_no`),
	CONSTRAINT `commercial_proposals_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
ALTER TABLE `company_documents` ADD `file_sha256` varchar(64);--> statement-breakpoint
ALTER TABLE `company_documents` ADD `valid_until` varchar(10);--> statement-breakpoint
ALTER TABLE `company_documents` ADD `version_key` varchar(64);--> statement-breakpoint
ALTER TABLE `company_documents` ADD `upload_idempotency_key` varchar(64);--> statement-breakpoint
ALTER TABLE `company_documents` ADD `archived_at` datetime(3);--> statement-breakpoint
ALTER TABLE `company_documents` ADD `archived_by_user_id` int;--> statement-breakpoint
ALTER TABLE `company_documents` ADD `archive_reason` varchar(500);--> statement-breakpoint
ALTER TABLE `company_documents` ADD `correlation_id` varchar(64);--> statement-breakpoint
ALTER TABLE `company_documents` ADD CONSTRAINT `company_documents_version_key` UNIQUE(`version_key`);--> statement-breakpoint
ALTER TABLE `company_documents` ADD CONSTRAINT `company_documents_upload_idempotency_key` UNIQUE(`upload_idempotency_key`);--> statement-breakpoint
CREATE INDEX `idx_cci_client` ON `commercial_client_interactions` (`client_id`,`occurred_on`);--> statement-breakpoint
CREATE INDEX `idx_cci_next_step` ON `commercial_client_interactions` (`next_step_on`);--> statement-breakpoint
CREATE INDEX `idx_cct_status` ON `commercial_contracts` (`status`);--> statement-breakpoint
CREATE INDEX `idx_cf_entity` ON `commercial_files` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `idx_cf_client` ON `commercial_files` (`client_id`);--> statement-breakpoint
CREATE INDEX `idx_cp_status` ON `commercial_proposals` (`status`);