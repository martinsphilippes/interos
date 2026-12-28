import type { Metadata } from "next";
import Link from "next/link";
import { MailX } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { getReportsPage } from "@/server/accountant-portal/reports";
import { sendMyReportAction, setMyReportAction, setPersonReportAction } from "@/server/accountant-portal/report-actions";
import { REPORT_INFO, REPORT_KINDS, REPORT_SEND_STATUS_LABELS, type ReportKind, type ReportSendStatus } from "@/domain/partners/office-reports";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { MyReports, OfficeReports, ReportPreview, SendReportNow } from "@/components/portal-contador/reports";

export const metadata: Metadata = { title: "Relatórios" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PATH = "/portal-contador/relatorios";
const SHORT: Record<ReportKind, string> = { dia: "Dia", semana: "Semana", mes: "Mês" };
const STATUS_TONE: Record<ReportSendStatus, BadgeProps["variant"]> = { enviado: "success", enviando: "info", falhou: "danger", vazio: "muted" };

/** Relatórios por e-mail (seção 8.3): cada um liga os seus, vê como chegam e pede um na hora; o responsável define os de todos. */
export default async function PortalContadorRelatorios({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.relatorios");
  const { relatorio } = await searchParams;
  const canManage = canPortal(ctx, "contador.relatorios.configurar");
  const kind = REPORT_KINDS.find((k) => k === relatorio) ?? "semana";
  const page = await getReportsPage(ctx, kind, { all: canPortal(ctx, "contador.relatorios.equipe.ver") });

  if (!page.me.available.length) {
    return (
      <PageContainer>
        <PageHeader title="Relatórios" description="Prazos e resultados do escritório por e-mail." />
        <Card>
          <EmptyState icon={<MailX />} title="Os relatórios precisam de um módulo do portal" description="Eles resumem as tarefas (TaskInter), os certificados, as licenças e as comissões. O escritório ainda não tem esses módulos: para contratar, fale com a Intercert." />
        </Card>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader title="Relatórios" description={`Seus prazos e resultados por e-mail, em ${ctx.user.email}. Ligue só o que quer receber.`} />

      {!page.emailOn ? (
        <div role="status" className="mb-4 rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm text-warning-fg">
          O envio de e-mail da Intercert ainda não está ligado. Suas escolhas ficam salvas e os relatórios começam a sair quando ele for ligado.
        </div>
      ) : null}

      <MyReports officeId={ctx.office.id} me={page.me} next={page.emailOn ? page.next : undefined} save={setMyReportAction} />

      {canManage && page.others.length ? (
        <Card className="mb-4">
          <CardHeader>
            <CardTitle>Outras pessoas do escritório</CardTitle>
            <CardDescription>Cada uma recebe só o que a função dela já vê no portal.</CardDescription>
          </CardHeader>
          <OfficeReports officeId={ctx.office.id} people={page.others} save={setPersonReportAction} />
        </Card>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,42rem)_minmax(16rem,1fr)]">
        <Card>
          <CardHeader className="gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>Como chega para você</CardTitle>
              <nav aria-label="Relatório na prévia" className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-surface-muted p-0.5">
                {REPORT_KINDS.map((k) => (
                  <Link key={k} href={`${PATH}?relatorio=${k}`} scroll={false} aria-label={REPORT_INFO[k].label} aria-current={k === kind ? "page" : undefined} className={cn("rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors", k === kind ? "bg-brand text-white" : "text-muted hover:bg-surface-hover hover:text-foreground")}>
                    {SHORT[k]}
                  </Link>
                ))}
              </nav>
            </div>
            {page.preview ? (
              <>
                <p className="text-sm text-muted">
                  Com os dados de agora. Assunto: <span className="font-medium text-foreground">{page.preview.subject}</span>
                </p>
                {page.emailOn ? <SendReportNow key={kind} officeId={ctx.office.id} kind={kind} send={sendMyReportAction} /> : null}
              </>
            ) : null}
          </CardHeader>
          {page.preview ? (
            <div className="overflow-hidden rounded-b-xl border-t border-border">
              <ReportPreview html={page.preview.html} title={`Prévia: ${REPORT_INFO[kind].label}`} />
            </div>
          ) : (
            <EmptyState size="sm" icon={<MailX />} title="Nada a informar agora" description="Nesse caso o e-mail não sai: você só recebe quando há algo para ver." />
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Últimos envios</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            {page.history.length ? (
              <ul className="divide-y divide-border text-sm">
                {page.history.map((h) => (
                  <li key={h.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <span className="block truncate text-foreground">{canManage ? `${h.personName} · ${SHORT[h.kind]}` : REPORT_INFO[h.kind].label}</span>
                      <span className="text-xs text-muted">{formatDateTime(h.at)}</span>
                    </span>
                    <Badge size="sm" variant={STATUS_TONE[h.status]}>
                      {REPORT_SEND_STATUS_LABELS[h.status]}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Nenhum envio ainda. Eles saem de manhã, nos dias indicados acima.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
