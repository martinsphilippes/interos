import "server-only";
/**
 * Sugestões do assistente nas telas internas, por duas portas com a mesma chave e o mesmo alcance: a action
 * `getAgentSuggestions`, ao abrir a tela, só com as das regras; e a rota /api/sugestoes, no clique, também com as da IA.
 *
 * subjectId: comercial → ID do usuário; implantacao → ID do projeto; suporte → ID do chamado;
 * cs → ID do cliente; executivo → competência AAAA-MM.
 */
import { z } from "zod";
import type { PermissionKey } from "@/domain/permissions";
import type { CurrentUser } from "@/domain/types";
import { runAgent } from "@/server/ai/agents";
import type { AgentKind, AgentRun } from "@/server/ai/types";
import { BusinessError, canSeeHref } from "@/server/auth/session";
import { assertCsClientAccess } from "@/server/cs/access";
import { assertProjectAccess } from "@/server/implementation/access";
import { assertTicketAccess } from "@/server/support/access";

/** Seção de sugestões da tela dona de cada assistente (viewGuards `?kind=` do catálogo). */
export const AGENT_KEY = {
  comercial: "vendas.central.sugestoes.ver",
  implantacao: "implantacao.projetos.sugestoes.ver",
  suporte: "suporte.chamados.sugestoes.ver",
  cs: "cs.carteira.sugestoes.ver",
  executivo: "gestao.cockpit.sugestoes.ver",
} as const satisfies Record<AgentKind, PermissionKey>;

/** Quem chama já exigiu AGENT_KEY[kind]; aqui entra o alcance: de quais registros a pessoa pode ver sugestões. */
export async function suggestionsFor(user: CurrentUser, kind: AgentKind, subjectId: unknown, { useLlm }: { useLlm: boolean }): Promise<AgentRun> {
  const subject = z.string().trim().min(1, "Informe o registro").max(200).parse(subjectId);
  // Carteira de outro vendedor: só com escopo da Central de Vendas maior que "meus" (≡ gestores, no padrão).
  if (kind === "comercial" && subject !== user.id && (user.permissions.scopes["vendas.central"] ?? "meus") === "meus") {
    throw new BusinessError("Você só pode ver as sugestões da sua própria carteira");
  }
  // Registro fora do escopo da tela dona (A29): o assistente não monta o contexto (T8).
  if (kind === "implantacao") await assertProjectAccess(user, subject);
  if (kind === "suporte") await assertTicketAccess(user, subject);
  if (kind === "cs") await assertCsClientAccess(user, subject, "cs.carteira");
  const run = await runAgent(kind, subject, { useLlm, actor: { id: user.id, name: user.name } });
  if (!run) throw new BusinessError("Registro não encontrado para o assistente");
  // Link de sugestão para tela que o usuário não abre (ex.: /marketing/prospeccao para quem não tem Marketing)
  // sai sem o link: a sugestão continua, mas não leva ao aviso de acesso negado.
  return { ...run, suggestions: run.suggestions.map((s) => (s.href && !canSeeHref(user, s.href) ? { ...s, href: undefined } : s)) };
}
