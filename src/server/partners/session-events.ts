/**
 * Portal do Contador — registros da sessão do parceiro: último escritório usado (a próxima entrada começa nele) e o
 * evento de auditoria da troca de escritório.
 */
import { COLLECTIONS } from "@/domain/types";
import type { PartnerOffice, PartnerUser } from "@/domain/partners/types";
import { update } from "../db";
import { emitEvent } from "../events";

export async function recordOfficeSwitch(person: Pick<PartnerUser, "id" | "name">, from: Pick<PartnerOffice, "id" | "name">, to: Pick<PartnerOffice, "id" | "name">): Promise<void> {
  try {
    await update<PartnerUser>(COLLECTIONS.partnerUsers, person.id, { lastOfficeId: to.id });
  } catch (error) {
    // Só preferência da próxima entrada: a troca já valeu.
    console.warn("[portal-contador] falha ao gravar o último escritório", error);
  }
  await emitEvent({
    type: "partner.office_switched",
    actor: { id: person.id, name: person.name },
    entity: { type: "partner_office", id: to.id },
    title: `${person.name} trocou de escritório no portal`,
    description: `${from.name} → ${to.name}`,
    payload: { officeId: to.id, officeName: to.name, fromOfficeId: from.id, actorKind: "parceiro" },
  });
}
