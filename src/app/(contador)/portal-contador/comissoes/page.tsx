import type { Metadata } from "next";
import Link from "next/link";
import { HandCoins } from "lucide-react";
import { requirePortalScreen } from "@/server/auth/partner-session";
import { getOfficeCommissions, type PortalCommissionRow } from "@/server/accountant-portal/commissions";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PORTAL_COMMISSION_GROUPS, PORTAL_COMMISSION_GROUP_LABELS, isPortalCommissionGroup, type PortalCommissionGroup } from "@/domain/partners/commissions";
import { formatCompetence, formatCurrency, formatDate } from "@/lib/format";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";

export const metadata: Metadata = { title: "Minhas comissões" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const COMPETENCE = /^\d{4}-\d{2}$/;
/** Sem filtro de situação, cada bloco mostra as primeiras; "ver todas" abre a situação inteira. */
const SECTION_LIMIT = 8;

const TONE: Record<PortalCommissionGroup, { badge: "success" | "warning" | "info" | "muted"; dot: string }> = {
  a_receber: { badge: "warning", dot: "bg-warning" },
  prevista: { badge: "info", dot: "bg-info" },
  paga: { badge: "success", dot: "bg-success" },
  cancelada: { badge: "muted", dot: "bg-muted-light" },
};

/** Quando: o que importa ao escritório em cada situação. */
function whenText(r: PortalCommissionRow): string | null {
  if (r.paidAt) return `Paga em ${formatDate(r.paidAt)}`;
  if (r.paymentDueAt) return `Pagamento agendado para ${formatDate(r.paymentDueAt)}`;
  if (r.group === "a_receber" && r.eligibleAt) return `Liberada em ${formatDate(r.eligibleAt)}`;
  if (r.group === "prevista" && r.expectedAt) return `Prevista para quando o cliente pagar (vence ${formatDate(r.expectedAt)})`;
  return null;
}

function href(group: PortalCommissionGroup | undefined, competence: string | undefined): string {
  const sp = new URLSearchParams();
  if (group) sp.set("situacao", group);
  if (competence) sp.set("competencia", competence);
  const q = sp.toString();
  return q ? `/portal-contador/comissoes?${q}` : "/portal-contador/comissoes";
}

/**
 * Minhas comissões (seção 7.4; D4): comissões do escritório inteiro pelas indicações que viraram venda, calculadas
 * pelas regras da Intercert. Cartões por situação e competência na URL. Sem base de cálculo, regra, contrato ou vendedor.
 */
export default async function PortalContadorComissoes({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.comissoes");
  const sp = await searchParams;
  const rawGroup = one(sp.situacao);
  const group = isPortalCommissionGroup(rawGroup) ? rawGroup : undefined;
  const rawComp = one(sp.competencia);
  const { rows, totals, competences } = await getOfficeCommissions(scopeOf(ctx));
  const competence = rawComp && COMPETENCE.test(rawComp) && competences.includes(rawComp) ? rawComp : undefined;
  const inComp = competence ? rows.filter((r) => r.competence === competence) : rows;
  // Com situação escolhida, a lista inteira dela; sem, um bloco por situação (as primeiras de cada) — as canceladas só
  // pelo cartão.
  const sections = (group ? [group] : PORTAL_COMMISSION_GROUPS.filter((g) => g !== "cancelada"))
    .map((g) => ({ group: g, all: inComp.filter((r) => r.group === g) }))
    .filter((section) => section.all.length > 0)
    .map((section) => ({ ...section, shown: group ? section.all : section.all.slice(0, SECTION_LIMIT) }));

  return (
    <PageContainer>
      <PageHeader title="Minhas comissões" description="Comissões do escritório pelas indicações que viraram venda, calculadas pelas regras da Intercert. O pagamento é feito pela Intercert." />
      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<HandCoins />}
            title="Nenhuma comissão ainda"
            description="Quando um cliente indicado pelo escritório (Clientes → Cadastrar cliente) vira venda, as comissões aparecem aqui, desde a previsão até o pagamento."
          />
        </Card>
      ) : (
        <>
          <ul className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {PORTAL_COMMISSION_GROUPS.map((g) => (
              <li key={g}>
                <Link
                  href={href(group === g ? undefined : g, competence)}
                  aria-current={group === g ? "true" : undefined}
                  className={cn("flex h-full flex-col gap-1 rounded-lg border bg-surface p-4 transition-colors hover:border-brand/50", group === g ? "border-brand" : "border-border")}
                >
                  <span className="flex items-center gap-2 text-sm text-muted">
                    <span className={cn("size-2 rounded-full", TONE[g].dot)} aria-hidden />
                    {PORTAL_COMMISSION_GROUP_LABELS[g]}
                  </span>
                  <span className="text-xl font-semibold text-foreground tabular-nums">{formatCurrency(totals[g].amount)}</span>
                  <span className="text-xs text-muted">{totals[g].count} comissão(ões)</span>
                </Link>
              </li>
            ))}
          </ul>

          <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
            {group ? <input type="hidden" name="situacao" value={group} /> : null}
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">Competência</span>
              <span className="relative"><SearchableSelect name="competencia" defaultValue={competence ?? ""} className="h-10 rounded-lg border border-border-strong bg-surface-muted px-3 text-sm text-foreground">
                <option value="">Todas</option>
                {competences.map((c) => (
                  <option key={c} value={c}>
                    {formatCompetence(c)}
                  </option>
                ))}
              </SearchableSelect></span>
            </label>
            <Button type="submit" variant="outline" className="h-10">
              Filtrar
            </Button>
            {group || competence ? (
              <Link href="/portal-contador/comissoes" className="ml-1 self-center text-sm text-brand-fg hover:underline">
                Limpar filtros
              </Link>
            ) : null}
          </form>

          {sections.length === 0 ? (
            <Card>
              <EmptyState size="sm" icon={<HandCoins />} title="Nenhuma comissão com esses filtros" />
            </Card>
          ) : (
            <div className="flex flex-col gap-5">
              {sections.map((section) => (
                <section key={section.group} aria-labelledby={`grupo-${section.group}`}>
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 id={`grupo-${section.group}`} className="text-base font-semibold text-foreground">
                      {PORTAL_COMMISSION_GROUP_LABELS[section.group]}
                    </h2>
                    {section.shown.length < section.all.length ? (
                      <Link href={href(section.group, competence)} className="text-sm text-brand-fg hover:underline">
                        Ver todas ({section.all.length})
                      </Link>
                    ) : null}
                  </div>
                  <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
                    {section.shown.map((r) => {
                      const when = whenText(r);
                      return (
                        <li key={r.id} className="flex flex-col gap-1.5 p-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <p className="font-medium text-foreground">{r.clientName}</p>
                            <p className="text-xs text-muted">
                              {r.system} · {r.slotLabel} · competência {formatCompetence(r.competence)}
                            </p>
                            {when ? <p className="text-xs text-muted">{when}</p> : null}
                          </div>
                          <div className="flex items-center gap-2 sm:flex-col sm:items-end">
                            <span className="font-semibold text-foreground tabular-nums">{formatCurrency(r.amount)}</span>
                            <Badge size="sm" variant={TONE[r.group].badge}>
                              {r.statusLabel}
                            </Badge>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
      <p className="mt-4 text-xs text-muted">Comissões da venda de certificados digitais: em breve.</p>
    </PageContainer>
  );
}
