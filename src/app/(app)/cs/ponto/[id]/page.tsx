import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { getPontoCompany, pontoSourceStatus } from "@/server/ponto/source";
import {
  PONTO_SEVERE_OCCURRENCES,
  activeEmployees,
  formatCnpj,
  formatMinutes,
  isNearLimit,
  summarizeCompany,
  teamBankMinutes,
  toAccountantView,
} from "@/domain/ponto/types";
import { formatCompetence, formatDateKey, formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { LinkTabs } from "@/components/conversations/link-tabs";
import {
  AlertLine,
  ClosureBadge,
  ClosuresTable,
  EmployeesTable,
  ExportsGrid,
  FolhaLocked,
  HoursTable,
  NoAlerts,
  NowTable,
  OccurrencesTable,
  PunchesTable,
  RequestsTable,
  SimulationNotice,
  SubscriptionBadge,
} from "@/components/ponto/ponto-views";

export const metadata: Metadata = { title: "Ponto eletrônico" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const TABS = [
  ["resumo", "Resumo"],
  ["colaboradores", "Colaboradores"],
  ["marcacoes", "Marcações"],
  ["solicitacoes", "Solicitações"],
  ["ocorrencias", "Ocorrências"],
  ["fechamentos", "Fechamentos"],
  ["horas", "Horas e banco"],
  ["arquivos", "Arquivos"],
  ["plano", "Plano e assinatura"],
  ["historico", "Histórico"],
] as const;
type Tab = (typeof TABS)[number][0];
/** Abas que o contador não vê (dados comerciais e internos da Intercert). */
const INTERNAL_TABS: readonly Tab[] = ["plano", "historico"];

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Empresa no sistema de ponto (tela cs.ponto): uma aba por grupo de dados da integração. `?visao=contador` mostra o
 * mesmo cliente como o escritório contábil veria no Portal do Contador (toAccountantView).
 */
export default async function PontoCompanyPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await requireScreen("cs.ponto");
  const { id } = await params;
  const sp = await searchParams;
  const company = await getPontoCompany(decodeURIComponent(id));
  if (!company) notFound();
  const status = pontoSourceStatus();

  const accountant = first(sp.visao) === "contador";
  const visible = TABS.filter(([key]) => !accountant || !INTERNAL_TABS.includes(key));
  const asked = first(sp.aba);
  const tab: Tab = visible.find(([key]) => key === asked)?.[0] ?? "resumo";
  const base = `/cs/ponto/${encodeURIComponent(company.id)}`;
  const href = (next: { aba?: string; visao?: string }) => {
    const qs = new URLSearchParams();
    const aba = next.aba ?? tab;
    if (aba !== "resumo") qs.set("aba", aba);
    const visao = next.visao ?? (accountant ? "contador" : "");
    if (visao) qs.set("visao", visao);
    const s = qs.toString();
    return s ? `${base}?${s}` : base;
  };

  const view = accountant ? toAccountantView(company) : null;
  const summary = summarizeCompany(company);
  const active = activeEmployees(company);
  const locked = accountant && !company.folhaAuthorized;

  let content: React.ReactNode;
  if (locked && tab !== "resumo") {
    content = <FolhaLocked office={company.accountantOffice} />;
  } else if (tab === "resumo") {
    const severe = company.occurrences.filter((o) => PONTO_SEVERE_OCCURRENCES.includes(o.kind)).length;
    content = locked ? (
      <FolhaLocked office={company.accountantOffice} />
    ) : (
      <>
        {/* Cada cartão abre a aba com a lista que forma o número. */}
        <KpiStrip columns={4} className="mb-6">
          <StatCard
            label="Colaboradores ativos"
            value={formatNumber(active)}
            tone="info"
            hint={!accountant && company.maxEmployees ? `De ${formatNumber(company.maxEmployees)} do plano (${formatPercent(active / company.maxEmployees)} em uso)` : "Sem os desligados"}
            href={href({ aba: "colaboradores" })}
            compact
          />
          {accountant ? (
            <StatCard
              label={summary.closure.month ? `Fechamento de ${formatCompetence(summary.closure.month)}` : "Fechamento do mês"}
              value={summary.closure.total ? `${summary.closure.signed} de ${summary.closure.total} assinaram` : "Não fechado"}
              tone={summary.closure.state === "assinado" ? "success" : "warning"}
              hint={summary.closure.month ? "Último mês fechado no sistema de ponto" : "Nenhum mês fechado ainda"}
              href={href({ aba: "fechamentos" })}
              compact
            />
          ) : (
            <StatCard
              label="Bateram ponto (7 dias)"
              value={formatPercent(company.usage7d)}
              tone={summary.lowUsage ? "danger" : "success"}
              hint="Dos colaboradores que precisam bater, nos últimos 7 dias"
              href={href({ aba: "marcacoes" })}
              compact
            />
          )}
          <StatCard
            label="Solicitações pendentes"
            value={formatNumber(summary.pendingRequests)}
            tone={summary.pendingRequests ? "warning" : "success"}
            hint={summary.pendingRequests ? "Ajustes e abonos esperando resposta" : "Nenhum ajuste ou abono esperando"}
            href={href({ aba: "solicitacoes" })}
            compact
          />
          <StatCard
            label="Banco de horas da equipe"
            value={formatMinutes(teamBankMinutes(company), true)}
            tone="neutral"
            hint={`Saldo somado de ${plural(active, "ativo", "ativos")} (+ a favor, − devendo)`}
            href={href({ aba: "horas" })}
            compact
          />
        </KpiStrip>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Agora</CardTitle>
            </CardHeader>
            <CardContent>
              <NowTable employees={company.employees} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Alertas automáticos</CardTitle>
            </CardHeader>
            <CardContent>
              {(() => {
                const items: React.ReactNode[] = [];
                if (!accountant && isNearLimit(active, company.maxEmployees))
                  items.push(<AlertLine key="limite" tone="purple">{`Está com ${active} de ${company.maxEmployees} colaboradores: sugerir um plano maior.`}</AlertLine>);
                if (!accountant && summary.lowUsage)
                  items.push(<AlertLine key="uso" tone="danger">{`Só ${formatPercent(company.usage7d)} bateram ponto na semana: avisar o CS.`}</AlertLine>);
                if (summary.closure.state !== "assinado")
                  items.push(
                    <AlertLine key="fech" tone="warning">
                      Fechamento do mês: <ClosureBadge closure={summary.closure} />
                    </AlertLine>,
                  );
                if (severe && !accountant) items.push(<AlertLine key="occ" tone="info">{`${plural(severe, "ocorrência grave", "ocorrências graves")} no período (falta ou localização falsa).`}</AlertLine>);
                return items.length ? <ul className="flex flex-col gap-3">{items}</ul> : <NoAlerts />;
              })()}
            </CardContent>
          </Card>
        </div>
      </>
    );
  } else if (tab === "colaboradores") {
    content = <EmployeesTable employees={view ? view.employees : company.employees} accountant={accountant} />;
  } else if (tab === "marcacoes") {
    content = <PunchesTable punches={view ? view.punches : company.punches} accountant={accountant} />;
  } else if (tab === "solicitacoes") {
    content = <RequestsTable requests={view ? view.requests : company.requests} />;
  } else if (tab === "ocorrencias") {
    content = <OccurrencesTable occurrences={view ? view.occurrences : company.occurrences} />;
  } else if (tab === "fechamentos") {
    content = <ClosuresTable closures={view ? view.closures : company.closures} />;
  } else if (tab === "horas") {
    content = <HoursTable rows={view ? view.hours : company.hours} />;
  } else if (tab === "arquivos") {
    content = <ExportsGrid />;
  } else if (tab === "plano") {
    content = (
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Plano no sistema de ponto</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">Plano</dt>
              <dd>{company.planName ?? "Sem plano definido"}</dd>
              <dt className="text-muted">Limite</dt>
              <dd>{company.maxEmployees ? `${company.maxEmployees} colaboradores` : "—"}</dd>
              <dt className="text-muted">Ativos</dt>
              <dd>{active}</dd>
              <dt className="text-muted">Cobrança do ponto</dt>
              <dd>
                <SubscriptionBadge value={company.subscription} />
              </dd>
              <dt className="text-muted">Validade</dt>
              <dd>{company.planValidUntil ? formatDateKey(company.planValidUntil) : "—"}</dd>
            </dl>
            <p className="mt-3 text-xs text-muted">Mudar ou desativar o plano a partir do contrato chega na fase 3 da integração.</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cliente no INTEROS</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            {company.clientId ? (
              <p>Ligado ao cliente pelo CNPJ. O contrato e a mensalidade do Intercert Ponto ficam na ficha do cliente.</p>
            ) : (
              <p>Nenhum cliente do INTEROS tem este CNPJ. Ligue a empresa a um cliente na configuração da integração.</p>
            )}
          </CardContent>
        </Card>
      </div>
    );
  } else {
    content = (
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {company.history.map((h, i) => (
          <li key={i} className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3 text-sm">
            <span className="w-28 shrink-0 tabular-nums text-muted">{h.at}</span>
            <span>{h.text}</span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <PageContainer>
      <Link href="/cs/ponto" className="mb-2 inline-flex min-h-10 items-center gap-1 text-sm text-brand-fg hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Todas as empresas
      </Link>
      <PageHeader
        title={company.name}
        description={`${formatCnpj(company.cnpj)} · ${company.units.join(" e ")}${company.planName && !accountant ? ` · ${company.planName}` : ""}`}
        breadcrumbs={[{ label: "Customer Success" }, { label: "Ponto eletrônico", href: "/cs/ponto" }, { label: company.name }]}
        actions={
          <>
            <div role="group" aria-label="Ver como" className="inline-flex rounded-lg border border-border bg-surface-muted p-0.5">
              <Link
                href={href({ visao: "" })}
                aria-current={accountant ? undefined : "page"}
                className={`inline-flex min-h-9 items-center rounded-md px-3 text-sm ${accountant ? "text-muted hover:text-foreground" : "bg-brand text-white"}`}
              >
                Visão INTEROS
              </Link>
              <Link
                href={href({ visao: "contador", aba: INTERNAL_TABS.includes(tab) ? "resumo" : tab })}
                aria-current={accountant ? "page" : undefined}
                className={`inline-flex min-h-9 items-center rounded-md px-3 text-sm ${accountant ? "bg-brand text-white" : "text-muted hover:text-foreground"}`}
              >
                Visão do contador
              </Link>
            </div>
            {accountant ? null : (
              <Button size="sm" disabled title="Disponível quando o conector estiver ligado">
                <ExternalLink /> Abrir painel do Ponto
              </Button>
            )}
          </>
        }
      />
      {status.mode === "simulacao" ? <SimulationNotice /> : null}
      {accountant ? (
        <div className="mb-4 rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm">
          {`É isto que ${company.accountantOffice ?? "o escritório contábil do cliente"} veria no Portal do Contador: sem localização, sem foto, sem plano e valores, com o CPF mascarado. `}
          {company.folhaAuthorized ? "O cliente autorizou “Folha”." : "O cliente não autorizou “Folha”: o contador só vê que a empresa usa o ponto."}
        </div>
      ) : null}
      <LinkTabs label="Dados da empresa no ponto" active={tab} tabs={visible.map(([key, label]) => ({ key, label, href: href({ aba: key }) }))}>
        {content}
      </LinkTabs>
    </PageContainer>
  );
}
