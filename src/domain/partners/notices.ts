/**
 * Portal do Contador — avisos (docs/portal-contador/03-especificacao.md, seção 7.5; decisão D-A5): quem pode receber
 * cada tipo de aviso (a mesma chave da tela que trata o assunto), o id determinístico por evento e pessoa e os rótulos.
 * Puro.
 */
import type { PartnerNoticeKind } from "./types";

/** Chave de tela exigida para receber o aviso: a pessoa só é avisada do que pode ver. */
export const NOTICE_REQUIRED_KEY: Record<PartnerNoticeKind, "contador.licencas.ver" | "contador.clientes.ver" | "contador.comissoes.ver"> = {
  licenca_a_vencer: "contador.licencas.ver",
  pedido_aprovado: "contador.clientes.ver",
  pedido_recusado: "contador.clientes.ver",
  comissao_liberada: "contador.comissoes.ver",
  comissao_paga: "contador.comissoes.ver",
  comissao_estornada: "contador.comissoes.ver",
};

export const PARTNER_NOTICE_KIND_LABELS: Record<PartnerNoticeKind, string> = {
  licenca_a_vencer: "Licença a vencer",
  pedido_aprovado: "Pedido aprovado",
  pedido_recusado: "Pedido recusado",
  comissao_liberada: "Comissão liberada",
  comissao_paga: "Comissão paga",
  comissao_estornada: "Comissão estornada",
};

/** Id do aviso: um por evento e pessoa (repetir o evento ou a varredura não duplica). */
export function noticeId(eventKey: string, partnerUserId: string): string {
  const safe = (v: string) => v.replace(/[^A-Za-z0-9_-]/g, "_");
  return `pnt_${safe(eventKey)}__${safe(partnerUserId)}`;
}
