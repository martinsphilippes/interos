import type { Metadata } from "next";
import Link from "next/link";
import { Building2, Briefcase, Inbox, MailQuestion, Sparkles, Users } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { listPartnerOfficesForAdmin, listSalesRepOptions } from "@/server/partners/admin-queries";
import { assistantMonth } from "@/server/partners/assistant";
import { costLabel } from "@/domain/partners/office-assistant";
import { PARTNER_OFFICE_STATUS_LABELS } from "@/domain/partners/types";
import { SUBMODULE_BY_KEY } from "@/domain/partners/submodules";
import { formatDocument, formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PartnerOfficeDialog } from "@/components/partners-admin/partner-office-dialog";

export const metadata: Metadata = { title: "Parceiros" };

const STATUS_VARIANT = { ativo: "success", implantacao: "info", suspenso: "warning", encerrado: "muted" } as const;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const BASE_PATH = "/admin/parceiros";

/** Recortes da lista abertos pelos cartões (?situacao=): os escritórios que formam o número de cada cartão. */
const SITUATIONS = {
  ativos: "os escritórios ativos",
  convites: "os escritórios com convite pendente",
  pedidos: "os escritórios com pedido aguardando decisão",
} as const;
type Situation = keyof typeof SITUATIONS;

const isSituation = (value: string | undefined): value is Situation => Boolean(value) && Object.hasOwn(SITUATIONS, value as string);

/**
 * Administração › Parceiros: escritórios contábeis do Portal do Contador, com pessoas, carteira e submódulos de cada um.
 * O cadastro nasce em implantação; o escritório só abre o portal depois de ativado (com um responsável convidado).
 */
export default async function PartnersPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("admin.parceiros");
  const sp = await searchParams;
  const canCreate = can(user, "admin.parceiros.criar");
  const [overview, reps, assistant] = await Promise.all([listPartnerOfficesForAdmin(), canCreate ? listSalesRepOptions() : Promise.resolve([]), assistantMonth()]);
  const { rows: allRows, totals } = overview;
  const withAssistant = assistant.used > 0 || allRows.some((r) => r.submodules.includes("assistente"));
  const requested = Array.isArray(sp.situacao) ? sp.situacao[0] : sp.situacao;
  const situation = isSituation(requested) ? requested : undefined;
  const rows =
    situation === "ativos"
      ? allRows.filter((r) => r.status === "ativo")
      : situation === "convites"
        ? allRows.filter((r) => r.invitedMembers > 0)
        : situation === "pedidos"
          ? allRows.filter((r) => r.pendingRequests > 0)
          : allRows;

  return (
    <PageContainer size="full">
      <PageHeader
        title="Parceiros"
        description="Escritórios contábeis do Portal do Contador: cadastro, pessoas com acesso, carteira de clientes e submódulos contratados."
        breadcrumbs={[{ label: "Administração", href: "/admin" }, { label: "Parceiros" }]}
        actions={canCreate ? <PartnerOfficeDialog reps={reps} /> : null}
      />
      <KpiStrip columns={withAssistant ? 6 : 5} mobileColumns={2}>
        <StatCard
          label="Escritórios ativos"
          value={formatNumber(totals.activeOffices)}
          icon={<Building2 />}
          tone="info"
          hint={`Com o portal liberado · de ${plural(allRows.length, "cadastrado")}`}
          href={`${BASE_PATH}?situacao=ativos`}
          compact
        />
        <StatCard
          label="Pessoas ativas"
          value={formatNumber(totals.activePeople)}
          icon={<Users />}
          tone="neutral"
          hint="Em escritórios ativos; cada pessoa conta uma vez"
          href={`${BASE_PATH}?situacao=ativos`}
          compact
        />
        <StatCard
          label="Convites pendentes"
          value={formatNumber(totals.pendingInvites)}
          icon={<MailQuestion />}
          tone={totals.pendingInvites > 0 ? "warning" : "success"}
          hint={totals.pendingInvites > 0 ? "Convidados que ainda não entraram no portal" : "Nenhum convite pendente"}
          href={`${BASE_PATH}?situacao=convites`}
          compact
        />
        <StatCard
          label="Clientes vinculados"
          value={formatNumber(totals.activeClients)}
          icon={<Briefcase />}
          tone="neutral"
          hint="Vínculos ativos em escritórios ativos"
          href={`${BASE_PATH}?situacao=ativos`}
          compact
        />
        <StatCard
          label="Pedidos aguardando decisão"
          value={formatNumber(totals.pendingRequests)}
          icon={<Inbox />}
          tone={totals.pendingRequests > 0 ? "warning" : "success"}
          hint={totals.pendingRequests > 0 ? "Cadastros e correções pedidos pelos escritórios" : "Nenhum pedido aguardando decisão"}
          href={`${BASE_PATH}?situacao=pedidos`}
          compact
        />
        {/* Sem link: não há lista de perguntas nesta tela. */}
        {withAssistant ? <StatCard label="Perguntas à IA neste mês" value={formatNumber(assistant.used)} icon={<Sparkles />} tone="neutral" hint={`Custo estimado de ${costLabel(assistant.costMicros)}`} compact /> : null}
      </KpiStrip>
      {situation ? (
        <p role="status" className="mb-3 text-sm text-muted">
          Mostrando só {SITUATIONS[situation]}: {plural(rows.length, "escritório")}.{" "}
          <Link href={BASE_PATH} className="font-medium text-brand-fg hover:underline">
            Ver todos
          </Link>
        </p>
      ) : null}
      {allRows.length === 0 ? (
        <Card>
          <EmptyState icon={<Building2 />} title="Nenhum escritório parceiro" description={canCreate ? "Cadastre o primeiro escritório contábil, convide o responsável e ative." : "Quando a Intercert cadastrar escritórios, eles aparecem aqui."} />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={<Building2 />} title="Nenhum escritório nesta situação" description="Veja todos os escritórios pelo link acima." />
        </Card>
      ) : (
        <Card>
          {/*
            No celular ficam escritório, pessoas e clientes (situação, submódulos e vendedor vão em linhas menores na
            célula do escritório); a partir do iPad, todas as colunas. Conteúdo alinhado ao topo: a lista de submódulos
            deixava a primeira linha alta, com o nome solto no meio.
          */}
          <Table className="min-w-0">
            <TableHeader>
              <TableRow>
                <TableHead>Escritório</TableHead>
                <TableHead className="hidden sm:table-cell">Situação</TableHead>
                <TableHead className="text-right">Pessoas</TableHead>
                <TableHead className="text-right">Clientes</TableHead>
                <TableHead className="hidden md:table-cell">Submódulos</TableHead>
                <TableHead className="hidden md:table-cell">Vendedor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className="[&>td]:align-top">
                  <TableCell>
                    <Link href={`/admin/parceiros/${r.id}`} className="font-medium text-foreground hover:text-brand-fg hover:underline">
                      {r.name}
                    </Link>
                    <div className="text-xs text-muted">{formatDocument(r.document)}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <Badge variant={STATUS_VARIANT[r.status]} size="sm" className="sm:hidden">
                        {PARTNER_OFFICE_STATUS_LABELS[r.status]}
                      </Badge>
                      {r.pendingRequests ? (
                        <Badge size="sm" variant="warning">
                          {plural(r.pendingRequests, "pedido")} aguardando
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-muted md:hidden">
                      {plural(r.submodules.length, "submódulo")}
                      {r.salesRepName ? ` · vendedor ${r.salesRepName}` : ""}
                    </p>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <Badge variant={STATUS_VARIANT[r.status]}>{PARTNER_OFFICE_STATUS_LABELS[r.status]}</Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatNumber(r.activeMembers)}
                    {r.invitedMembers ? <span className="block whitespace-nowrap text-xs text-muted">+{plural(r.invitedMembers, "convidado")}</span> : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatNumber(r.activeClients)}</TableCell>
                  <TableCell className="hidden max-w-[280px] text-sm text-muted md:table-cell">{r.submodules.map((k) => SUBMODULE_BY_KEY.get(k)?.label ?? k).join(", ")}</TableCell>
                  <TableCell className="hidden text-sm text-muted md:table-cell">{r.salesRepName ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </PageContainer>
  );
}
