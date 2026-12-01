/**
 * Portal do Contador — menu derivado do catálogo (puro). Só telas do módulo `contador` com `portalNav`, visíveis pela
 * permissão efetiva da pessoa (`<tela>.ver`, já com o submódulo do escritório e a função), agrupadas pelos grupos do
 * portal. O menu interno nunca vê estas telas (ele lê `nav`, e o público interno não tem chave `contador.*`).
 */
import { PORTAL_MODULE_KEY, SCREENS, type PermissionKey } from "../permissions/catalog";
import type { ScreenDef } from "../permissions/types";
import { PORTAL_NAV_GROUPS, PORTAL_NAV_GROUP_LABELS, type PortalNavGroup } from "./submodules";

export interface PortalNavItem {
  screen: string;
  label: string;
  href: string;
  icon: string;
}

export interface PortalNavSection {
  key: PortalNavGroup;
  label: string;
  items: PortalNavItem[];
}

/** Seções do menu do portal visíveis à pessoa, na ordem dos grupos e dos itens. */
export function derivePortalNavigation(has: (key: PermissionKey) => boolean): PortalNavSection[] {
  const byGroup = new Map<PortalNavGroup, (PortalNavItem & { order: number })[]>();
  for (const screen of SCREENS as readonly ScreenDef[]) {
    if (screen.module !== PORTAL_MODULE_KEY || !screen.portalNav) continue;
    if (!has(`${screen.key}.ver` as PermissionKey)) continue;
    const nav = screen.portalNav;
    const list = byGroup.get(nav.group) ?? [];
    list.push({ screen: screen.key, label: nav.label ?? screen.label, href: screen.routes[0] ?? "", icon: nav.icon ?? "Circle", order: nav.order });
    byGroup.set(nav.group, list);
  }
  return PORTAL_NAV_GROUPS.filter((g) => byGroup.get(g)?.length).map((g) => ({
    key: g,
    label: PORTAL_NAV_GROUP_LABELS[g],
    items: byGroup
      .get(g)!
      .sort((a, b) => a.order - b.order)
      .map(({ screen, label, href, icon }) => ({ screen, label, href, icon })),
  }));
}
