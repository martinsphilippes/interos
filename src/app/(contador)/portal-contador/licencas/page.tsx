import type { Metadata } from "next";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { requirePortalScreen } from "@/server/auth/partner-session";
import { getOfficeLicenses, type LicenseRow } from "@/server/accountant-portal/licenses";
import { scopeOf } from "@/server/accountant-portal/scope";
import { LICENSE_SITUATIONS, LICENSE_SITUATION_LABELS, isLicenseSituation, type LicenseSituation } from "@/domain/partners/licenses";
import { formatDateKey, formatDocument, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";

export const metadata: Metadata = { title: "Licenças" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const TONE: Record<LicenseSituation, { badge: "success" | "warning" | "danger" | "muted"; bar: string }> = {
  ativa: { badge: "success", bar: "bg-success" },
  a_vencer: { badge: "warning", bar: "bg-warning" },
  vencida: { badge: "danger", bar: "bg-danger" },
  suspensa: { badge: "muted", bar: "bg-muted-light" },
};

/** Fim da vigência dito pelo que importa ao contador: já venceu, vence hoje, vence em N dias ou vai até a data. */
function endText(r: LicenseRow): string {
  if (!r.endDateKey || r.daysToEnd === undefined) return "Sem prazo de vigência";
  const date = formatDateKey(r.endDateKey);
  if (r.daysToEnd < 0) return `Venceu em ${date}`;
  if (r.daysToEnd === 0) return "Vence hoje";
  if (r.situation === "a_vencer") return `Vence em ${r.daysToEnd} ${r.daysToEnd === 1 ? "dia" : "dias"} · ${date}`;
  return `Vigência até ${date}`;
}

/**
 * Licenças dos clientes da carteira (categoria licenças): o produto contratado no Interos é a licença, o produto do
 * catálogo é o sistema e a vigência do contrato dá a situação (decisão D-L1). Cada cartão abre a lista já filtrada
 * (na URL). Sem valores.
 */
export default async function PortalContadorLicencas({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.licencas");
  const sp = await searchParams;
  const raw = one(sp.situacao);
  const filter = isLicenseSituation(raw) ? raw : undefined;
  const { rows, summary, windowDays } = await getOfficeLicenses(scopeOf(ctx), ctx.office.licenseWindowDays);
  const visible = filter ? rows.filter((r) => r.situation === filter) : rows;
  const max = Math.max(1, ...summary.systems.map((s) => s.total));
  const shownSystems = summary.systems.slice(0, 8);

  return (
    <PageContainer>
      <PageHeader title="Licenças" description={`Licenças dos clientes da carteira nos sistemas da Intercert. "A vencer" = fim da vigência do contrato nos próximos ${windowDays} dias.`} />
      {rows.length === 0 ? (
        <Card>
          <EmptyState icon={<KeyRound />} title="Nenhuma licença na carteira" description="As licenças aparecem para os clientes da carteira que autorizaram a categoria Licenças." />
        </Card>
      ) : (
        <>
          <ul className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
            {LICENSE_SITUATIONS.map((s) => (
              <li key={s}>
                <Link
                  href={filter === s ? "/portal-contador/licencas" : `/portal-contador/licencas?situacao=${s}`}
                  aria-current={filter === s ? "true" : undefined}
                  className={cn("flex h-full flex-col gap-1 rounded-lg border bg-surface p-4 transition-colors hover:border-brand/50", filter === s ? "border-brand" : "border-border")}
                >
                  <span className="flex items-center gap-2 text-sm text-muted">
                    <span className={cn("size-2 rounded-full", TONE[s].bar)} aria-hidden />
                    {LICENSE_SITUATION_LABELS[s]}
                  </span>
                  <span className="text-2xl font-semibold text-foreground tabular-nums">{formatNumber(summary.totals[s])}</span>
                </Link>
              </li>
            ))}
            <li className="col-span-2 lg:col-span-1">
              <div className="flex h-full flex-col gap-1 rounded-lg border border-border bg-surface p-4">
                <span className="text-sm text-muted">Sistemas</span>
                <span className="text-2xl font-semibold text-foreground tabular-nums">{formatNumber(summary.systems.length)}</span>
              </div>
            </li>
          </ul>

          <Card className="mb-5">
            <CardHeader>
              <CardTitle>Licenças por sistema</CardTitle>
              <CardDescription>Situação das licenças dos seus clientes em cada sistema.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-3">
                {shownSystems.map((sys) => (
                  <li
                    key={sys.system}
                    className="grid gap-1 sm:grid-cols-[minmax(0,14rem)_1fr_auto] sm:items-center sm:gap-3"
                    aria-label={`${sys.system}: ${LICENSE_SITUATIONS.map((s) => `${sys.counts[s]} ${LICENSE_SITUATION_LABELS[s].toLowerCase()}`).join(", ")}`}
                  >
                    <span className="truncate text-sm text-foreground">{sys.system}</span>
                    <span className="flex h-2.5 overflow-hidden rounded-full bg-surface-hover" style={{ width: `${Math.max(8, (sys.total / max) * 100)}%` }} aria-hidden>
                      {LICENSE_SITUATIONS.filter((s) => sys.counts[s] > 0).map((s) => (
                        <span key={s} className={TONE[s].bar} style={{ width: `${(sys.counts[s] / sys.total) * 100}%` }} />
                      ))}
                    </span>
                    <span className="text-xs text-muted tabular-nums">{formatNumber(sys.total)} licença(s)</span>
                  </li>
                ))}
              </ul>
              {summary.systems.length > shownSystems.length ? <p className="mt-3 text-xs text-muted">+ {summary.systems.length - shownSystems.length} sistema(s) fora desta lista.</p> : null}
            </CardContent>
          </Card>

          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">{filter ? `Licenças: ${LICENSE_SITUATION_LABELS[filter].toLowerCase()}` : "Todas as licenças"}</h2>
            {filter ? (
              <Link href="/portal-contador/licencas" className="text-sm text-brand-fg hover:underline">
                Ver todas
              </Link>
            ) : null}
          </div>
          {visible.length === 0 ? (
            <Card>
              <EmptyState size="sm" icon={<KeyRound />} title={`Nenhuma licença ${filter ? LICENSE_SITUATION_LABELS[filter].toLowerCase() : ""}`} />
            </Card>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
              {visible.map((r) => (
                <li key={`${r.clientId}-${r.productId}-${r.endDateKey ?? ""}`} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">
                      <Link href={`/portal-contador/clientes/${encodeURIComponent(r.clientId)}`} className="hover:text-brand-fg hover:underline">
                        {r.clientName}
                      </Link>
                    </p>
                    <p className="text-xs text-muted">
                      {r.system}
                      {r.plan ? ` · ${r.plan}` : ""}
                      {r.document ? ` · ${formatDocument(r.document)}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span>{endText(r)}</span>
                    {r.autoRenew && r.situation === "a_vencer" ? <Badge size="sm" variant="info">Renova automaticamente</Badge> : null}
                    {r.implementing ? <Badge size="sm" variant="muted">Em implantação</Badge> : null}
                    <Badge size="sm" variant={TONE[r.situation].badge}>
                      {LICENSE_SITUATION_LABELS[r.situation]}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </PageContainer>
  );
}
