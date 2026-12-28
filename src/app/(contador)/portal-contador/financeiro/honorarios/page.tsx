import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, HandCoins, Scale, Users } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { getFeeBoard } from "@/server/accountant-portal/finance";
import { chargeClientAction, readFeesFileAction, saveFeesAction } from "@/server/accountant-portal/finance-actions";
import { formatCurrency, formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { FeeGrid } from "@/components/portal-contador/finance-fees";
import { FINANCE_PATH, FinanceNav } from "@/components/portal-contador/finance-views";

export const metadata: Metadata = { title: "Honorários" };

/** Honorário de cada cliente: valor, dia, 13º, reajuste e quem está em atraso (seção 8.6). */
export default async function PortalContadorHonorarios() {
  const ctx = await requirePortalScreen("contador.financeiro");
  const { rows, totals, today, startMonth, inflation, hasPix } = await getFeeBoard(scopeOf(ctx));
  const canClients = canPortal(ctx, "contador.meus-clientes.ver");
  const active = rows.filter((r) => !r.inactive).length;
  return (
    <PageContainer>
      <PageHeader title="Honorários" description="Quanto cada cliente paga ao escritório por mês. A conta de cada mês entra sozinha no Movimento." />
      <FinanceNav page="honorarios" />
      {rows.length ? (
        <>
          <KpiStrip columns={3}>
            <StatCard compact label="Honorários por mês" value={formatCurrency(totals.monthly)} icon={<HandCoins />} tone="success" hint={`${formatNumber(totals.clients)} de ${active === 1 ? "1 cliente" : `${formatNumber(active)} clientes`}`} />
            <StatCard compact label="Honorário médio" value={formatCurrency(totals.average)} icon={<Scale />} tone="info" />
            <StatCard
              compact
              label="Em atraso"
              value={formatCurrency(totals.late.total)}
              icon={<AlertTriangle />}
              tone={totals.late.clients ? "danger" : "neutral"}
              valueTone={totals.late.clients > 0}
              hint={totals.late.clients === 1 ? "1 cliente" : `${formatNumber(totals.late.clients)} clientes`}
              href={totals.late.clients ? `${FINANCE_PATH}/honorarios?ver=atraso` : undefined}
            />
          </KpiStrip>
          {!hasPix && canPortal(ctx, "contador.financeiro.pix") ? (
            <p className="mb-4 rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm text-muted">
              <Link href={`${FINANCE_PATH}/ajustes`} className="text-brand-fg hover:underline">
                Cadastre a chave Pix do escritório
              </Link>{" "}
              e a cobrança já vai com o código para o cliente pagar.
            </p>
          ) : null}
          <FeeGrid
            officeId={ctx.office.id}
            today={today}
            rows={rows}
            startMonth={startMonth}
            inflation={inflation}
            actions={canPortal(ctx, "contador.financeiro.honorarios") ? { save: saveFeesAction, read: readFeesFileAction } : undefined}
            charge={canPortal(ctx, "contador.financeiro.lancar") ? chargeClientAction : undefined}
          />
        </>
      ) : (
        <Card>
          <EmptyState
            icon={<Users />}
            title="Cadastre os clientes do escritório"
            description="Os honorários saem da lista de Meus clientes. Dá para trazer todos de uma vez por planilha."
            action={
              canClients ? (
                <Button asChild>
                  <Link href="/portal-contador/meus-clientes">Ir para Meus clientes</Link>
                </Button>
              ) : undefined
            }
          />
        </Card>
      )}
    </PageContainer>
  );
}
