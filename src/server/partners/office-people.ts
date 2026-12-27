import "server-only";
/** Portal do Contador — pessoas do escritório: conferência usada por clientes e tarefas. */
import { COLLECTIONS } from "@/domain/types";
import { membershipId, type PartnerMembership, type PartnerUser } from "@/domain/partners/types";
import { getById } from "../db";
import { BusinessError } from "../auth/error-classes";

/** Pessoa com acesso ativo ao escritório; senão, erro. */
export async function activeOfficePerson(officeId: string, id: string): Promise<{ id: string; name: string }> {
  const membership = await getById<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(officeId, id));
  const person = membership?.status === "ativo" && membership.officeId === officeId ? await getById<PartnerUser>(COLLECTIONS.partnerUsers, id) : null;
  if (!person) throw new BusinessError("A pessoa escolhida não tem acesso ativo ao escritório.");
  return { id: person.id, name: person.name };
}
