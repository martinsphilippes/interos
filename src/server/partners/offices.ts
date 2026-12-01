/**
 * Portal do Contador — escritórios de uma pessoa do portal (servidor). Usado pela entrada (/api/auth/session), que
 * escolhe o escritório ativo, e pelo seletor de escritório. Só vínculos ativos em escritórios ativos.
 */
import { COLLECTIONS } from "@/domain/types";
import type { PartnerMembership, PartnerOffice } from "@/domain/partners/types";
import { getManyByIds, list } from "../db";

export interface PartnerOfficeChoice {
  office: PartnerOffice;
  membership: PartnerMembership;
}

/** Escritórios em que a pessoa tem vínculo ativo e que estão ativos, em ordem de nome. */
export async function activeOfficesOf(partnerUserId: string): Promise<PartnerOfficeChoice[]> {
  const memberships = await list<PartnerMembership>(COLLECTIONS.partnerMemberships, {
    where: [
      ["partnerUserId", "==", partnerUserId],
      ["status", "==", "ativo"],
    ],
  });
  if (!memberships.length) return [];
  const offices = await getManyByIds<PartnerOffice>(COLLECTIONS.partnerOffices, memberships.map((m) => m.officeId));
  return memberships
    .map((membership) => ({ membership, office: offices.get(membership.officeId) }))
    .filter((c): c is PartnerOfficeChoice => Boolean(c.office && c.office.status === "ativo" && c.membership.partnerUserId === partnerUserId))
    .sort((a, b) => a.office.name.localeCompare(b.office.name, "pt-BR"));
}

/** Escritório da próxima entrada: o último usado, se ainda vale; senão o primeiro em ordem de nome. */
export function pickOffice(choices: readonly PartnerOfficeChoice[], lastOfficeId: string | undefined): PartnerOfficeChoice | null {
  if (!choices.length) return null;
  return choices.find((c) => c.office.id === lastOfficeId) ?? choices[0];
}
