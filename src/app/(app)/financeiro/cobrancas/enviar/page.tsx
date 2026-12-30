import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ACCESS_DENIED_REDIRECT, can, requireScreen } from "@/server/auth/session";
import { financeCapabilities } from "@/server/finance/access";
import { boletoMessages, listBoletoSends, metaSendStatus } from "@/server/finance/boleto-send";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { BoletoSendView } from "@/components/finance/boleto-send-view";

export const metadata: Metadata = { title: "Enviar boletos" };

/** A fila da Meta começa a sair depois da resposta da tela (after), dentro deste prazo; o resto sai no agendador. */
export const maxDuration = 300;

/**
 * Envio dos boletos pelo WhatsApp em lote, por duas vias: pela Meta (fila, sozinho) e pelo WhatsApp do aparelho (abre
 * cada conversa pronta e a pessoa envia). Mesma tela do catálogo de Cobranças, com a chave própria
 * financeiro.cobrancas.boleto.enviar-em-lote e "Visualizar valores" (a mensagem leva o valor e o código do boleto).
 */
export default async function SendBoletosPage() {
  const user = await requireScreen("financeiro.cobrancas");
  if (!financeCapabilities(user).billings.boletoSendBulk) redirect(ACCESS_DENIED_REDIRECT);
  const [rows, meta, messages] = await Promise.all([listBoletoSends(user), metaSendStatus(), boletoMessages()]);
  return (
    <PageContainer>
      <PageHeader
        title="Enviar boletos"
        description="Boletos em aberto já emitidos pelo INTEROS, para mandar ao WhatsApp dos clientes."
        breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Cobranças", href: "/financeiro/cobrancas" }, { label: "Enviar boletos" }]}
      />
      <BoletoSendView
        rows={rows}
        meta={meta}
        messages={messages}
        canEditTemplates={can(user, "comunicacao.canais.modelos.editar")}
        canEditMessage={can(user, "financeiro.cobrancas.boleto.mensagem.editar")}
        canOpenPortal={can(user, "financeiro.contratos.portal.gerar")}
      />
    </PageContainer>
  );
}
