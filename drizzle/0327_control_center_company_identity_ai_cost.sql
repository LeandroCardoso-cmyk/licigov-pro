-- ADMIN-UX-03 — LiciGov Control Center (identidade do fornecedor e custos de IA). ADITIVA e NÃO destrutiva:
--  1) `platform_company_profile` (tabela NOVA, linha única id = 1): identidade empresarial do FORNECEDOR (razão social,
--     CNPJ, endereço, representante, contatos, logotipo por chave de storage + SHA-256, condições comerciais padrão).
--     Começa vazia: nenhum dado é presumido ou importado.
--  2) `ai_usage_ledger.reasoning_tokens` e `.cached_input_tokens` (colunas NOVAS, anuláveis): dimensões faturáveis à
--     parte, gravadas daqui em diante. Linhas existentes ficam NULL (sem backfill; o medidor segue append-only).
--  3) `commercial_proposals.conditions_json`, `.issuer_snapshot_json`, `.issuer_snapshot_sha256` (colunas NOVAS,
--     anuláveis): condições desta proposta e identidade do fornecedor congelada no envio. Propostas existentes ficam NULL
--     (nunca preenchidas retroativamente com dados atuais).
-- ROLLBACK lógico: o código anterior ignora tabela/colunas novas; nada existente é alterado, renomeado ou removido.
CREATE TABLE `platform_company_profile` (
	`id` int NOT NULL,
	`legal_name` varchar(200) NOT NULL,
	`trade_name` varchar(200),
	`cnpj` varchar(14) NOT NULL,
	`legal_rep_name` varchar(160),
	`legal_rep_role` varchar(120),
	`cep` varchar(8),
	`street` varchar(200),
	`street_number` varchar(20),
	`complement` varchar(120),
	`district` varchar(120),
	`city` varchar(120),
	`uf` varchar(2),
	`commercial_email` varchar(254),
	`phone` varchar(11),
	`website` varchar(254),
	`default_conditions_json` text,
	`logo_file_key` varchar(255),
	`logo_sha256` varchar(64),
	`logo_mime_type` varchar(32),
	`logo_size` int,
	`logo_updated_at` datetime(3),
	`row_version` int NOT NULL DEFAULT 0,
	`updated_by_user_id` int,
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3),
	CONSTRAINT `platform_company_profile_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `ai_usage_ledger` ADD `reasoning_tokens` int;--> statement-breakpoint
ALTER TABLE `ai_usage_ledger` ADD `cached_input_tokens` int;--> statement-breakpoint
ALTER TABLE `commercial_proposals` ADD `conditions_json` text;--> statement-breakpoint
ALTER TABLE `commercial_proposals` ADD `issuer_snapshot_json` text;--> statement-breakpoint
ALTER TABLE `commercial_proposals` ADD `issuer_snapshot_sha256` varchar(64);