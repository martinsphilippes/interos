import type { Metadata } from "next";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { getFinanceConfig } from "@/server/accountant-portal/finance";
import { savePixAction, savePreferencesAction, setBalanceAction } from "@/server/accountant-portal/finance-actions";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { BalanceCard, PixCard, PreferencesCard } from "@/components/portal-contador/finance-settings";
import { FinanceNav } from "@/components/portal-contador/finance-views";

export const metadata: Metadata = { title: "Ajustes do financeiro" };

/** Saldo do caixa, como nascem os honorários e o Pix que recebe (seção 8.6). */
export default async function PortalContadorFinanceiroAjustes() {
  const ctx = await requirePortalScreen("contador.financeiro");
  const config = await getFinanceConfig(scopeOf(ctx));
  const canAdjust = canPortal(ctx, "contador.financeiro.ajustar");
  return (
    <PageContainer>
      <PageHeader title="Ajustes do financeiro" description="O saldo do caixa, os honorários e o Pix que recebe dos clientes." />
      <FinanceNav page="ajustes" />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <BalanceCard officeId={ctx.office.id} config={config} save={canAdjust ? setBalanceAction : undefined} />
          <PreferencesCard key={`${config.feeCompetence}${config.feeDay}${config.inApp}`} officeId={ctx.office.id} config={config} save={canAdjust ? savePreferencesAction : undefined} />
        </div>
        <PixCard officeId={ctx.office.id} officeName={ctx.office.legalName ?? ctx.office.name} config={config} save={canPortal(ctx, "contador.financeiro.pix") ? savePixAction : undefined} />
      </div>
    </PageContainer>
  );
}
