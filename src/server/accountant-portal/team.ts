/**
 * Portal do Contador — equipe do escritório ativo (tela Equipe). Lê pela camada escopada (scope.ts): só as pessoas com
 * vínculo NESTE escritório, com nome, e-mail, função, o que foi liberado, situação e as datas do vínculo. O último acesso da pessoa não
 * entra: ela pode atender outros escritórios, e o portal de um não mostra a atividade dela nos outros.
 */
import { sortTeam, type TeamMemberView } from "@/domain/partners/team";
import { listOfficePeople, type PortalScope } from "./scope";

export type { TeamMemberView } from "@/domain/partners/team";

export async function getOfficeTeam(scope: PortalScope): Promise<TeamMemberView[]> {
  const people = await listOfficePeople(scope);
  return sortTeam(
    people.map(({ membership, person }) => ({
      partnerUserId: person.id,
      name: person.name,
      email: person.email,
      role: membership.role,
      extras: membership.extras,
      status: membership.status,
      invitedAt: membership.invitedAt,
      activatedAt: membership.activatedAt,
    })),
  );
}
