-- 0332 — Central de Julgamento Inteligente (EXP-V21, frente A): processo em análise, documentos, páginas lidas e registros versionados.
--
-- ADITIVO: quatro tabelas novas; nada existente é alterado. O módulo nasce desligado por órgão (FF_JUDGMENT_CENTRAL).
-- Sem FK. REPLAY-SAFE: CREATE TABLE IF NOT EXISTS com índices embutidos (reaplicar = no-op).
-- ROLLBACK lógico: o build anterior ignora as tabelas.
CREATE TABLE IF NOT EXISTS `judgment_document_pages` (
	`organization_id` int NOT NULL,
	`document_id` varchar(20) NOT NULL,
	`page` smallint unsigned NOT NULL,
	`state` varchar(20) NOT NULL,
	`confidence` smallint unsigned,
	`text` mediumtext NOT NULL,
	`read_at` datetime(3) NOT NULL,
	CONSTRAINT `uq_jp_doc_page` UNIQUE(`organization_id`,`document_id`,`page`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `judgment_documents` (
	`id` varchar(20) NOT NULL,
	`organization_id` int NOT NULL,
	`workspace_id` varchar(20) NOT NULL,
	`bidder_key` varchar(20) NOT NULL DEFAULT '',
	`role` varchar(24) NOT NULL,
	`lot` varchar(40) NOT NULL DEFAULT '',
	`file_name` varchar(255) NOT NULL,
	`mime_type` varchar(160) NOT NULL,
	`size_bytes` bigint NOT NULL,
	`sha256` varchar(64) NOT NULL,
	`storage_key` varchar(512) NOT NULL,
	`status` varchar(12) NOT NULL,
	`pages_total` smallint unsigned,
	`reader_version` varchar(40) NOT NULL DEFAULT '',
	`failure_code` varchar(40),
	`lease_token` varchar(36),
	`lease_until` datetime(3),
	`supersedes_id` varchar(20),
	`superseded_by_id` varchar(20),
	`created_by` int NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `judgment_documents_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_jd_ws_scope_hash` UNIQUE(`organization_id`,`workspace_id`,`bidder_key`,`role`,`lot`,`sha256`),
	INDEX `ix_jd_org_ws` (`organization_id`,`workspace_id`,`bidder_key`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `judgment_records` (
	`id` varchar(20) NOT NULL,
	`organization_id` int NOT NULL,
	`workspace_id` varchar(20) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`entity_key` varchar(80) NOT NULL,
	`revision` int NOT NULL,
	`payload` json NOT NULL,
	`payload_hash` varchar(64) NOT NULL,
	`origin` varchar(8) NOT NULL,
	`actor_user_id` int NOT NULL,
	`correlation_id` varchar(64) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `judgment_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_jr_entity_revision` UNIQUE(`organization_id`,`workspace_id`,`kind`,`entity_key`,`revision`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `judgment_workspaces` (
	`id` varchar(20) NOT NULL,
	`organization_id` int NOT NULL,
	`process_id` varchar(20) NOT NULL,
	`origin` varchar(10) NOT NULL,
	`created_by` int NOT NULL,
	`correlation_id` varchar(64) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `judgment_workspaces_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_jw_org_process` UNIQUE(`organization_id`,`process_id`)
);
