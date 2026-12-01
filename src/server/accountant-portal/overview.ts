/**
 * Portal do Contador — Visão geral: o que vale para o escritório ativo. Cada submódulo, quando entra, acrescenta o
 * próprio resumo aqui, lido da MESMA função que alimenta a tela dele (os totais nunca divergem entre telas).
 */
import { COLLECTIONS } from "@/domain/types";
import { PARTNER_LINK_CATEGORIES, type PartnerLinkCategory, type PartnerMembership } from "@/domain/partners/types";
import { listPortfolio } from "./portfolio";
import { listOwn, type PortalScope } from "./scope";

export interface OfficeOverview {
  /** Pessoas com vínculo ativo no escritório. */
  activeMembers: number;
  /** Clientes da carteira ativa (a mesma leitura da tela Clientes). */
  activeClients: number;
  /** Clientes da carteira por categoria autorizada. */
  clientsByCategory: Record<PartnerLinkCategory, number>;
}

export async function getOfficeOverview(scope: PortalScope): Promise<OfficeOverview> {
  const [members, portfolio] = await Promise.all([listOwn<PartnerMembership>(COLLECTIONS.partnerMemberships, scope, [["status", "==", "ativo"]]), listPortfolio(scope)]);
  const clientsByCategory = Object.fromEntries(PARTNER_LINK_CATEGORIES.map((c) => [c, portfolio.filter((r) => r.categories.includes(c)).length])) as Record<PartnerLinkCategory, number>;
  return { activeMembers: members.length, activeClients: portfolio.length, clientsByCategory };
}
