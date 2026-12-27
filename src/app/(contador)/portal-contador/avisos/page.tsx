import type { Metadata } from "next";
import { Bell } from "lucide-react";
import { requirePortalScreen } from "@/server/auth/partner-session";
import { getMyNotices } from "@/server/accountant-portal/notices";
import { markPortalNoticesReadAction } from "@/server/accountant-portal/notice-actions";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { NoticeList } from "@/components/portal-contador/notices";

export const metadata: Metadata = { title: "Avisos" };

/** Avisos da pessoa no escritório ativo (seção 7.5; D-A5): cada um leva à tela do assunto e é marcado como lido. */
export default async function PortalContadorAvisos() {
  const ctx = await requirePortalScreen("contador.avisos");
  const { items, unread } = await getMyNotices(scopeOf(ctx));
  return (
    <PageContainer>
      <PageHeader title="Avisos" description="O que pede sua atenção no escritório. Cada aviso leva ao assunto. Os de licenças, certificados, pedidos e comissões vão também para o e-mail do escritório." />
      {items.length === 0 ? (
        <Card>
          <EmptyState icon={<Bell />} title="Nenhum aviso por enquanto" description="O que pedir sua atenção, como uma licença a vencer ou a resposta de um cliente, aparece aqui e no sino." />
        </Card>
      ) : (
        <NoticeList items={items} unread={unread} markRead={markPortalNoticesReadAction} />
      )}
    </PageContainer>
  );
}
