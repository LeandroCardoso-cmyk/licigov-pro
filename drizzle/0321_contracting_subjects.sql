-- 0321 — PROMPT 15: registro de identidade do SUJEITO DE CONTRATAÇÃO (Processo Licitatório × Contratação Direta).
--
-- ADITIVA e NÃO destrutiva: cria UMA tabela nova; nenhuma tabela/linha existente é alterada; SEM backfill na migration
-- (a reconciliação do legado é um passo operacional separado, com preflight somente leitura:
-- `scripts/ops/contracting-subject-reconcile.ts`, `pnpm ops:contracting-subject-reconcile`). Compatível com o build anterior (que não lê nem grava a tabela) e com o
-- novo build antes da reconciliação (ids não registrados resolvem só quando existem em UM domínio do órgão — fail-closed).
-- Replay-safe via ledger do Drizzle. ROLLBACK lógico: DROP TABLE `contracting_subjects` (perde apenas o registro; os dados
-- de domínio não dependem dele) — DDL manual não incluída.
CREATE TABLE `contracting_subjects` (
	`subject_id` varchar(20) NOT NULL,
	`organization_id` int,
	`subject_kind` varchar(16),
	`registration` varchar(16) NOT NULL,
	`evidence` varchar(24),
	`detail` varchar(255) NOT NULL DEFAULT '',
	`correlation_id` varchar(64) NOT NULL DEFAULT '',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `contracting_subjects_subject_id` PRIMARY KEY(`subject_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_contracting_subjects_org_kind` ON `contracting_subjects` (`organization_id`,`subject_kind`);