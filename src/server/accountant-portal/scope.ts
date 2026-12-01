/**
 * Portal do Contador — camada ÚNICA de acesso a dados do portal (regra 2 da spec §1.1).
 *
 * Toda leitura e gravação do portal recebe o escopo da sessão (`PortalScope`, montado só no servidor a partir do
 * cookie conferido) e filtra pelo escritório ativo. Leitura por id de registro de outro escritório devolve null: para
 * a página é "não encontrado", nunca "acesso negado" (não revela que existe). Só este arquivo fala com o banco: o lint
 * (eslint.config.mjs) recusa `db`/`docdb` no resto de src/server/accountant-portal e qualquer `@/server/*` fora daqui
 * e da sessão do parceiro nas telas e componentes do portal.
 */
import type { BaseEntity } from "@/domain/types";
import { COLLECTIONS } from "@/domain/types";
import type { PartnerRole } from "@/domain/partners/types";
import type { PortalSubmoduleKey } from "@/domain/partners/submodules";
import type { PartnerContext } from "../auth/partner-session";
import { getById, list, type ListOptions } from "../db";

/** Escopo de dados da requisição do parceiro. Nunca vem do navegador. */
export interface PortalScope {
  readonly officeId: string;
  readonly partnerUserId: string;
  readonly role: PartnerRole;
  readonly submodules: ReadonlySet<PortalSubmoduleKey>;
}

export function scopeOf(ctx: PartnerContext): PortalScope {
  return { officeId: ctx.office.id, partnerUserId: ctx.user.id, role: ctx.role, submodules: ctx.submodules };
}

/** Coleções do portal com dono por escritório (`officeId`). Cada submódulo novo acrescenta as suas aqui. */
export type OfficeOwnedCollection = typeof COLLECTIONS.partnerMemberships | typeof COLLECTIONS.partnerClientLinks;

type OfficeOwned = BaseEntity & { officeId: string };
type Where = NonNullable<ListOptions["where"]>;

/** Registros do escritório ativo (o filtro por escritório vai sempre na consulta e é conferido de novo no resultado). */
export async function listOwn<T extends OfficeOwned>(name: OfficeOwnedCollection, scope: PortalScope, where: Where = []): Promise<T[]> {
  const rows = await list<T>(name, { where: [["officeId", "==", scope.officeId], ...where] });
  return rows.filter((row) => row.officeId === scope.officeId);
}

/** Registro por id, só se for do escritório ativo; de outro escritório (ou inexistente) = null. */
export async function getOwn<T extends OfficeOwned>(name: OfficeOwnedCollection, scope: PortalScope, id: string): Promise<T | null> {
  const doc = await getById<T>(name, id);
  return doc && doc.officeId === scope.officeId ? doc : null;
}
