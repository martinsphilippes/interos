import type { AppHome } from "@/server/accountant-portal/client-app";
import type { PortalScope } from "@/server/accountant-portal/scope";
import type { PartnerContext } from "@/server/auth/partner-session";

/** O que a tela entrega à aba aberta. Tudo o que filtra vem da URL. */
export interface ViewProps {
  ctx: PartnerContext;
  scope: PortalScope;
  home: AppHome;
  sp: Record<string, string | string[] | undefined>;
}

export const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
export const oneOf = <T extends string>(v: string | string[] | undefined, options: readonly T[]): T | undefined => options.find((o) => o === one(v));
export const pageOf = (sp: ViewProps["sp"]): number => Number(one(sp.pagina)) || 1;
/** Só vale cliente do escritório. */
export const clientOf = ({ home, sp }: Pick<ViewProps, "home" | "sp">): string | undefined => home.clients.find((c) => c.id === one(sp.cliente))?.id;
