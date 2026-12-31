import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ACCESS_DENIED_REDIRECT, requireScreen } from "@/server/auth/session";
import { financeCapabilities } from "@/server/finance/access";
import { carneScreen } from "@/server/finance/carne-batch";
import { addDaysKey } from "@/domain/readjustment";
import { dateKey } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { CarnesView } from "@/components/finance/carnes-view";

export const metadata: Metadata = { title: "Carnês" };

/** A fila começa a emitir depois da resposta da tela (after), dentro deste prazo; o resto sai no agendador. */
export const maxDuration = 300;

/**
 * Carnês de vários clientes de uma vez (aba Gerar) e os que existem, para abrir um a um e imprimir (aba Prontos,
 * ?aba=prontos). Mostra valor e boleto: pede «Visualizar valores» e «Boleto / PIX da cobrança», no escopo de Cobranças.
 */
export default async function CarnesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireScreen("financeiro.carnes");
  const caps = financeCapabilities(user);
  if (!caps.values || !caps.billings.boletoView) redirect(ACCESS_DENIED_REDIRECT);
  const now = new Date();
  const [{ aba }, data] = await Promise.all([searchParams, carneScreen(user, now)]);
  return (
    <PageContainer>
      <PageHeader title="Carnês" description="Gere para vários clientes de uma vez e abra um a um para imprimir." breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Carnês" }]} />
      <CarnesView data={data} firstMonth={addDaysKey(dateKey(now), 1).slice(0, 7)} initialTab={aba === "prontos" ? "prontos" : "gerar"} canGenerate={caps.billings.generate && caps.billings.bankEmit} canManage={caps.billings.bankEmit} />
    </PageContainer>
  );
}
