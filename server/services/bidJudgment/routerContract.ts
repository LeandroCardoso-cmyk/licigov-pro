/** Só o TIPO das rotas da Central, como a raiz as expõe sob `judgment`. A tela depende deste contrato, não da raiz. */
import { router } from "../../_core/trpc";
import { judgmentRouter } from "../../routers/bidJudgmentRouter";

const _contract = router({ judgment: judgmentRouter });
export type JudgmentAppRouter = typeof _contract;
