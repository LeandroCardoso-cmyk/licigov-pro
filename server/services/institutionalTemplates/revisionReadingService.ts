/**
 * DOC-UX-01 — Leitura documental de UMA revisão exata (somente leitura). Reutiliza o workflow (tenant + RBAC + revisão do
 * próprio órgão) e o registro de catálogos; a projeção é a função pura `buildTemplateReadingView`.
 *
 * Sem efeitos colaterais: nada é persistido, composto, emitido ou publicado; nenhuma IA é chamada; nenhum processo é lido;
 * nenhuma condição é avaliada nem alternativa escolhida. Funciona em qualquer estado da revisão (inclusive DRAFT, antes da
 * aprovação), sem valores de contexto.
 */
import { buildTemplateReadingView, type TemplateReadingView } from "../../domain/institutionalTemplates/readingView";
import type { TemplateWorkflowPorts, WorkflowContext } from "./ports";
import { InstitutionalTemplatesWorkflow } from "./workflowService";

export const READING_NO_SIDE_EFFECTS = Object.freeze({
  persisted: false, composed: false, aiCalled: false, officialDocumentCreated: false, issued: false, published: false, processTouched: false,
} as const);

export interface RevisionReading {
  /** Identificação INEQUÍVOCA da revisão lida (mesmos campos que selam aprovação/publicação). */
  readonly revision: {
    readonly id: string; readonly identityId: string; readonly revision: number; readonly status: string;
    readonly semanticHash: string; readonly hashVersion: string; readonly catalogVersion: string; readonly astSchema: string;
  };
  readonly documentKind: string;
  readonly view: TemplateReadingView;
  readonly sideEffects: typeof READING_NO_SIDE_EFFECTS;
}

export class TemplateRevisionReadingService {
  private readonly wf: InstitutionalTemplatesWorkflow;
  constructor(private readonly ports: TemplateWorkflowPorts) { this.wf = new InstitutionalTemplatesWorkflow(ports); }

  async read(ctx: WorkflowContext, revisionId: string): Promise<RevisionReading> {
    const { identity, revision } = await this.wf.getRevision(ctx, revisionId);
    const catalog = this.ports.catalog.byVersion(revision.variableCatalogVersion);
    const schema = (revision.ast as { schema?: unknown }).schema;
    return {
      revision: {
        id: revision.id, identityId: revision.identityId, revision: revision.revision, status: revision.status,
        semanticHash: revision.semanticHash, hashVersion: revision.hashVersion, catalogVersion: revision.variableCatalogVersion,
        astSchema: typeof schema === "string" ? schema : "?",
      },
      documentKind: identity.documentKind,
      view: buildTemplateReadingView(revision.ast, catalog),
      sideEffects: READING_NO_SIDE_EFFECTS,
    };
  }
}
