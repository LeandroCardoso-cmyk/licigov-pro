-- ADMIN-1 — Fundação do LiciGov Control Center (back-office do fornecedor).
-- ADITIVA e NÃO destrutiva: 3 tabelas novas (commercial_clients, licensed_module_events, platform_capability_grants),
-- colunas ANULÁVEIS ou com DEFAULT em licensed_modules/proposal_requests e índices. Nenhum dado existente é lido,
-- reescrito, deduplicado ou apagado.
-- Unicidade da licença vigente: UNIQUE(current_key) com current_key NULL em TODAS as linhas existentes — o MySQL admite
-- múltiplos NULL sob UNIQUE, portanto a migration NÃO falha se houver duplicidades históricas e NÃO escolhe qual licença
-- histórica prevalece (pares ambíguos ficam BLOCKED_DATA_RECONCILIATION na aplicação; ver server/domain/licenseResolution.ts).
-- Compatível com o build anterior (colunas novas ignoradas por ele). Replay-safe pelo ledger do Drizzle.
-- ROLLBACK lógico: reverter o código; as estruturas novas podem permanecer sem efeito (sem DDL de reversão).
CREATE TABLE `commercial_clients` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organization_id` int,
	`legal_name` varchar(255) NOT NULL,
	`cnpj` varchar(14),
	`esfera` varchar(16) NOT NULL DEFAULT 'municipal',
	`uf` varchar(2),
	`municipio` varchar(100),
	`commercial_status` varchar(24) NOT NULL DEFAULT 'prospect',
	`contact_name` varchar(255),
	`contact_role` varchar(150),
	`contact_email` varchar(320),
	`contact_phone` varchar(30),
	`notes` text,
	`creation_idempotency_key` varchar(64),
	`row_version` int NOT NULL DEFAULT 0,
	`created_by_user_id` int NOT NULL,
	`updated_by_user_id` int,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3),
	CONSTRAINT `commercial_clients_id` PRIMARY KEY(`id`),
	CONSTRAINT `commercial_clients_organization_id` UNIQUE(`organization_id`),
	CONSTRAINT `commercial_clients_cnpj` UNIQUE(`cnpj`),
	CONSTRAINT `commercial_clients_creation_idempotency_key` UNIQUE(`creation_idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `licensed_module_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`licensed_module_id` varchar(20) NOT NULL,
	`organization_id` int NOT NULL,
	`business_domain_code` varchar(50) NOT NULL,
	`action` varchar(24) NOT NULL,
	`before_json` text,
	`after_json` text NOT NULL,
	`reason` varchar(500),
	`actor_user_id` int NOT NULL,
	`idempotency_key` varchar(64),
	`request_hash` varchar(64) NOT NULL DEFAULT '',
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `licensed_module_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `licensed_module_events_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `platform_capability_grants` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` int NOT NULL,
	`capability` varchar(40) NOT NULL,
	`active_key` varchar(80),
	`grant_source` varchar(24) NOT NULL,
	`granted_by_user_id` int,
	`granted_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`revoked_by_user_id` int,
	`revoked_at` datetime(3),
	`reason` varchar(500),
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	CONSTRAINT `platform_capability_grants_id` PRIMARY KEY(`id`),
	CONSTRAINT `platform_capability_grants_active_key` UNIQUE(`active_key`)
);
--> statement-breakpoint
ALTER TABLE `licensed_modules` ADD `current_key` varchar(80);--> statement-breakpoint
ALTER TABLE `licensed_modules` ADD `commercial_status` varchar(24);--> statement-breakpoint
ALTER TABLE `licensed_modules` ADD `row_version` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `licensed_modules` ADD `reactivated_at` datetime(3);--> statement-breakpoint
ALTER TABLE `licensed_modules` ADD `updated_at` datetime(3);--> statement-breakpoint
ALTER TABLE `licensed_modules` ADD `updated_by_user_id` int;--> statement-breakpoint
ALTER TABLE `proposal_requests` ADD `commercial_client_id` int;--> statement-breakpoint
ALTER TABLE `licensed_modules` ADD CONSTRAINT `licensed_modules_current_key` UNIQUE(`current_key`);--> statement-breakpoint
CREATE INDEX `idx_commercial_clients_status` ON `commercial_clients` (`commercial_status`);--> statement-breakpoint
CREATE INDEX `idx_lme_org_domain` ON `licensed_module_events` (`organization_id`,`business_domain_code`,`id`);--> statement-breakpoint
CREATE INDEX `idx_pcg_user` ON `platform_capability_grants` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_proposal_requests_commercial_client` ON `proposal_requests` (`commercial_client_id`);