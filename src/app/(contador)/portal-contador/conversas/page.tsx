import type { Metadata } from "next";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { chatDirectory, chatPulse, getChat, getChatHome, listChats } from "@/server/accountant-portal/chat";
import { changeChatAction, createChatTaskAction, deleteChatAction, keepChatFileAction, openChatAction, restrictChatAction, revealMessageAction } from "@/server/accountant-portal/chat-actions";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import type { ChatActions } from "@/components/portal-contador/chat-context";
import { ChatNav, NoNumber } from "@/components/portal-contador/chat-nav";
import { filterParams, readFilters } from "@/components/portal-contador/chat-path";
import { ChatWorkspace } from "@/components/portal-contador/chat-workspace";

export const metadata: Metadata = { title: "Conversas do WhatsApp" };
/** Excluir uma conversa ou marcar um contato como particular apaga também os arquivos dela. */
export const maxDuration = 60;

/**
 * ConnectInter: as conversas do WhatsApp do escritório (seção 8.9). Os filtros e a conversa aberta ficam no endereço; a
 * página traz tudo pronto, e daí em diante a tela se atualiza sozinha.
 */
export default async function PortalContadorConversas({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePortalScreen("contador.conversas");
  const sp = await searchParams;
  const one = (name: string) => [sp[name]].flat()[0];
  const scope = scopeOf(ctx);
  const at = new Date().getTime();
  // Antes dos dados: o que chegar enquanto eles são lidos aparece na próxima pergunta.
  const pulse = await chatPulse(scope);
  const directory = chatDirectory(scope);
  const chatId = one("conversa");
  const filters = readFilters(one);
  const [home, list, open] = await Promise.all([getChatHome(scope, directory), listChats(scope, filters, directory), chatId ? getChat(scope, chatId, directory) : undefined]);
  const settings = canPortal(ctx, "contador.conversas.ajustes.ver");
  if (!home.channels.length) {
    return (
      <PageContainer>
        <PageHeader title="Conversas do WhatsApp" />
        <ChatNav active="conversas" settings={settings} className="mb-4" />
        <NoNumber settings={settings} />
      </PageContainer>
    );
  }
  const attends = canPortal(ctx, "contador.conversas.atender");
  const restricts = canPortal(ctx, "contador.conversas.reservar");
  const actions: ChatActions = {
    ...(attends ? { open: openChatAction, change: changeChatAction } : {}),
    ...(attends && canPortal(ctx, "contador.documentos.organizar") ? { keep: keepChatFileAction } : {}),
    ...(attends && canPortal(ctx, "contador.tarefas.executar") ? { task: createChatTaskAction } : {}),
    ...(restricts ? { restrict: restrictChatAction, remove: deleteChatAction, reveal: revealMessageAction } : {}),
  };
  return <ChatWorkspace key={ctx.office.id} officeId={ctx.office.id} myName={ctx.user.name} home={home} start={{ at, pulse, key: filterParams(filters).toString(), list, chatId, open }} actions={actions} />;
}
