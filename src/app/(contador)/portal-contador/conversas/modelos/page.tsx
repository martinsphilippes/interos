import type { Metadata } from "next";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { createChatTemplateAction, createStandardTemplatesAction, syncChatTemplatesAction } from "@/server/accountant-portal/chat-actions";
import { getTemplateAccounts } from "@/server/accountant-portal/chat-settings";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { ChatNav, NoNumber } from "@/components/portal-contador/chat-nav";
import { ChatTemplates } from "@/components/portal-contador/chat-templates";

export const metadata: Metadata = { title: "Modelos de mensagem" };
/** Mandar os quatro modelos prontos são quatro pedidos à Meta, um deles com arquivo. */
export const maxDuration = 60;

/** ConnectInter: os modelos de mensagem do escritório na Meta (seção 8.9). */
export default async function ModelosDeMensagem() {
  const ctx = await requirePortalScreen("contador.conversas");
  const accounts = await getTemplateAccounts(scopeOf(ctx));
  const settings = canPortal(ctx, "contador.conversas.ajustes.ver");
  return (
    <PageContainer>
      <PageHeader title="Modelos de mensagem" description="Para começar uma conversa, ou responder depois de 24 horas, o WhatsApp só entrega textos que a Meta aprovou." />
      <ChatNav active="modelos" settings={settings} className="mb-4" />
      {accounts.length ? (
        <ChatTemplates
          key={ctx.office.id}
          officeId={ctx.office.id}
          accounts={accounts}
          settings={settings}
          actions={canPortal(ctx, "contador.conversas.criar-modelo") ? { create: createChatTemplateAction, standards: createStandardTemplatesAction, sync: syncChatTemplatesAction } : undefined}
        />
      ) : (
        <NoNumber settings={settings} />
      )}
    </PageContainer>
  );
}
