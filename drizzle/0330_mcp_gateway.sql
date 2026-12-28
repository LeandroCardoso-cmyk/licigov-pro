-- 0330 — MCP Gateway: política do órgão, conexões por pessoa, códigos, tokens e trilha de acesso (EXP-V21, frente B).
--
-- ADITIVO: cinco tabelas novas. Sem linha em mcp_org_policies = conexão negada. Código e token só como hash.
-- Sem FK. REPLAY-SAFE: CREATE TABLE IF NOT EXISTS com índices embutidos (reaplicar = no-op).
-- ROLLBACK lógico: o build anterior ignora as tabelas.
CREATE TABLE IF NOT EXISTS `mcp_access_log` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organization_id` int NOT NULL,
	`user_id` int NOT NULL,
	`connection_id` varchar(36) NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`tool` varchar(64) NOT NULL,
	`outcome` varchar(16) NOT NULL,
	`error_code` varchar(48),
	`object_ref` varchar(128),
	`correlation_id` varchar(64) NOT NULL,
	`duration_ms` int NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `mcp_access_log_id` PRIMARY KEY(`id`),
	INDEX `idx_mcp_access_org` (`organization_id`,`created_at`),
	INDEX `idx_mcp_access_connection` (`connection_id`,`created_at`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_authorization_codes` (
	`code_hash` char(64) NOT NULL,
	`connection_id` varchar(36) NOT NULL,
	`organization_id` int NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`redirect_uri` varchar(512) NOT NULL,
	`code_challenge` varchar(128) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`consumed_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `mcp_authorization_codes_code_hash` PRIMARY KEY(`code_hash`),
	CONSTRAINT `uq_mcp_codes_connection` UNIQUE(`connection_id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_connections` (
	`id` varchar(36) NOT NULL,
	`organization_id` int NOT NULL,
	`user_id` int NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`client_name` varchar(120) NOT NULL,
	`scopes` json NOT NULL,
	`resource` varchar(255) NOT NULL,
	`session_amr` json,
	`token_version` int NOT NULL,
	`status` varchar(16) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`expires_at` datetime(3) NOT NULL,
	`last_used_at` datetime(3),
	`revoked_at` datetime(3),
	`revoked_by_user_id` int,
	`revoked_reason` varchar(64),
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	CONSTRAINT `mcp_connections_id` PRIMARY KEY(`id`),
	INDEX `idx_mcp_connections_org` (`organization_id`,`status`),
	INDEX `idx_mcp_connections_user` (`user_id`,`status`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_org_policies` (
	`organization_id` int NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`write_enabled` boolean NOT NULL DEFAULT false,
	`row_version` int NOT NULL DEFAULT 0,
	`updated_by_user_id` int NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `mcp_org_policies_organization_id` PRIMARY KEY(`organization_id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `mcp_tokens` (
	`token_hash` char(64) NOT NULL,
	`connection_id` varchar(36) NOT NULL,
	`organization_id` int NOT NULL,
	`kind` varchar(8) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`consumed_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `mcp_tokens_token_hash` PRIMARY KEY(`token_hash`),
	INDEX `idx_mcp_tokens_connection` (`connection_id`,`kind`),
	INDEX `idx_mcp_tokens_expires` (`expires_at`)
);
