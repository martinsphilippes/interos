/**
 * Portal do Contador — Visão geral: o que vale para o escritório ativo. Cada submódulo, quando entrar, acrescenta o
 * próprio resumo aqui, lido da MESMA função que alimenta a tela dele (os totais nunca divergem entre telas).
 */
import { COLLECTIONS } from "@/domain/types";
import type { PartnerClientLink, PartnerMembership } from "@/domain/partners/types";
import { listOwn, type PortalScope } from "./scope";

export interface OfficeOverview {
  /** Pessoas com vínculo ativo no escritório. */
  activeMembers: number;
  /** Clientes com vínculo ativo com o escritório. */
  activeClients: number;
}

export async function getOfficeOverview(scope: PortalScope): Promise<OfficeOverview> {
  const [members, links] = await Promise.all([
    listOwn<PartnerMembership>(COLLECTIONS.partnerMemberships, scope, [["status", "==", "ativo"]]),
    listOwn<PartnerClientLink>(COLLECTIONS.partnerClientLinks, scope, [["status", "==", "ativo"]]),
  ]);
  return { activeMembers: members.length, activeClients: links.length };
}
