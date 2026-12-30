import { AlertTriangle, CalendarDays, CalendarClock, CheckCircle2, DollarSign, HeartPulse, MapPin, UserRound } from "lucide-react";
import type { Client360, ClientFormOptions } from "@/server/clients/queries";
import type { NewTicketOptions } from "@/components/support/new-ticket-dialog";
import type { PayerField } from "@/domain/bradesco-cobranca";
import { CLIENT_STATUS_LABELS, type ClientStatus } from "@/domain/constants";
import { formatCurrency, formatDate, formatDocument, formatRelative, initials, plural } from "@/lib/format";
import { RESTRICTED_HINT } from "@/components/finance/values";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { ClientActions } from "./client-actions";
import { HEALTH_LABELS } from "./client-badges";
import { JourneyProgress } from "./journey-progress";
import { accountManager, buildUpcoming } from "./overview-model";
import { ALL_CLIENT_SECTIONS, type ClientCapabilities, type ClientSectionAccess } from "./access-model";

export interface ClientHeaderProps {
  data: Client360;
  options: ClientFormOptions;
  ticketOptions: NewTicketOptions | null;
  /** Canais conectados de fato (registro de integrações). */
  channels?: { whatsapp: boolean; voip: boolean };
  /** Ações permitidas (calculadas no servidor). */
  can?: ClientCapabilities;
  /** Abre a edição nos campos que faltam para o boleto (`?editar=boleto`). */
  boletoMissing?: PayerField[];
}

const STATUS_VARIANT: Record<ClientStatus, NonNullable<BadgeProps["variant"]>> = {
  lead: "muted",
  prospect: "info",
  em_implantacao: "warning",
  ativo: "success",
  inativo: "outline",
  cancelado: "danger",
};
const STATUS_TEXT: Partial<Record<ClientStatus, string>> = { ativo: "Cliente ativo", inativo: "Cliente inativo", cancelado: "Cliente cancelado" };

function HeaderFact({ icon, label, children, className }: { icon: React.ReactNode; label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <span className="shrink-0 text-muted [&_svg]:size-5" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-xs text-muted">{label}</p>
        <div className="truncate text-sm font-medium text-foreground">{children}</div>
      </div>
    </div>
  );
}

/** Cabeçalho da Ficha 360º (padrão 12): identificação, gestor da conta, desde, cidade, ações e jornada. */
export function ClientHeader({ data, options, ticketOptions, channels, can, boletoMissing }: ClientHeaderProps) {
  const { client, contacts, workflow, users, availableProducts, ownedCategories } = data;
  const manager = accountManager(client, users);
  const city = [client.address?.city, client.address?.state].filter(Boolean).join(" — ");

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Operação" }, { label: "Clientes 360º", href: "/clientes" }, { label: client.tradeName }]}
        title="Cliente 360º"
        description="Visão completa do relacionamento com o cliente"
        className="mb-4"
      />
      <Card className="p-4 md:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <span
              aria-hidden
              className="flex size-16 shrink-0 items-center justify-center rounded-xl border border-secondary/30 bg-gradient-to-br from-secondary/35 to-info/15 text-xl font-bold tracking-tight text-foreground md:size-20 md:text-2xl"
            >
              {initials(client.tradeName)}
            </span>
            <div className="min-w-0">
              <h2 className="text-xl font-semibold leading-tight tracking-tight text-foreground md:text-2xl">{client.tradeName}</h2>
              {/* Razão social e CNPJ quebram linha entre si; o CNPJ nunca é cortado nem partido. */}
              {client.legalName !== client.tradeName || client.document ? (
                <p className="mt-0.5 break-words text-sm text-muted">
                  {client.legalName !== client.tradeName ? client.legalName : null}
                  {client.legalName !== client.tradeName && client.document ? " · " : null}
                  {client.document ? <span className="whitespace-nowrap">{formatDocument(client.document)}</span> : null}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge variant={STATUS_VARIANT[client.status]} size="md">
                  <span className="size-1.5 rounded-full bg-current" aria-hidden />
                  {STATUS_TEXT[client.status] ?? CLIENT_STATUS_LABELS[client.status]}
                </Badge>
                {client.tags?.slice(0, 4).map((tag) => (
                  <Badge key={tag} variant="muted" size="sm">
                    {tag}
                  </Badge>
                ))}
              </div>
            </div>
          </div>
          <ClientActions client={client} contacts={contacts} availableProducts={availableProducts} ownedCategories={ownedCategories} options={options} ticketOptions={ticketOptions} channels={channels} can={can} boletoMissing={boletoMissing} />
        </div>

        <div className="mt-4 grid gap-4 border-t border-border pt-4 sm:grid-cols-3 sm:divide-x sm:divide-border lg:grid-cols-[repeat(3,minmax(0,16rem))] [&>*]:sm:pl-4 [&>*:first-child]:sm:pl-0">
          <HeaderFact icon={<UserRound />} label={`Gestor da conta · ${manager.area}`}>
            {manager.user ? (
              <span className="inline-flex items-center gap-2">
                <Avatar name={manager.user.name} src={manager.user.avatarUrl} size="xs" />
                {manager.user.name}
              </span>
            ) : (
              <span className="text-muted-light">Sem responsável</span>
            )}
          </HeaderFact>
          <HeaderFact icon={<CalendarDays />} label={client.activatedAt ? "Cliente desde" : "Cadastrado em"}>
            {formatDate(client.activatedAt ?? client.createdAt, "MMM yyyy")}
          </HeaderFact>
          <HeaderFact icon={<MapPin />} label="Cidade">
            {city || <span className="text-muted-light">—</span>}
          </HeaderFact>
        </div>

        <div className="mt-4 border-t border-border pt-4">
          <p className="label-caps mb-2">Jornada do cliente</p>
          <JourneyProgress currentStage={client.currentStage} instanceId={workflow.instance?.id ?? client.workflowInstanceId} steps={workflow.steps} />
        </div>
      </Card>
    </>
  );
}

/**
 * Indicadores do cliente no padrão dos painéis (cada cartão responde uma pergunta e diz o que conta): receita mensal,
 * vencido, próximo vencimento e saúde. A aba Financeiro não repete os dois primeiros: mostra o que vem a seguir
 * (Vence até · Programado · Recebido no mês). "Vencido" abre as vencidas do cliente na Cobranças, quando o usuário
 * abre a tela (`canOpenBillings`, calculado no servidor); senão, fica sem link — a aba Financeiro não mostra esses
 * números, e um clique que não leva à lista que soma o cartão confunde. Os financeiros só com a seção
 * Financeiro da ficha; os valores só com "Visualizar valores" (financeiro.valores.ver, A13) — sem ela o número não é
 * renderizado ("Restrito"), e as quantidades continuam; a saúde só com a seção CS.
 */
export function ClientKpis({ data, sections = ALL_CLIENT_SECTIONS, showValues = true, canOpenBillings = false }: { data: Client360; sections?: ClientSectionAccess; showValues?: boolean; canOpenBillings?: boolean }) {
  const { client, financial } = data;
  const base = `/clientes/${client.id}`;
  const mrr = financial.mrr || client.mrr || 0;
  const overdue = financial.overdueCount > 0;
  const next = buildUpcoming(data)[0];
  const health = data.healthScore?.score ?? client.healthScore;
  const level = data.healthScore?.level ?? client.healthLevel;
  const healthTone = level === "saudavel" ? "success" : level === "atencao" ? "warning" : level === "risco" ? "danger" : "neutral";

  /*
   * Cards compactos em todos os tamanhos: no card completo o valor (28px) ao lado do ícone não cabe em 4 colunas
   * (iPad e computador de 1440px) e quebrava no meio do número ("R$ 2.752,0" / "0"). No compacto a fonte acompanha
   * a largura do card.
   */
  const money = (value: number) => (showValues ? formatCurrency(value) : "Restrito");
  // Renovação e fim de vigência trazem a mensalidade do contrato, não o valor de uma cobrança.
  const nextAmount = next?.amount ? ` · ${money(next.amount)}${next.kind !== "cobranca" && showValues ? "/mês" : ""}` : "";
  const cards = (
    <>
      {sections.financeiro ? (
        <>
          <StatCard
            compact
            label="Receita mensal"
            value={mrr > 0 ? money(mrr) : "—"}
            count={financial.mrrContracts > 0 ? plural(financial.mrrContracts, "contrato ativo", "contratos ativos") : undefined}
            icon={<DollarSign />}
            tone="brand"
            hint={!showValues ? RESTRICTED_HINT : financial.mrrContracts > 0 ? "Mensalidades dos contratos liberados" : mrr > 0 ? "Estimada pelo cadastro do cliente: nenhum contrato com mensalidade" : "Nenhum contrato com mensalidade"}
          />
          <StatCard
            compact
            label="Vencido"
            value={money(financial.overdueAmount)}
            count={overdue ? plural(financial.overdueCount, "cobrança") : "nenhuma cobrança"}
            icon={overdue ? <AlertTriangle /> : <CheckCircle2 />}
            tone={overdue ? "danger" : "success"}
            valueTone={overdue}
            href={canOpenBillings ? `/financeiro/cobrancas?cliente=${encodeURIComponent(client.id)}&aba=vencidas` : undefined}
            hint={overdue ? "Passou do vencimento e não foi pago" : "Tudo em dia"}
          />
          <StatCard
            compact
            label="Próximo vencimento"
            value={next ? formatDate(next.date) : "—"}
            icon={<CalendarClock />}
            tone={next ? "info" : "neutral"}
            hint={next ? `${next.title}${nextAmount}` : "Nenhum vencimento à frente"}
          />
        </>
      ) : null}
      {sections.cs ? (
        <StatCard
          compact
          label="Saúde do cliente"
          value={
            health !== undefined ? (
              <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
                {/* Nota de 0 a 100, como na aba CS (sem "%": não é uma proporção). */}
                {health}
                {level ? <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", healthTone === "success" ? "bg-success-soft text-success-fg" : healthTone === "warning" ? "bg-warning-soft text-warning-fg" : "bg-danger-soft text-danger-fg")}>{HEALTH_LABELS[level]}</span> : null}
              </span>
            ) : (
              "—"
            )
          }
          icon={<HeartPulse />}
          tone={healthTone}
          href={`${base}?aba=cs`}
          hint={health === undefined ? "Calculada após a ativação" : data.healthScore ? `Nota de 0 a 100 · calculada ${formatRelative(data.healthScore.computedAt)}` : "Nota de 0 a 100"}
        />
      ) : null}
    </>
  );
  if (!sections.financeiro && !sections.cs) return null;
  const columns = sections.financeiro && sections.cs ? 4 : sections.financeiro ? 3 : 2;
  return (
    <KpiStrip columns={columns} mobileColumns={2} className="mt-4">
      {cards}
    </KpiStrip>
  );
}
