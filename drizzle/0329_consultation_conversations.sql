-- 0329 — Tira Dúvidas: conversa contínua pessoal e anexo pontual (EXP-V21, frente E).
--
-- Contrato: server/domain/assistantConversation.ts e docs/architecture/BUSINESS_DOMAIN_TIRAR_DUVIDAS.md.
--
-- O que muda (ADITIVO; só o bounded context da consulta institucional):
--  - consultation_conversations (nova): cabeçalho da conversa, PESSOAL (órgão + usuário), sem conteúdo;
--  - consultation_attachments (nova): texto extraído do anexo + hash. O arquivo original NÃO é armazenado;
--  - institutional_consultations: conversation_id e conversation_turn, ambas NULÁVEIS, e UNIQUE(conversa, turno).
--    Consultas existentes ficam com NULL (consulta avulsa) e não são reescritas; NULL não participa da unicidade.
--
-- HD-26: nenhuma FK criada/alterada/removida. Nenhum CASCADE.
-- REPLAY-SAFE: CREATE TABLE IF NOT EXISTS e ALTERs guardados por INFORMATION_SCHEMA (reaplicar = no-op).
-- ROLLBACK lógico: tabelas e colunas aditivas; o build anterior as ignora.
CREATE TABLE IF NOT EXISTS `consultation_conversations` (
	`id` varchar(20) NOT NULL,
	`organization_id` int NOT NULL,
	`user_id` int NOT NULL,
	`title` varchar(200) NOT NULL DEFAULT '',
	`turn_count` int NOT NULL DEFAULT 0,
	`process_id` varchar(20),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`last_message_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `consultation_conversations_id` PRIMARY KEY(`id`),
	INDEX `idx_consultation_conversations_owner` (`organization_id`,`user_id`,`last_message_at`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `consultation_attachments` (
	`id` varchar(32) NOT NULL,
	`organization_id` int NOT NULL,
	`user_id` int NOT NULL,
	`conversation_id` varchar(20),
	`file_name` varchar(255) NOT NULL,
	`mime_type` varchar(120) NOT NULL,
	`size_bytes` int NOT NULL,
	`content_hash` varchar(64) NOT NULL,
	`status` varchar(20) NOT NULL,
	`status_detail` varchar(500) NOT NULL DEFAULT '',
	`pages_total` int,
	`pages_with_text` int,
	`blocks` json,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `consultation_attachments_id` PRIMARY KEY(`id`),
	INDEX `idx_consultation_attachments_conversation` (`organization_id`,`user_id`,`conversation_id`)
);
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_conv0329_apply`
--> statement-breakpoint
CREATE PROCEDURE `_conv0329_apply`()
BEGIN
  DECLARE has_conv INT DEFAULT 0;
  DECLARE has_turn INT DEFAULT 0;
  DECLARE has_uq INT DEFAULT 0;
  SELECT COUNT(*) INTO has_conv FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_consultations' AND COLUMN_NAME = 'conversation_id';
  SELECT COUNT(*) INTO has_turn FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_consultations' AND COLUMN_NAME = 'conversation_turn';
  IF has_conv = 0 THEN
    ALTER TABLE `institutional_consultations` ADD COLUMN `conversation_id` varchar(20);
  END IF;
  IF has_turn = 0 THEN
    ALTER TABLE `institutional_consultations` ADD COLUMN `conversation_turn` int;
  END IF;
  SELECT COUNT(*) INTO has_uq FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_consultations' AND INDEX_NAME = 'uq_institutional_consultations_turn';
  IF has_uq = 0 THEN
    ALTER TABLE `institutional_consultations` ADD CONSTRAINT `uq_institutional_consultations_turn` UNIQUE (`conversation_id`,`conversation_turn`);
  END IF;
END
--> statement-breakpoint
CALL `_conv0329_apply`()
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_conv0329_apply`
