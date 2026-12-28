import type { Metadata } from "next";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { CHATS_PAGE_SIZE, getAssistant } from "@/server/accountant-portal/assistant";
import { changeChatAction, rateAnswerAction, removeChatAction } from "@/server/accountant-portal/assistant-actions";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Assistant } from "@/components/portal-contador/assistant";

export const metadata: Metadata = { title: "Assistente de IA" };

/** Assistente de IA (seção 8.7): perguntas do trabalho contábil com a fonte oficial. A conversa aberta fica na URL. */
export default async function PortalContadorAssistente({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePortalScreen("contador.assistente");
  const sp = await searchParams;
  const param = (name: string) => (Array.isArray(sp[name]) ? sp[name][0] : sp[name]);
  const q = param("q") ?? "";
  const home = await getAssistant(scopeOf(ctx), ctx.office, { chatId: param("conversa"), q, page: Number(param("pagina")) || 1 }, { usage: canPortal(ctx, "contador.assistente.uso.ver") });
  return (
    <PageContainer>
      <PageHeader title="Assistente de IA" />
      <Assistant
        officeId={ctx.office.id}
        home={home}
        pageSize={CHATS_PAGE_SIZE}
        q={q}
        actions={canPortal(ctx, "contador.assistente.perguntar") ? { change: changeChatAction, remove: removeChatAction, rate: rateAnswerAction } : undefined}
        canRemoveShared={ctx.role === "responsavel"}
      />
    </PageContainer>
  );
}
