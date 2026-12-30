import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, HandCoins, Scale, Users } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { getFeeBoard } from "@/server/accountant-portal/finance";
import { chargeClientAction, readFeesFileAction, saveFeesAction } from "@/server/accountant-portal/finance-actions";
import { monthName } from "@/domain/partners/office-tasks";
import { formatCurrency, formatNumber, plural } from "@/lib/format";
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
  // Cartões (padrão dos painéis): o valor de cada honorário no mês corrente (sem o 13º), a média só de quem paga e o
  // atraso, que é toda conta vencida dos clientes (honorário ou não, inativos inclusive): a lista "Com atraso". O total e a
  // média não têm link: a lista "Com honorário" inclui quem só começa a pagar num mês futuro, então não soma o cartão.
  const name = monthName(today.slice(0, 7), today);
  const lateEntries = rows.reduce((s, r) => s + r.late.count, 0);
  const late = totals.late;
  return (
    <PageContainer>
      <PageHeader title="Honorários" description="Quanto cada cliente paga ao escritório por mês. A conta de cada mês entra sozinha no Movimento." />
      <FinanceNav page="honorarios" />
      {rows.length ? (
        <>
          <KpiStrip columns={3}>
            <StatCard
              compact
              label="Honorários por mês"
              value={formatCurrency(totals.monthly)}
              count={`${formatNumber(totals.clients)} de ${plural(active, "cliente ativo", "clientes ativos")}`}
              icon={<HandCoins />}
              tone="success"
              hint={`Valores em vigor em ${name}, sem o 13º`}
            />
            <StatCard
              compact
              label="Honorário médio"
              value={formatCurrency(totals.average)}
              icon={<Scale />}
              tone="info"
              hint={totals.clients > 1 ? `Dos ${formatNumber(totals.clients)} clientes com honorário; os sem valor ficam fora` : totals.clients === 1 ? "Do único cliente com honorário" : "Nenhum cliente com honorário"}
            />
            <StatCard
              compact
              label="Clientes em atraso"
              value={formatCurrency(late.total)}
              count={late.clients ? `${plural(late.clients, "cliente")} · ${plural(lateEntries, "conta")}` : undefined}
              icon={<AlertTriangle />}
              tone={late.clients ? "danger" : "success"}
              valueTone={late.clients > 0}
              hint={late.clients ? "Toda conta vencida, não só honorário; inativos inclusive" : "Nenhum cliente com conta vencida"}
              href={late.clients ? `${FINANCE_PATH}/honorarios?ver=atraso` : undefined}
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
