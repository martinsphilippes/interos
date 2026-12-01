/**
 * Portal do Contador — escritórios de uma pessoa do portal (servidor). Usado pela entrada (/api/auth/session), que
 * escolhe o escritório ativo, e pelo seletor de escritório do portal.
 *
 * Valem os vínculos ativos e os convidados (o convite é aceito na primeira entrada naquele escritório: o vínculo passa
 * a ativo e o evento `partner.user_activated` registra), sempre em escritórios ativos.
 */
import { COLLECTIONS } from "@/domain/types";
import type { PartnerMembership, PartnerOffice, PartnerUser } from "@/domain/partners/types";
import { docdb } from "../docdb";
import { col, getManyByIds, list, nowIso, txGetOwn } from "../db";
import { emitEvent } from "../events";

export interface PartnerOfficeChoice {
  office: PartnerOffice;
  membership: PartnerMembership;
}

async function officesWith(partnerUserId: string, statuses: readonly PartnerMembership["status"][]): Promise<PartnerOfficeChoice[]> {
  const memberships = await list<PartnerMembership>(COLLECTIONS.partnerMemberships, {
    where: [
      ["partnerUserId", "==", partnerUserId],
      ["status", "in", [...statuses]],
    ],
  });
  if (!memberships.length) return [];
  const offices = await getManyByIds<PartnerOffice>(COLLECTIONS.partnerOffices, memberships.map((m) => m.officeId));
  return memberships
    .map((membership) => ({ membership, office: offices.get(membership.officeId) }))
    .filter((c): c is PartnerOfficeChoice => Boolean(c.office && c.office.status === "ativo" && c.membership.partnerUserId === partnerUserId))
    .sort((a, b) => a.office.name.localeCompare(b.office.name, "pt-BR"));
}

/** Escritórios em que a pessoa tem vínculo ATIVO e que estão ativos, em ordem de nome. */
export async function activeOfficesOf(partnerUserId: string): Promise<PartnerOfficeChoice[]> {
  return officesWith(partnerUserId, ["ativo"]);
}

/** Escritórios em que a pessoa pode entrar: vínculo ativo ou convidado (aceito ao entrar), escritório ativo. */
export async function loginOfficesOf(partnerUserId: string): Promise<PartnerOfficeChoice[]> {
  return officesWith(partnerUserId, ["ativo", "convidado"]);
}

/** Escritório da próxima entrada: o último usado, se ainda vale; senão o primeiro em ordem de nome. */
export function pickOffice(choices: readonly PartnerOfficeChoice[], lastOfficeId: string | undefined): PartnerOfficeChoice | null {
  if (!choices.length) return null;
  return choices.find((c) => c.office.id === lastOfficeId) ?? choices[0];
}

/**
 * Aceita os convites da pessoa (vínculo convidado → ativo) nos escritórios escolhidos. Cada vínculo muda numa
 * transação que confere a situação de novo (um desligamento no meio tempo vence). Devolve os ids ativados.
 */
export async function activateInvitedMemberships(person: Pick<PartnerUser, "id" | "name">, choices: readonly PartnerOfficeChoice[]): Promise<string[]> {
  const activated: string[] = [];
  for (const choice of choices) {
    if (choice.membership.status !== "convidado") continue;
    const ref = col(COLLECTIONS.partnerMemberships).doc(choice.membership.id);
    const changed = await docdb.runTransaction(async (tx) => {
      const snap = await txGetOwn(tx, ref);
      if (!snap || snap.get("status") !== "convidado" || snap.get("partnerUserId") !== person.id) return false;
      const now = nowIso();
      tx.update(ref, { status: "ativo", activatedAt: now, updatedAt: now });
      return true;
    });
    if (!changed) continue;
    activated.push(choice.membership.id);
    await emitEvent({
      type: "partner.user_activated",
      actor: { id: person.id, name: person.name },
      entity: { type: "partner_office", id: choice.office.id },
      title: `${person.name} entrou no Portal do Contador`,
      description: `Convite aceito no escritório ${choice.office.name}.`,
      payload: { officeId: choice.office.id, officeName: choice.office.name, partnerUserId: person.id, role: choice.membership.role, actorKind: "parceiro" },
    });
  }
  return activated;
}
