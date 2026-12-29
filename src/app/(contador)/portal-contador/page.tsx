import type { Metadata } from "next";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { getChatSummary, officeNumbers } from "@/server/accountant-portal/chat";
import { getAppSummary } from "@/server/accountant-portal/client-app";
import { getFinanceSummary } from "@/server/accountant-portal/finance";
import { getOfficeOverview } from "@/server/accountant-portal/overview";
import { getOfficeLicenses } from "@/server/accountant-portal/licenses";
import { getOfficeCommissions } from "@/server/accountant-portal/commissions";
import { getOfficeCertificates } from "@/server/accountant-portal/certificates";
import { getOfficeSales } from "@/server/accountant-portal/sales";
import { shouldInviteToReports } from "@/server/accountant-portal/reports";
import { getTaskSummary } from "@/server/accountant-portal/tasks";
import { getXmlSummary } from "@/server/accountant-portal/xml";
import { LICENSE_SITUATIONS, LICENSE_SITUATION_LABELS } from "@/domain/partners/licenses";
import { CERTIFICATE_SITUATION_LABELS } from "@/domain/certificates";
import { CHAT_VIEW_LABELS, waitText } from "@/domain/partners/office-chat";
import { TASK_SITUATION_LABELS, monthLabel } from "@/domain/partners/office-tasks";
import { scopeOf } from "@/server/accountant-portal/scope";
import { BASE_SUBMODULE, PORTAL_SUBMODULES } from "@/domain/partners/submodules";
import { PARTNER_LINK_CATEGORIES, PARTNER_LINK_CATEGORY_LABELS, PARTNER_OFFICE_STATUS_LABELS, PARTNER_ROLE_DESCRIPTIONS, PARTNER_ROLE_LABELS } from "@/domain/partners/types";
import { MONTH_SITUATION_LABELS } from "@/domain/partners/xml-texts";
import { formatCurrency, formatDocument, formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { APP_PATH, appHref } from "@/components/portal-contador/app-path";
import { CHAT_PATH, CHAT_SETTINGS_PATH } from "@/components/portal-contador/chat-path";
import { FINANCE_PATH } from "@/components/portal-contador/finance-views";
import { XML_PATH, xmlHref } from "@/components/portal-contador/xml-path";

export const metadata: Metadata = { title: "Visão geral" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Visão geral do Portal do Contador: o escritório ativo, a função da pessoa e os módulos contratados. */
export default async function PortalContadorHome({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.visao-geral");
  const sp = await searchParams;
  const denied = sp.erro === "sem-permissao";
  const overview = await getOfficeOverview(scopeOf(ctx));
  const modules = PORTAL_SUBMODULES.filter((s) => s.key !== BASE_SUBMODULE);
  const contracted = modules.filter((s) => ctx.submodules.has(s.key));
  const notContracted = modules.filter((s) => !ctx.submodules.has(s.key));
  const showPortfolio = canPortal(ctx, "contador.clientes.ver");
  const showLicenses = canPortal(ctx, "contador.licencas.ver");
  const showCommissions = canPortal(ctx, "contador.comissoes.ver");
  const showCertificates = canPortal(ctx, "contador.certificados.ver");
  const showSales = canPortal(ctx, "contador.vendas.ver");
  const licenses = showLicenses ? await getOfficeLicenses(scopeOf(ctx), ctx.office.licenseWindowDays) : null;
  const commissions = showCommissions ? await getOfficeCommissions(scopeOf(ctx)) : null;
  // Mesma leitura da tela Certificados (os totais não divergem entre telas).
  const certificates = showCertificates ? await getOfficeCertificates(scopeOf(ctx)) : null;
  // Mesma leitura da tela Venda de sistemas.
  const sales = showSales ? await getOfficeSales(scopeOf(ctx)) : null;
  // Mesmo recorte da tela Tarefas no mês corrente: quem executa vê as suas; os outros, as do escritório.
  const tasks = canPortal(ctx, "contador.tarefas.ver") ? await getTaskSummary(scopeOf(ctx)) : null;
  const ownTasks = ctx.role === "operador";
  // Os mesmos números do Movimento no mês corrente.
  const finance = canPortal(ctx, "contador.financeiro.ver") ? await getFinanceSummary(scopeOf(ctx)) : null;
  // Os mesmos números das abas. Sem o app criado, o cartão só interessa a quem pode criar.
  const summary = canPortal(ctx, "contador.app.ver") ? await getAppSummary(scopeOf(ctx), ctx.office) : null;
  const app = summary?.created || canPortal(ctx, "contador.app.ajustes.ver") ? summary : null;
  // Os mesmos números das abas. Sem número ligado, o cartão só interessa a quem pode ligar.
  const [chat, chatNumbers] = canPortal(ctx, "contador.conversas.ver") ? await Promise.all([getChatSummary(scopeOf(ctx)), officeNumbers(scopeOf(ctx))]) : [null, []];
  const chatSetup = canPortal(ctx, "contador.conversas.ajustes.ver");
  // Os mesmos números de Por cliente, no mês que fechou.
  const xml = canPortal(ctx, "contador.xml.ver") ? await getXmlSummary(scopeOf(ctx)) : null;
  const inviteReports = canPortal(ctx, "contador.relatorios.receber") && (await shouldInviteToReports(ctx));

  return (
    <PageContainer>
      <PageHeader
        title="Visão geral"
        description={`Olá, ${ctx.user.name.split(" ")[0]}. Este é o portal do escritório ${ctx.office.name}.`}
        actions={
          inviteReports ? (
            <Button asChild variant="outline">
              <Link href="/portal-contador/relatorios">
                <MailCheck /> Receber relatórios por e-mail
              </Link>
            </Button>
          ) : undefined
        }
      />

      {denied ? (
        <div role="alert" className="mb-6 rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm text-warning-fg">
          Você não tem acesso à tela que tentou abrir. Se precisar dela, fale com o responsável do seu escritório.
        </div>
      ) : null}

      {/* Primeira linha: escritório (com a sua função) ao lado dos módulos em 2 colunas. Antes eram 3 cards esticados até
          a altura de "Módulos do portal" e "Sua função" ficava 2/3 vazio. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Seu escritório</CardTitle>
            <CardDescription>{ctx.office.legalName ?? ctx.office.name}</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted">CNPJ</dt>
                <dd className="font-medium text-foreground">{formatDocument(ctx.office.document)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Situação</dt>
                <dd>
                  <Badge variant="success">{PARTNER_OFFICE_STATUS_LABELS[ctx.office.status]}</Badge>
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Pessoas com acesso</dt>
                <dd className="font-medium text-foreground">{formatNumber(overview.activeMembers)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Clientes na carteira</dt>
                <dd className="font-medium text-foreground">
                  {showPortfolio ? (
                    <Link href="/portal-contador/clientes" className="hover:text-brand-fg hover:underline">
                      {formatNumber(overview.activeClients)}
                    </Link>
                  ) : (
                    formatNumber(overview.activeClients)
                  )}
                </dd>
              </div>
            </dl>
            <div className="mt-4 border-t border-border pt-4 text-sm">
              <div className="flex justify-between gap-4">
                <span className="text-muted">Sua função</span>
                <span className="font-medium text-foreground">{PARTNER_ROLE_LABELS[ctx.role]}</span>
              </div>
              <p className="mt-1 text-muted">{PARTNER_ROLE_DESCRIPTIONS[ctx.role]}</p>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Módulos do portal</CardTitle>
            <CardDescription>O portal chega em etapas. Os módulos contratados aparecem no menu assim que ficam prontos.</CardDescription>
          </CardHeader>
          <CardContent>
            {contracted.length ? (
              <ul className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                {contracted.map((s) => (
                  <li key={s.key} className="flex items-center justify-between gap-3">
                    <span className="text-foreground">{s.label}</span>
                    <Badge variant={s.stage === "disponivel" ? "success" : "info"}>{s.stage === "disponivel" ? "Disponível" : "Em construção"}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Nenhum módulo além do básico está contratado para o escritório.</p>
            )}
            {notContracted.length ? (
              <p className="mt-4 text-sm text-muted">
                Não contratados: {notContracted.map((s) => s.label).join(", ")}. Para contratar, fale com a Intercert.
              </p>
            ) : null}
          </CardContent>
        </Card>

        {tasks ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>{ownTasks ? "Suas tarefas" : "Tarefas do escritório"}</CardTitle>
              <CardDescription>Neste mês, mais o que está atrasado.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ul className="grid grid-cols-2 gap-2 text-sm">
                {(["atrasada", "hoje", "semana", "aberta"] as const).map((s) => {
                  const count = (ownTasks ? tasks.mine : tasks.office)[s];
                  return (
                    <li key={s}>
                      <Link href={`/portal-contador/tarefas?situacao=${s}`} className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 hover:border-brand/50">
                        <span className="text-muted">{TASK_SITUATION_LABELS[s]}</span>
                        <span className={`font-semibold tabular-nums ${s === "atrasada" && count ? "text-danger-fg" : "text-foreground"}`}>{formatNumber(count)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <Button asChild variant="outline" className="self-start">
                <Link href="/portal-contador/tarefas">Ver tarefas</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {finance ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Financeiro do escritório</CardTitle>
              <CardDescription>O caixa de hoje e o que pede atenção.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <p className={`text-3xl font-semibold ${finance.balance < 0 ? "text-danger-fg" : "text-foreground"}`}>{formatCurrency(finance.balance)}</p>
              <ul className="grid grid-cols-2 gap-2 text-sm">
                {[
                  { label: "Pagar hoje", count: finance.dueToday, href: `${FINANCE_PATH}?tipo=pagar&situacao=hoje` },
                  { label: "Contas vencidas", count: finance.lateBills, href: `${FINANCE_PATH}?tipo=pagar&situacao=vencido`, alert: true },
                  { label: "Clientes em atraso", count: finance.owing.clients, href: `${FINANCE_PATH}/honorarios?ver=atraso`, alert: true },
                  { label: "Pagamentos avisados", count: finance.told, href: `${FINANCE_PATH}?situacao=avisado` },
                ].map((x) => (
                  <li key={x.label}>
                    <Link href={x.href} className="flex h-full items-center justify-between gap-2 rounded-md border border-border px-3 py-2 hover:border-brand/50">
                      <span className="text-muted">{x.label}</span>
                      <span className={`font-semibold tabular-nums ${x.alert && x.count ? "text-danger-fg" : "text-foreground"}`}>{formatNumber(x.count)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Button asChild variant="outline" className="self-start">
                <Link href={FINANCE_PATH}>Ver o financeiro</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {app ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>App dos clientes</CardTitle>
              <CardDescription>{app.created ? "O que espera o escritório e quem já usa." : "Um aplicativo com a marca do escritório, para receber e mandar documentos."}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {app.created ? (
                <ul className="grid grid-cols-2 gap-2 text-sm">
                  {[
                    { label: "Para responder", count: app.tickets, href: appHref("solicitacoes") },
                    { label: "Pedidos atrasados", count: app.late, href: appHref("pedidos", { situacao: "atrasado" }) },
                  ].map((x) => (
                    <li key={x.label}>
                      <Link href={x.href} className="flex h-full items-center justify-between gap-2 rounded-md border border-border px-3 py-2 hover:border-brand/50">
                        <span className="text-muted">{x.label}</span>
                        <span className={`font-semibold tabular-nums ${x.count ? "text-danger-fg" : "text-foreground"}`}>{formatNumber(x.count)}</span>
                      </Link>
                    </li>
                  ))}
                  <li className="col-span-2 flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                    <span className="text-muted">Clientes que já usam</span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {formatNumber(app.using)} de {formatNumber(app.clients)}
                    </span>
                  </li>
                </ul>
              ) : null}
              <Button asChild variant="outline" className="self-start">
                <Link href={APP_PATH}>{app.created ? "Ver o app dos clientes" : "Criar o app"}</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {chat && (chatNumbers.length || chatSetup) ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Conversas do WhatsApp</CardTitle>
              <CardDescription>
                {!chatNumbers.length ? "A equipe toda responde pelo número do escritório, sem perder ninguém." : chat.oldest ? `Esperando resposta há mais tempo: ${waitText(chat.oldest, new Date())}.` : "Ninguém espera resposta agora."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {chatNumbers.length ? (
                <ul className="grid grid-cols-2 gap-2 text-sm">
                  {[
                    { view: "responder" as const, count: chat.toReply, href: CHAT_PATH },
                    { view: "livres" as const, count: chat.free, href: `${CHAT_PATH}?aba=livres` },
                    { view: "minhas" as const, count: chat.mine, href: `${CHAT_PATH}?aba=minhas` },
                  ].map((x) => (
                    <li key={x.view} className="last:col-span-2">
                      <Link href={x.href} className="flex h-full items-center justify-between gap-2 rounded-md border border-border px-3 py-2 hover:border-brand/50">
                        <span className="text-muted">{CHAT_VIEW_LABELS[x.view]}</span>
                        <span className={`font-semibold tabular-nums ${x.count && x.view !== "minhas" ? "text-danger-fg" : "text-foreground"}`}>{formatNumber(x.count)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Button asChild variant="outline" className="self-start">
                <Link href={chatNumbers.length ? CHAT_PATH : CHAT_SETTINGS_PATH}>{chatNumbers.length ? "Ver as conversas" : "Ligar um número"}</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {xml ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Notas em XML</CardTitle>
              <CardDescription>Dos clientes do escritório, em {monthLabel(xml.month)}.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ul className="grid grid-cols-2 gap-2 text-sm">
                {(["sem-notas", "pendente", "pronto", "mudou"] as const).map((s) => (
                  <li key={s}>
                    <Link href={xmlHref("clientes", { situacao: s })} className="flex h-full items-center justify-between gap-2 rounded-md border border-border px-3 py-2 hover:border-brand/50">
                      <span className="text-muted">{MONTH_SITUATION_LABELS[s]}</span>
                      <span className={`font-semibold tabular-nums ${xml.counts[s] && (s === "pendente" || s === "mudou") ? "text-danger-fg" : "text-foreground"}`}>{formatNumber(xml.counts[s])}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Button asChild variant="outline" className="self-start">
                <Link href={XML_PATH}>Ver as notas</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {showPortfolio ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Carteira</CardTitle>
              <CardDescription>Clientes com vínculo ativo e o que cada um autorizou o escritório a ver.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <p className="text-3xl font-semibold text-foreground tabular-nums">{formatNumber(overview.activeClients)}</p>
              <ul className="flex flex-wrap gap-1.5">
                {PARTNER_LINK_CATEGORIES.filter((c) => overview.clientsByCategory[c] > 0).map((c) => (
                  <li key={c}>
                    <Link href={`/portal-contador/clientes?categoria=${c}`}>
                      <Badge variant="outline" className="hover:border-brand/60">
                        {PARTNER_LINK_CATEGORY_LABELS[c]}: {formatNumber(overview.clientsByCategory[c])}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
              <Button asChild variant="outline" className="self-start">
                <Link href="/portal-contador/clientes">Ver carteira</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {licenses ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Licenças</CardTitle>
              <CardDescription>Dos clientes da carteira, pela vigência do contrato. A vencer: nos próximos {licenses.windowDays} dias.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ul className="grid grid-cols-2 gap-2 text-sm">
                {LICENSE_SITUATIONS.map((s) => (
                  <li key={s}>
                    <Link href={`/portal-contador/licencas?situacao=${s}`} className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 hover:border-brand/50">
                      <span className="text-muted">{LICENSE_SITUATION_LABELS[s]}</span>
                      <span className="font-semibold text-foreground tabular-nums">{formatNumber(licenses.summary.totals[s])}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Button asChild variant="outline" className="self-start">
                <Link href="/portal-contador/licencas">Ver licenças</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {commissions ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Comissões</CardTitle>
              <CardDescription>Do escritório, pelas indicações que viraram venda.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-md border border-border px-3 py-2">
                  <dt className="text-muted">A receber</dt>
                  <dd className="font-semibold text-foreground tabular-nums">{formatCurrency(commissions.totals.a_receber.amount)}</dd>
                </div>
                <div className="rounded-md border border-border px-3 py-2">
                  <dt className="text-muted">Pagas</dt>
                  <dd className="font-semibold text-foreground tabular-nums">{formatCurrency(commissions.totals.paga.amount)}</dd>
                </div>
              </dl>
              <Button asChild variant="outline" className="self-start">
                <Link href="/portal-contador/comissoes">Ver comissões</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {certificates ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Certificados</CardTitle>
              <CardDescription>Da carteira e os vendidos pelo escritório. Vencem: nos próximos 30 dias.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ul className="grid grid-cols-2 gap-2 text-sm">
                {(["em_andamento", "a_vencer", "vencido", "valido"] as const).map((s) => (
                  <li key={s}>
                    <Link href={`/portal-contador/certificados?situacao=${s}`} className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 hover:border-brand/50">
                      <span className="text-muted">{s === "a_vencer" ? "Vencem em 30 dias" : CERTIFICATE_SITUATION_LABELS[s]}</span>
                      <span className="font-semibold text-foreground tabular-nums">{formatNumber(certificates.summary[s])}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Button asChild variant="outline" className="self-start">
                <Link href="/portal-contador/certificados">Ver certificados</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {sales ? (
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Venda de sistemas</CardTitle>
              <CardDescription>Pacotes do ERP vendidos pelo escritório, pela etapa do contrato.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-md border border-border px-3 py-2">
                  <dt className="text-muted">Em andamento</dt>
                  <dd className="font-semibold text-foreground tabular-nums">{formatNumber(sales.summary.preparacao + sales.summary.assinatura + sales.summary.pagamento)}</dd>
                </div>
                <div className="rounded-md border border-border px-3 py-2">
                  <dt className="text-muted">Em implantação</dt>
                  <dd className="font-semibold text-foreground tabular-nums">{formatNumber(sales.summary.implantacao)}</dd>
                </div>
                <div className="col-span-2 rounded-md border border-border px-3 py-2">
                  <dt className="text-muted">Mensalidade das vendas ativas</dt>
                  <dd className="font-semibold text-foreground tabular-nums">{formatCurrency(sales.monthlyTotal)}</dd>
                </div>
              </dl>
              <Button asChild variant="outline" className="self-start">
                <Link href="/portal-contador/vendas">Ver vendas</Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </PageContainer>
  );
}
