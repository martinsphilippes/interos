import type { Metadata } from "next";
import Link from "next/link";
import { Ban, CalendarClock, FilePlus2, FileText, Send, Settings2 } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { resolveDataScope } from "@/server/auth/scope";
import { getInvoiceQueue, listFiscalProducts, listInvoices, UPCOMING_DAYS, type InvoiceQueueRow } from "@/server/finance/invoices";
import { dateKey, formatCurrency, formatDateKey, formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { ScrollRow } from "@/components/ui/scroll-row";
import { StatCard } from "@/components/ui/stat-card";
import { InvoiceQueue, type InvoicingCan } from "@/components/finance/invoicing/invoice-queue";
import { InvoiceList } from "@/components/finance/invoicing/invoice-list";
import { FiscalSettingsForm, ProductFiscalTable } from "@/components/finance/invoicing/fiscal-settings";
import { cn } from "@/lib/utils";
import type { InvoicingTab } from "@/components/finance/invoicing/model";

export const metadata: Metadata = { title: "Faturamento" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const TABS: { key: InvoicingTab; label: string; icon: React.ReactNode }[] = [
  { key: "a-faturar", label: "A faturar", icon: <FilePlus2 /> },
  { key: "proximas", label: "Próximas", icon: <CalendarClock /> },
  { key: "notas", label: "Notas", icon: <FileText /> },
  { key: "dispensadas", label: "Dispensadas", icon: <Ban /> },
  { key: "configuracao", label: "Configuração fiscal", icon: <Settings2 /> },
];
type TabKey = InvoicingTab;

/** Recorte da aba Notas pelos cartões: emitidas e não enviadas, ou enviadas no mês corrente. */
const ENVIO_FILTERS = ["pendentes", "mes"] as const;

/** AAAA-MM-DD `n` dias depois de `day`. */
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Financeiro › Faturamento: notas fiscais das cobranças. Fila "A faturar" (cobranças que pedem nota pela configuração
 * e já chegaram ao momento), próximas, notas registradas (PDF/XML, envio, cancelamento), dispensadas e a configuração
 * fiscal (aba = seção financeiro.faturamento.configuracao.ver). Escopo pelos donos do contrato; valores sob
 * "Visualizar valores"; cada botão pela sua chave (as actions/rotas revalidam).
 */
export default async function InvoicingPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("financeiro.faturamento");
  const sp = await searchParams;
  const values = can(user, "financeiro.valores.ver");
  const caps: InvoicingCan = {
    values,
    register: can(user, "financeiro.faturamento.registrar"),
    send: can(user, "financeiro.faturamento.enviar"),
    cancel: can(user, "financeiro.faturamento.cancelar"),
    waive: can(user, "financeiro.faturamento.dispensar"),
    issueData: can(user, "financeiro.faturamento.dados.consultar"),
    files: can(user, "financeiro.faturamento.arquivos.baixar"),
    configView: can(user, "financeiro.faturamento.configuracao.ver"),
    configEdit: can(user, "financeiro.faturamento.configuracao.editar"),
  };
  const visible = TABS.filter((t) => t.key !== "configuracao" || caps.configView);
  const requested = (Array.isArray(sp.aba) ? sp.aba[0] : sp.aba) as TabKey | undefined;
  const tab: TabKey = visible.some((t) => t.key === requested) ? requested! : "a-faturar";
  const scope = await resolveDataScope(user, "financeiro.faturamento");
  const envio = tab === "notas" ? ENVIO_FILTERS.find((f) => f === (Array.isArray(sp.envio) ? sp.envio[0] : sp.envio)) : undefined;
  const [queue, allInvoices, products] = await Promise.all([
    getInvoiceQueue({ scope, hideValues: !values }),
    tab === "notas" && !envio ? listInvoices({ scope, hideValues: !values }) : Promise.resolve(null),
    tab === "configuracao" ? listFiscalProducts() : Promise.resolve([]),
  ]);
  const byState = (s: string) => queue.rows.filter((r) => r.state === s);
  // Cartões (padrão dos painéis): quantidade de cobranças com o valor delas embaixo (só com "Visualizar valores"), o que
  // cada um conta e de quando. "Emitidas, não enviadas" é o que falta enviar desde o início; "Enviadas", as do mês.
  const today = dateKey(new Date());
  const month = today.slice(0, 7);
  const monthName = formatDateKey(`${month}-01`, "MMMM");
  const { leadDays, moment } = queue.settings;
  const toInvoice = byState("a_faturar");
  const upcoming = byState("aguardando");
  const unsent = byState("emitida");
  const sentThisMonth = byState("enviada").filter((r) => r.invoiceSentAt && dateKey(r.invoiceSentAt).slice(0, 7) === month);
  const amount = (rows: InvoiceQueueRow[]) => (values ? formatCurrency(rows.reduce((s, r) => s + r.amount, 0)) : undefined);
  const lead = leadDays === 0 ? "entram no dia do vencimento" : `entram ${plural(leadDays, "dia")} antes`;
  // A aba Notas aberta por um cartão mostra só as notas que ele conta (as da fila, pelo número da nota).
  const envioIds = envio ? new Set((envio === "pendentes" ? unsent : sentThisMonth).flatMap((r) => (r.invoiceId ? [r.invoiceId] : []))) : undefined;
  const invoices = tab === "notas" ? (allInvoices ?? (await listInvoices({ scope, hideValues: !values, ids: envioIds }))) : [];

  return (
    <PageContainer size="full" className="max-w-[1480px]">
      <PageHeader
        title="Faturamento"
        description="Notas fiscais das cobranças: o que faturar, as notas emitidas e o envio ao cliente"
        breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Faturamento" }]}
      />

      {!queue.settings.stored && caps.configView ? (
        <p role="status" className="mb-4 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
          A configuração fiscal ainda não foi salva: estão valendo os padrões (adesão, mensalidade e serviço com NFS-e; hardware com NF-e; entra na fila {queue.settings.leadDays} dias antes do
          vencimento).{" "}
          <Link href="/financeiro/faturamento?aba=configuracao" className="font-medium underline">
            Conferir a configuração
          </Link>
        </p>
      ) : null}
      {!queue.settings.enabled ? (
        <p role="status" className="mb-4 rounded-md border border-border bg-surface-muted px-3 py-2 text-sm text-muted">
          O controle de notas fiscais está desligado na configuração fiscal: nenhuma cobrança pede nota.
        </p>
      ) : null}

      <KpiStrip columns={4} mobileColumns={2}>
        <StatCard
          label="A faturar"
          value={formatNumber(toInvoice.length)}
          count={amount(toInvoice)}
          icon={<FilePlus2 />}
          tone={toInvoice.length > 0 ? "warning" : "success"}
          valueTone={toInvoice.length > 0}
          hint={
            toInvoice.length === 0
              ? "Nenhuma nota a emitir agora"
              : moment === "pagamento"
                ? "Cobranças pagas que pedem nota"
                : `Vencem até ${formatDateKey(addDays(today, leadDays), "dd/MM")} · ${lead}`
          }
          href="/financeiro/faturamento?aba=a-faturar"
          compact
        />
        <StatCard
          label={`Próximas até ${formatDateKey(addDays(today, UPCOMING_DAYS), "dd/MM")}`}
          value={formatNumber(upcoming.length)}
          count={amount(upcoming)}
          icon={<CalendarClock />}
          tone="info"
          hint={moment === "pagamento" ? "Pedem nota quando forem pagas" : leadDays === 0 ? "Pedem nota; entram no dia do vencimento" : `Pedem nota; entram ${plural(leadDays, "dia")} antes do vencimento`}
          href="/financeiro/faturamento?aba=proximas"
          compact
        />
        <StatCard
          label="Emitidas, não enviadas"
          value={formatNumber(unsent.length)}
          count={amount(unsent)}
          icon={<Send />}
          tone={unsent.length > 0 ? "warning" : "success"}
          hint={unsent.length > 0 ? "Falta enviar a nota ao cliente · desde o início" : "Nenhuma nota esperando o envio"}
          href="/financeiro/faturamento?aba=notas&envio=pendentes"
          className={envio === "pendentes" ? "border-brand" : undefined}
          compact
        />
        <StatCard
          label={`Enviadas em ${monthName}`}
          value={formatNumber(sentThisMonth.length)}
          count={amount(sentThisMonth)}
          icon={<FileText />}
          tone="success"
          hint="Nota enviada ao cliente neste mês"
          href="/financeiro/faturamento?aba=notas&envio=mes"
          className={envio === "mes" ? "border-brand" : undefined}
          compact
        />
      </KpiStrip>

      {/* Abas (?aba=): no celular a faixa rola de lado com a borda esmaecida e a aba atual (aria-current) sempre à vista. */}
      <nav aria-label="Faturamento" className="mb-5">
        <ScrollRow className="items-center gap-1 border-b border-border">
          {visible.map((t) => {
            const active = t.key === tab;
            return (
              <Link
                key={t.key}
                href={`/financeiro/faturamento?aba=${t.key}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors md:min-h-[40px] [&_svg]:size-4",
                  active ? "border-brand text-brand-fg" : "border-transparent text-muted hover:text-foreground",
                )}
              >
                {t.icon}
                {t.label}
              </Link>
            );
          })}
        </ScrollRow>
      </nav>

      {tab === "a-faturar" ? <InvoiceQueue rows={byState("a_faturar")} can={caps} mode="a_faturar" /> : null}
      {tab === "proximas" ? <InvoiceQueue rows={byState("aguardando")} can={caps} mode="aguardando" /> : null}
      {tab === "dispensadas" ? <InvoiceQueue rows={byState("dispensada")} can={caps} mode="dispensada" /> : null}
      {tab === "notas" && envio ? (
        <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted" data-testid="invoice-filter">
          {envio === "pendentes" ? `Só as notas emitidas e ainda não enviadas ao cliente (${plural(invoices.length, "nota")}).` : `Só as notas enviadas em ${monthName} (${plural(invoices.length, "nota")}).`}
          <Link href="/financeiro/faturamento?aba=notas" className="font-medium text-brand-fg hover:underline">
            Ver todas as notas
          </Link>
        </p>
      ) : null}
      {tab === "notas" ? <InvoiceList rows={invoices} can={caps} /> : null}
      {tab === "configuracao" ? (
        <div className="grid gap-4">
          <FiscalSettingsForm settings={queue.settings} canEdit={caps.configEdit} />
          <ProductFiscalTable rows={products} canEdit={caps.configEdit} />
        </div>
      ) : null}
    </PageContainer>
  );
}
