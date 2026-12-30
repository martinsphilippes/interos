import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CHAT_NUMBERS_DEFAULT } from "@/domain/partners/office-chat";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import {
  createStandardTemplatesAction,
  labelNumberAction,
  removeQuickReplyAction,
  restrictChatAction,
  saveChatSettingsAction,
  saveQuickReplyAction,
  startNumberAction,
  turnOffNumberAction,
} from "@/server/accountant-portal/chat-actions";
import { getSettingsHome } from "@/server/accountant-portal/chat-settings";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { ChatNav } from "@/components/portal-contador/chat-nav";
import { CHAT_PATH } from "@/components/portal-contador/chat-path";
import { ChatSettings } from "@/components/portal-contador/chat-settings";

export const metadata: Metadata = { title: "Ajustes do WhatsApp" };
/** Desligar um número e mandar os modelos esperam pela resposta da Meta. */
export const maxDuration = 60;

/**
 * ConnectInter: os ajustes do escritório (seção 8.9). É também a página para onde a Meta devolve quem autorizou um número: o
 * código dela chega no endereço, a tela o troca pela conta e limpa o endereço.
 */
export default async function AjustesDoWhatsapp({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePortalScreen("contador.conversas");
  if (!canPortal(ctx, "contador.conversas.ajustes.ver")) redirect(CHAT_PATH);
  const sp = await searchParams;
  const one = (name: string) => [sp[name]].flat()[0];
  const [code, state] = [one("code"), one("state")];
  const back = code && state ? { code, state } : one("error") || one("error_reason") ? ("desistiu" as const) : undefined;
  const home = await getSettingsHome(scopeOf(ctx), ctx.office.chatNumbers ?? CHAT_NUMBERS_DEFAULT);
  return (
    <PageContainer>
      <PageHeader title="Ajustes do WhatsApp" description="Os números do escritório, como a equipe atende e quanto se usou no mês." />
      <ChatNav active="ajustes" settings className="mb-4" />
      <ChatSettings
        key={ctx.office.id}
        officeId={ctx.office.id}
        home={home}
        back={back}
        actions={{
          start: startNumberAction,
          turnOff: turnOffNumberAction,
          rename: labelNumberAction,
          standards: createStandardTemplatesAction,
          save: saveChatSettingsAction,
          saveReply: saveQuickReplyAction,
          removeReply: removeQuickReplyAction,
          restrict: restrictChatAction,
        }}
      />
    </PageContainer>
  );
}
