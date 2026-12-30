-- 0333 — MCP Gateway: habilitação por órgão E aplicativo (MCP-REAL-READINESS-02).
--
-- ADITIVO: uma tabela nova e uma coluna NULÁVEL em mcp_connections. Nenhuma linha é criada: sem linha, o aplicativo controlado
-- (hoje, o ChatGPT) fica desligado no órgão. Conexão anterior fica com `grant_key` NULL: não muda nada para o Claude e não vale para
-- aplicativo controlado.
-- Sem FK. REPLAY-SAFE: CREATE TABLE IF NOT EXISTS e ALTER guardado por INFORMATION_SCHEMA (reaplicar = no-op).
-- ROLLBACK lógico: o build anterior ignora a tabela e a coluna, e recusa o ChatGPT. Antes de voltar a um build anterior, desligue a
-- liberação do aplicativo no órgão: ver "Voltar atrás" em docs/architecture/MCP_APP_TENANT_CONTROL.md.
CREATE TABLE IF NOT EXISTS `mcp_org_app_policies` (
	`organization_id` int NOT NULL,
	`client_id` varchar(255) NOT NULL,
	`enabled` boolean NOT NULL DEFAULT false,
	`scopes` json NOT NULL,
	`row_version` int NOT NULL DEFAULT 0,
	`general_row_version` int NOT NULL DEFAULT 0,
	`updated_by_user_id` int NOT NULL,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `mcp_org_app_policies_organization_id_client_id_pk` PRIMARY KEY(`organization_id`,`client_id`)
);
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_mcp0333_apply`
--> statement-breakpoint
CREATE PROCEDURE `_mcp0333_apply`()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'mcp_connections' AND COLUMN_NAME = 'grant_key') THEN
    ALTER TABLE `mcp_connections` ADD COLUMN `grant_key` char(64);
  END IF;
END
--> statement-breakpoint
CALL `_mcp0333_apply`()
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_mcp0333_apply`
