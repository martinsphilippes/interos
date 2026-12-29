import { competenceLabel } from "@/domain/partners/office-tasks";
import { competenceOptions } from "@/domain/partners/office-drive";
import type { XmlHome } from "@/server/accountant-portal/xml";
import type { PortalScope } from "@/server/accountant-portal/scope";
import type { PartnerContext } from "@/server/auth/partner-session";

/** O que a tela entrega à visão aberta. Tudo o que filtra vem da URL. */
export interface ViewProps {
  ctx: PartnerContext;
  scope: PortalScope;
  home: XmlHome;
  sp: Record<string, string | string[] | undefined>;
}

export const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
export const oneOf = <T extends string>(v: string | string[] | undefined, options: readonly T[]): T | undefined => options.find((o) => o === one(v));
export const pageOf = (sp: ViewProps["sp"]): number => Number(one(sp.pagina)) || 1;
/** Só vale cliente do escritório. */
export const clientOf = ({ home, sp }: Pick<ViewProps, "home" | "sp">): string | undefined => home.clients.find((c) => c.id === one(sp.cliente))?.id;

/** Do mês corrente para trás, três anos; o mês que está na tela entra mesmo se for de fora. */
export function monthOptions({ today }: Pick<XmlHome, "today">, current?: string): { value: string; label: string }[] {
  const months = competenceOptions(today).filter((o) => o.value.length === 7 && o.value <= today.slice(0, 7));
  if (!current || months.some((o) => o.value === current)) return months;
  return [...months, { value: current, label: competenceLabel(current) }].sort((a, b) => b.value.localeCompare(a.value));
}
