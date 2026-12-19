-- ADMIN-6 — LiciGov Control Center (fechamento pré-comercial). ADITIVA e NÃO destrutiva:
--  1) `platform_security_tickets` (tabela NOVA + 1 índice): tíquetes de USO ÚNICO da equipe da plataforma — desafio da
--     2ª etapa do login com consumo atômico e limite de tentativas compartilhado entre instâncias; autorização de cadastro
--     do MFA emitida pelo Owner quando a política obrigatória estiver ligada. Só hashes são persistidos (nenhum segredo,
--     código ou senha).
--  2) `commercial_contracts.terminated_on` (coluna NOVA, anulável): data de calendário do encerramento do contrato
--     comercial, gravada daqui em diante. Linhas existentes ficam NULL (sem reconciliação automática; o código usa a
--     data da última atualização como referência conservadora quando ausente).
-- Nenhum dado existente é alterado. Compatível com o build anterior (tabela e coluna novas ignoradas). Replay-safe pelo
-- ledger do Drizzle. ROLLBACK lógico: reverter o código; tabela e coluna podem permanecer sem efeito (sem DDL de reversão).
CREATE TABLE `platform_security_tickets` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`ticket_hash` varchar(64) NOT NULL,
	`purpose` varchar(24) NOT NULL,
	`user_id` int NOT NULL,
	`token_version` int NOT NULL,
	`issued_by_user_id` int,
	`reason` varchar(500),
	`attempts` int NOT NULL DEFAULT 0,
	`expires_at` datetime(3) NOT NULL,
	`consumed_at` datetime(3),
	`revoked_at` datetime(3),
	`correlation_id` varchar(64),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `platform_security_tickets_id` PRIMARY KEY(`id`),
	CONSTRAINT `platform_security_tickets_hash` UNIQUE(`ticket_hash`)
);
--> statement-breakpoint
ALTER TABLE `commercial_contracts` ADD `terminated_on` varchar(10);--> statement-breakpoint
CREATE INDEX `idx_pst_user_purpose_created` ON `platform_security_tickets` (`user_id`,`purpose`,`created_at`);