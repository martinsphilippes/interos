import type { Metadata } from "next";
import { can, requireScreen } from "@/server/auth/session";
import { getAutoMessagesAdmin, getChannelEventsAdmin, getChannelHealth, getQueuesAdmin, getQuickRepliesAdmin, getTemplatesAdmin } from "@/server/conversations/queries";
import { getWhatsappCredentials } from "@/server/integrations/whatsapp-credentials";
import { getIntegration, getWhatsappIntegration } from "@/server/integrations/status";
import { PageContainer } from "@/components/layout/page-container";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { ChannelsStatus } from "@/components/conversations/channels-status";
import { QueuesAdminView } from "@/components/conversations/queues-admin";
import { TemplatesAdminView } from "@/components/conversations/templates-admin";
import { QuickRepliesAdminView } from "@/components/conversations/quick-replies-admin";
import { AutoMessagesAdminView } from "@/components/conversations/auto-messages-admin";
import { ChannelEventsLog } from "@/components/conversations/channel-events-log";
import { CONVERSATION_CHANNELS, type ChannelEventResult, type ConversationChannel } from "@/domain/types";
import { headers } from "next/headers";
import { SiteChatAdmin, SocialConnect, TelegramConnect } from "@/components/conversations/channel-connect";
import { WhatsappSetup } from "@/components/conversations/whatsapp-setup";
import { getWhatsappSetup } from "@/server/conversations/whatsapp-setup";
import type { SocialChannelState } from "@/components/conversations/channels-status";
import { getSocialStatus, getTelegramStatus } from "@/server/conversations/channel-setup";
import { getSiteChat } from "@/server/conversations/site-chat";
import { CANAIS_TABS, type CanaisTab } from "@/components/conversations/model";
import { LinkTabs } from "@/components/conversations/link-tabs";
import { PauseReasonsAdmin, ManagerAlertsAdmin } from "@/components/conversations/ops-admin";
import { getManagerAlertsConfig, getPauseReasons } from "@/server/conversations/ops-settings";
import { getSchedulerStatus } from "@/server/conversations/activation";

async function alertsConfig() {
  const { stored, ...config } = await getManagerAlertsConfig();
  void stored;
  return config;
}

async function baseUrl(): Promise<string> {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "<dominio>"}`;
}

async function siteChatConfig() {
  const { stored, ...config } = await getSiteChat();
  void stored;
  return config;
}

/** Estado dos canais conectados pela tela (Instagram, Messenger, Telegram, chat do site). */
async function otherChannels(): Promise<SocialChannelState> {
  const [social, telegram, chat] = await Promise.all([getSocialStatus(), getTelegramStatus(), getSiteChat()]);
  return {
    instagram: { connected: social.instagram, detail: social.instagram ? `@${social.instagramUsername ?? "conta ligada"}` : social.appConfigured ? "Conecte pela tela (login da Meta)" : "Falta o app da Meta (META_APP_ID)" },
    messenger: { connected: social.messenger, detail: social.messenger ? `Página ${social.pageName}` : social.appConfigured ? "Conecte pela tela (login da Meta)" : "Falta o app da Meta (META_APP_ID)" },
    telegram: { connected: telegram.connected, detail: telegram.connected ? `@${telegram.botUsername}` : "Cole o token do bot" },
    chat: { connected: chat.enabled, detail: chat.enabled ? (chat.allowedDomains.length ? chat.allowedDomains.join(", ") : "em qualquer site") : "Desligado" },
  };
}

async function schedulerRan(): Promise<boolean> {
  return Boolean((await getSchedulerStatus()).lastRunAt);
}

export const metadata: Metadata = { title: "Canais e filas" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const TAB_LABEL: Record<CanaisTab, string> = {
  canais: "Canais",
  whatsapp: "WhatsApp",
  filas: "Filas e distribuição",
  modelos: "Modelos do WhatsApp",
  respostas: "Respostas rápidas",
  automaticas: "Mensagens automáticas",
  social: "Instagram e Messenger",
  telegram: "Telegram",
  chat: "Chat do site",
  pausas: "Motivos de pausa",
  alertas: "Alertas do gerente",
  registros: "Registros técnicos",
};

const EVENT_RESULTS: readonly ChannelEventResult[] = ["processado", "duplicado", "ignorado", "falha", "recusado"];

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * Canais e filas (catálogo comunicacao.canais). Abas (?aba=): canais (estado real de cada canal), whatsapp (passo a passo da Meta e teste), filas (operadores,
 * distribuição, limite, SLA e transbordo), modelos (WhatsApp/Meta), respostas (rápidas), automaticas e registros
 * (técnicos, 30 dias). Cada aba é uma seção do catálogo; cada edição tem a sua chave (comunicacao.canais.<aba>.editar).
 */
export default async function ChannelsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("comunicacao.canais");
  const sp = await searchParams;
  const allowed: Record<CanaisTab, boolean> = {
    canais: can(user, "comunicacao.canais.canais.ver"),
    whatsapp: can(user, "comunicacao.canais.whatsapp.ver"),
    filas: can(user, "comunicacao.canais.filas.ver"),
    modelos: can(user, "comunicacao.canais.modelos.ver"),
    respostas: can(user, "comunicacao.canais.respostas.ver"),
    automaticas: can(user, "comunicacao.canais.automaticas.ver"),
    social: can(user, "comunicacao.canais.social.ver"),
    telegram: can(user, "comunicacao.canais.telegram.ver"),
    chat: can(user, "comunicacao.canais.chat.ver"),
    pausas: can(user, "comunicacao.canais.pausas.ver"),
    alertas: can(user, "comunicacao.canais.alertas.ver"),
    registros: can(user, "comunicacao.canais.registros.ver"),
  };
  const visible = CANAIS_TABS.filter((t) => allowed[t]);
  const asked = first(sp.aba);
  const tab: CanaisTab | undefined = visible.find((t) => t === asked) ?? visible[0];

  return (
    <PageContainer>
      <PageHeader
        title="Canais e filas"
        description="Estado real de cada canal e as filas da Central de Atendimento."
        breadcrumbs={[{ label: "Central de Atendimento", href: "/comunicacao" }, { label: "Canais e filas" }]}
      />
      {!tab ? (
        <EmptyState title="Sem acesso às seções" description="Seu perfil não inclui o estado dos canais nem as filas." />
      ) : (
        // 12 seções: no celular a faixa rola de lado (borda esmaecida); a partir do iPad as abas quebram linha e todas
        // ficam à vista. A aba tocada fica marcada na hora, com "Carregando…" até a seção chegar do servidor.
        <LinkTabs label="Seções" active={tab} wrap tabs={visible.map((t) => ({ key: t, label: TAB_LABEL[t], href: `/comunicacao/canais?aba=${t}` }))}>
          {tab === "canais" ? (
            <ChannelsStatus
              whatsapp={await getWhatsappIntegration()}
              email={getIntegration("email")}
              voip={getIntegration("voip")}
              health={await getChannelHealth()}
              webhookSecured={Boolean((await getWhatsappCredentials()).appSecret)}
              emailInbound={process.env.RESEND_WEBHOOK_SECRET ? "resend" : process.env.EMAIL_INBOUND_TOKEN ? "token" : null}
              others={await otherChannels()}
            />
          ) : tab === "whatsapp" ? (
            <WhatsappSetup status={await getWhatsappSetup(can(user, "comunicacao.canais.whatsapp.editar"))} canEdit={can(user, "comunicacao.canais.whatsapp.editar")} canTest={can(user, "comunicacao.canais.whatsapp.testar")} base={await baseUrl()} />
          ) : tab === "social" ? (
            <SocialConnect status={await getSocialStatus()} canEdit={can(user, "comunicacao.canais.social.editar")} base={await baseUrl()} result={first(sp.meta) ? { kind: first(sp.meta)!, reason: first(sp.motivo) } : undefined} />
          ) : tab === "telegram" ? (
            <TelegramConnect status={await getTelegramStatus()} canEdit={can(user, "comunicacao.canais.telegram.editar")} />
          ) : tab === "chat" ? (
            <SiteChatAdmin config={await siteChatConfig()} canEdit={can(user, "comunicacao.canais.chat.editar")} base={await baseUrl()} />
          ) : tab === "filas" ? (
            <QueuesAdminView data={await getQueuesAdmin()} canEdit={can(user, "comunicacao.canais.filas.editar")} />
          ) : tab === "modelos" ? (
            <TemplatesAdminView data={await getTemplatesAdmin()} canEdit={can(user, "comunicacao.canais.modelos.editar")} />
          ) : tab === "respostas" ? (
            <QuickRepliesAdminView data={await getQuickRepliesAdmin()} canEdit={can(user, "comunicacao.canais.respostas.editar")} />
          ) : tab === "automaticas" ? (
            <AutoMessagesAdminView data={await getAutoMessagesAdmin()} canEdit={can(user, "comunicacao.canais.automaticas.editar")} />
          ) : tab === "pausas" ? (
            <PauseReasonsAdmin reasons={await getPauseReasons()} canEdit={can(user, "comunicacao.canais.pausas.editar")} />
          ) : tab === "alertas" ? (
            <ManagerAlertsAdmin config={await alertsConfig()} canEdit={can(user, "comunicacao.canais.alertas.editar")} schedulerOk={await schedulerRan()} />
          ) : (
            <ChannelEventsLog
              data={await getChannelEventsAdmin({
                channel: ([...CONVERSATION_CHANNELS, "voz"] as (ConversationChannel | "voz")[]).find((c) => c === first(sp.canal)),
                result: EVENT_RESULTS.find((r) => r === first(sp.resultado)),
                q: first(sp.q),
              })}
            />
          )}
        </LinkTabs>
      )}
    </PageContainer>
  );
}
