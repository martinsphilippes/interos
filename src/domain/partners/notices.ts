/**
 * Portal do Contador — avisos (docs/portal-contador/03-especificacao.md, seção 7.5; decisão D-A5): quem pode receber
 * cada tipo de aviso (a mesma chave da tela que trata o assunto), o id determinístico por evento e pessoa e os rótulos.
 * Puro.
 */
import type { PartnerNoticeKind } from "./types";

/** Chave de tela exigida para receber o aviso: a pessoa só é avisada do que pode ver. */
export const NOTICE_REQUIRED_KEY: Record<PartnerNoticeKind, "contador.licencas.ver" | "contador.clientes.ver" | "contador.comissoes.ver" | "contador.certificados.ver" | "contador.tarefas.ver" | "contador.app.ver" | "contador.financeiro.ver" | "contador.financeiro.pix" | "contador.assistente.uso.ver" | "contador.conversas.atender" | "contador.conversas.ajustes.ver"> = {
  licenca_a_vencer: "contador.licencas.ver",
  pedido_aprovado: "contador.clientes.ver",
  pedido_recusado: "contador.clientes.ver",
  comissao_liberada: "contador.comissoes.ver",
  comissao_paga: "contador.comissoes.ver",
  comissao_estornada: "contador.comissoes.ver",
  certificado_emitido: "contador.certificados.ver",
  certificado_cancelado: "contador.certificados.ver",
  certificado_a_vencer: "contador.certificados.ver",
  tarefas_do_dia: "contador.tarefas.ver",
  app_documento: "contador.app.ver",
  app_solicitacao: "contador.app.ver",
  financeiro_do_dia: "contador.financeiro.ver",
  pix_alterado: "contador.financeiro.pix",
  assistente_limite: "contador.assistente.uso.ver",
  conversa_esperando: "contador.conversas.atender",
  envio_parado: "contador.conversas.atender",
  whatsapp_caiu: "contador.conversas.ajustes.ver",
};

export const PARTNER_NOTICE_KIND_LABELS: Record<PartnerNoticeKind, string> = {
  licenca_a_vencer: "Licença a vencer",
  pedido_aprovado: "Pedido aprovado",
  pedido_recusado: "Pedido recusado",
  comissao_liberada: "Comissão liberada",
  comissao_paga: "Comissão paga",
  comissao_estornada: "Comissão estornada",
  certificado_emitido: "Certificado emitido",
  certificado_cancelado: "Pedido de certificado cancelado",
  certificado_a_vencer: "Certificado a vencer",
  tarefas_do_dia: "Tarefas do dia",
  app_documento: "Documento do cliente",
  app_solicitacao: "Solicitação do cliente",
  financeiro_do_dia: "Financeiro do dia",
  pix_alterado: "Chave Pix alterada",
  assistente_limite: "Limite do Assistente de IA",
  conversa_esperando: "Conversa esperando",
  envio_parado: "Envio parado",
  whatsapp_caiu: "WhatsApp desligado",
};

/**
 * Lembretes de certificado a vencer (seção 7.8): um aviso por marco — 30, 15 e 7 dias antes do fim da validade. Pela
 * faixa (e não pelo dia exato): se a varredura de um dia não rodar, o marco ainda avisa no dia seguinte.
 */
export const CERTIFICATE_REMINDER_DAYS = [30, 15, 7] as const;

/** Marco do lembrete para os dias que faltam (0 a 30); fora da janela, null. */
export function certificateReminderMark(daysToEnd: number): (typeof CERTIFICATE_REMINDER_DAYS)[number] | null {
  if (!Number.isFinite(daysToEnd) || daysToEnd < 0 || daysToEnd > 30) return null;
  return daysToEnd <= 7 ? 7 : daysToEnd <= 15 ? 15 : 30;
}

/** Id do aviso: um por evento e pessoa (repetir o evento ou a varredura não duplica). */
export function noticeId(eventKey: string, partnerUserId: string): string {
  const safe = (v: string) => v.replace(/[^A-Za-z0-9_-]/g, "_");
  return `pnt_${safe(eventKey)}__${safe(partnerUserId)}`;
}
