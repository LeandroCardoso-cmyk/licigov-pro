-- 0328 — Institutional Templates: dimensão de escopo NATUREZA DO OBJETO no binding (coexistência dos modelos de contrato).
--
-- Contrato: server/domain/institutionalTemplates/binding.ts (BindingScope.nature) e
-- docs/audits/DOC_MODELS_RECONCILIATION_2026-12.md §14 (OPERATIONAL-CLOSURE-01, Frente A).
--
-- O que muda (ADITIVO; só a tabela deste bounded context — NENHUM DDL em pai produtivo):
--  institutional_template_bindings:
--   - scope_nature varchar(64) NOT NULL DEFAULT '' ('' = não especificado, como as demais chaves);
--   - active_scope_key (GERADA, STORED, colação binária) passa a incluir a natureza SÓ quando informada:
--       concat_ws('|', document_kind, scope_modality, scope_form, scope_platform, scope_regime, scope_criterion)
--       || if(scope_nature = '', '', concat('|n:', scope_nature))
--     ⇒ as chaves de TODAS as linhas existentes (natureza '') ficam BYTE A BYTE IGUAIS às da 0317; a chave continua INJETIVA
--     (o separador `|` é reservado e recusado nos valores; o prefixo `n:` distingue a natureza). Tamanho 352 → 420.
--   - UNIQUE(organization_id, active_scope_key) recriado com o MESMO nome `uq_itb_active_scope`.
--  Nenhuma linha é reescrita por regra de negócio; nada é inferido (natureza dos bindings existentes permanece '').
--
-- HD-26: nenhuma FK criada/alterada/removida. Nenhum CASCADE.
-- REPLAY-SAFE: cada passo é guardado por INFORMATION_SCHEMA (reaplicar = no-op); estado parcial é completado pela reaplicação.
-- Alterar a coluna GERADA reconstrói a tabela (ALGORITHM=COPY); a tabela é pequena.
-- ROLLBACK lógico: coluna aditiva com DEFAULT; o build anterior a ignora. Reverter a expressão só é seguro se nenhum binding ativo
-- diferir apenas pela natureza (consulta de verificação no plano de aplicação).
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_itpl0328_apply`
--> statement-breakpoint
CREATE PROCEDURE `_itpl0328_apply`()
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND COLUMN_NAME = 'scope_nature') = 0 THEN
    ALTER TABLE `institutional_template_bindings` ADD COLUMN `scope_nature` varchar(64) NOT NULL DEFAULT '' AFTER `scope_criterion`;
  END IF;
  IF (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND COLUMN_NAME = 'active_scope_key' AND GENERATION_EXPRESSION LIKE '%scope_nature%') = 0 THEN
    IF (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND INDEX_NAME = 'uq_itb_active_scope') > 0 THEN
      ALTER TABLE `institutional_template_bindings` DROP INDEX `uq_itb_active_scope`;
    END IF;
    ALTER TABLE `institutional_template_bindings`
      MODIFY COLUMN `active_scope_key` varchar(420) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
        GENERATED ALWAYS AS (if((`active` = 1),concat(concat_ws('|',`document_kind`,`scope_modality`,`scope_form`,`scope_platform`,`scope_regime`,`scope_criterion`),if((`scope_nature` = ''),'',concat('|n:',`scope_nature`))),NULL)) STORED;
  END IF;
  IF (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND INDEX_NAME = 'uq_itb_active_scope') = 0 THEN
    ALTER TABLE `institutional_template_bindings` ADD CONSTRAINT `uq_itb_active_scope` UNIQUE (`organization_id`, `active_scope_key`);
  END IF;
END
--> statement-breakpoint
CALL `_itpl0328_apply`()
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_itpl0328_apply`
