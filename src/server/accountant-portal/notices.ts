/**
 * Portal do Contador — avisos da pessoa (seção 7.5; decisão D-A5): projeção para o sino e a tela de avisos.
 */
import { PARTNER_NOTICE_KIND_LABELS } from "@/domain/partners/notices";
import type { PartnerNoticeKind } from "@/domain/partners/types";
import { myNotices, type PortalScope } from "./scope";

export interface PortalNoticeView {
  id: string;
  kind: PartnerNoticeKind;
  kindLabel: string;
  title: string;
  body?: string;
  href: string;
  createdAt: string;
  read: boolean;
}

export interface MyNotices {
  items: PortalNoticeView[];
  unread: number;
}

export async function getMyNotices(scope: PortalScope, limit?: number): Promise<MyNotices> {
  const all = await myNotices(scope);
  const items = (limit ? all.slice(0, limit) : all).map((n) => ({
    id: n.id,
    kind: n.kind,
    kindLabel: PARTNER_NOTICE_KIND_LABELS[n.kind],
    title: n.title,
    body: n.body,
    href: n.href,
    createdAt: n.createdAt,
    read: Boolean(n.readAt),
  }));
  return { items, unread: all.filter((n) => !n.readAt).length };
}
