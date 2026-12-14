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
-- UNICIDADE CONTÍNUA (CONTRACTUAL-CLOSURE-01): coluna, chave gerada e UNIQUE mudam num ÚNICO `ALTER TABLE` (DDL atômico do
-- MySQL 8+/9): não existe janela em que a tabela fique sem `uq_itb_active_scope`. `ALGORITHM=COPY, LOCK=SHARED` explícitos: a cópia
-- bloqueia ESCRITAS concorrentes da aplicação durante a reconstrução (leituras seguem) e falha em vez de degradar se o servidor não
-- puder honrar o bloqueio. A tabela é pequena (vínculos por órgão).
-- REPLAY-SAFE: guardado por INFORMATION_SCHEMA (reaplicar = no-op). Estados parciais (só alcançáveis por intervenção manual, pois
-- o ALTER é atômico) são completados por ramos específicos, cada um também num único ALTER.
-- ROLLBACK lógico: coluna aditiva com DEFAULT; o build anterior a ignora. Reverter a expressão só é seguro se nenhum binding ativo
-- diferir apenas pela natureza (consulta de verificação no plano de aplicação).
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_itpl0328_apply`
--> statement-breakpoint
CREATE PROCEDURE `_itpl0328_apply`()
BEGIN
  DECLARE has_col INT DEFAULT 0;
  DECLARE new_expr INT DEFAULT 0;
  DECLARE has_uq INT DEFAULT 0;
  SELECT COUNT(*) INTO has_col FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND COLUMN_NAME = 'scope_nature';
  SELECT COUNT(*) INTO new_expr FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND COLUMN_NAME = 'active_scope_key' AND GENERATION_EXPRESSION LIKE '%scope_nature%';
  SELECT COUNT(*) INTO has_uq FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'institutional_template_bindings' AND INDEX_NAME = 'uq_itb_active_scope';
  IF has_col = 0 AND has_uq > 0 THEN
    -- Caminho normal (0327 → 0328): tudo num único ALTER atômico.
    ALTER TABLE `institutional_template_bindings`
      ADD COLUMN `scope_nature` varchar(64) NOT NULL DEFAULT '' AFTER `scope_criterion`,
      DROP INDEX `uq_itb_active_scope`,
      MODIFY COLUMN `active_scope_key` varchar(420) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
        GENERATED ALWAYS AS (if((`active` = 1),concat(concat_ws('|',`document_kind`,`scope_modality`,`scope_form`,`scope_platform`,`scope_regime`,`scope_criterion`),if((`scope_nature` = ''),'',concat('|n:',`scope_nature`))),NULL)) STORED,
      ADD CONSTRAINT `uq_itb_active_scope` UNIQUE (`organization_id`, `active_scope_key`),
      ALGORITHM=COPY, LOCK=SHARED;
  ELSEIF has_col = 0 THEN
    ALTER TABLE `institutional_template_bindings`
      ADD COLUMN `scope_nature` varchar(64) NOT NULL DEFAULT '' AFTER `scope_criterion`,
      MODIFY COLUMN `active_scope_key` varchar(420) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
        GENERATED ALWAYS AS (if((`active` = 1),concat(concat_ws('|',`document_kind`,`scope_modality`,`scope_form`,`scope_platform`,`scope_regime`,`scope_criterion`),if((`scope_nature` = ''),'',concat('|n:',`scope_nature`))),NULL)) STORED,
      ADD CONSTRAINT `uq_itb_active_scope` UNIQUE (`organization_id`, `active_scope_key`),
      ALGORITHM=COPY, LOCK=SHARED;
  ELSEIF new_expr = 0 AND has_uq > 0 THEN
    ALTER TABLE `institutional_template_bindings`
      DROP INDEX `uq_itb_active_scope`,
      MODIFY COLUMN `active_scope_key` varchar(420) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
        GENERATED ALWAYS AS (if((`active` = 1),concat(concat_ws('|',`document_kind`,`scope_modality`,`scope_form`,`scope_platform`,`scope_regime`,`scope_criterion`),if((`scope_nature` = ''),'',concat('|n:',`scope_nature`))),NULL)) STORED,
      ADD CONSTRAINT `uq_itb_active_scope` UNIQUE (`organization_id`, `active_scope_key`),
      ALGORITHM=COPY, LOCK=SHARED;
  ELSEIF new_expr = 0 THEN
    ALTER TABLE `institutional_template_bindings`
      MODIFY COLUMN `active_scope_key` varchar(420) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
        GENERATED ALWAYS AS (if((`active` = 1),concat(concat_ws('|',`document_kind`,`scope_modality`,`scope_form`,`scope_platform`,`scope_regime`,`scope_criterion`),if((`scope_nature` = ''),'',concat('|n:',`scope_nature`))),NULL)) STORED,
      ADD CONSTRAINT `uq_itb_active_scope` UNIQUE (`organization_id`, `active_scope_key`),
      ALGORITHM=COPY, LOCK=SHARED;
  ELSEIF has_uq = 0 THEN
    ALTER TABLE `institutional_template_bindings` ADD CONSTRAINT `uq_itb_active_scope` UNIQUE (`organization_id`, `active_scope_key`);
  END IF;
END
--> statement-breakpoint
CALL `_itpl0328_apply`()
--> statement-breakpoint
DROP PROCEDURE IF EXISTS `_itpl0328_apply`