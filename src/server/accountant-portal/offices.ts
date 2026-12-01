/**
 * Portal do Contador — escritórios que a pessoa pode abrir (seletor do cabeçalho). Só o nome e a função de cada um:
 * nada do outro escritório chega à tela além disso.
 */
import { PARTNER_ROLE_LABELS } from "@/domain/partners/types";
import type { PartnerContext } from "../auth/partner-session";
import { loginOfficesOf } from "../partners/offices";

export interface OfficeOption {
  id: string;
  name: string;
  roleLabel: string;
  pending: boolean;
}

export async function listSwitchableOffices(ctx: PartnerContext): Promise<OfficeOption[]> {
  const choices = await loginOfficesOf(ctx.user.id);
  return choices.map((c) => ({ id: c.office.id, name: c.office.name, roleLabel: PARTNER_ROLE_LABELS[c.membership.role], pending: c.membership.status === "convidado" }));
}
