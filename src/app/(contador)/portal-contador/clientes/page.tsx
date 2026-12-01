import type { Metadata } from "next";
import Link from "next/link";
import { Briefcase, ChevronRight, Search } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { filterPortfolio, listPortfolio } from "@/server/accountant-portal/portfolio";
import { getOfficeRequests } from "@/server/accountant-portal/requests";
import { requestClientRegistrationAction } from "@/server/accountant-portal/request-actions";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PARTNER_LINK_CATEGORIES, PARTNER_LINK_CATEGORY_LABELS, isPartnerLinkCategory } from "@/domain/partners/types";
import { formatDate, formatDateTime, formatDocument, formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { RegisterClientDialog } from "@/components/portal-contador/client-requests";

export const metadata: Metadata = { title: "Clientes" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Carteira do escritório (fase consulta): clientes com vínculo ativo, cada um só nas categorias autorizadas. Busca e
 * filtro ficam na URL (o formulário é GET: funciona sem JavaScript e o endereço pode ser compartilhado).
 */
export default async function PortalContadorClientes({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.clientes");
  const sp = await searchParams;
  const q = (one(sp.q) ?? "").slice(0, 100);
  const rawCategory = one(sp.categoria);
  const category = isPartnerLinkCategory(rawCategory) ? rawCategory : undefined;
  const scope = scopeOf(ctx);
  const [all, requests] = await Promise.all([listPortfolio(scope), getOfficeRequests(scope)]);
  const canRegister = canPortal(ctx, "contador.clientes.cadastrar");
  const rows = filterPortfolio(all, { q, category });
  const back = new URLSearchParams();
  if (q) back.set("q", q);
  if (category) back.set("categoria", category);
  const suffix = back.size ? `?${back.toString()}` : "";

  return (
    <PageContainer>
      <PageHeader
        title="Clientes"
        description={`Carteira do escritório ${ctx.office.name}: cada cliente aparece só nas categorias que autorizou.`}
        actions={canRegister ? <RegisterClientDialog officeId={ctx.office.id} action={requestClientRegistrationAction} /> : null}
      />
      <Card className="mb-4">
        <CardContent>
          <form action="/portal-contador/clientes" method="get" role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex flex-1 flex-col gap-1.5 text-sm">
              <span className="text-muted">Buscar</span>
              <Input name="q" defaultValue={q} placeholder="Nome ou CPF/CNPJ" leadingIcon={<Search />} maxLength={100} aria-label="Buscar por nome ou CPF/CNPJ" />
            </label>
            <label className="flex flex-col gap-1.5 text-sm sm:w-56">
              <span className="text-muted">Categoria autorizada</span>
              <Select name="categoria" defaultValue={category ?? ""} options={[{ value: "", label: "Todas" }, ...PARTNER_LINK_CATEGORIES.map((c) => ({ value: c, label: PARTNER_LINK_CATEGORY_LABELS[c] }))]} />
            </label>
            <div className="flex gap-2">
              <Button type="submit">Filtrar</Button>
              {q || category ? (
                <Button asChild variant="ghost">
                  <Link href="/portal-contador/clientes">Limpar</Link>
                </Button>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      {all.length === 0 ? (
        <Card>
          <EmptyState icon={<Briefcase />} title="Nenhum cliente na carteira ainda" description="Os clientes aparecem aqui quando a Intercert vincula o cliente ao escritório, com a autorização dele." />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={<Search />} title="Nenhum cliente com esse filtro" description="Confira o nome ou o documento, ou limpe o filtro." />
        </Card>
      ) : (
        <>
          <p className="mb-2 text-sm text-muted">
            {formatNumber(rows.length)} de {formatNumber(all.length)} cliente(s)
          </p>
          <ul className="flex flex-col gap-2">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/portal-contador/clientes/${encodeURIComponent(r.id)}${suffix}`}
                  className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3 transition-colors hover:border-brand/50 hover:bg-surface-hover"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">{r.tradeName}</span>
                    <span className="block text-xs text-muted">
                      {r.document ? formatDocument(r.document) : "Sem documento"}
                      {r.city ? ` · ${r.city}${r.state ? `/${r.state}` : ""}` : ""} · na carteira desde {formatDate(r.since)}
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {r.categories.map((c) => (
                        <Badge key={c} size="sm" variant="outline">
                          {PARTNER_LINK_CATEGORY_LABELS[c]}
                        </Badge>
                      ))}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {requests.length ? (
        <section aria-labelledby="enviados" className="mt-8">
          <h2 id="enviados" className="mb-1 text-base font-semibold text-foreground">
            Enviados à Intercert
          </h2>
          <p className="mb-3 text-sm text-muted">Cadastros de cliente e pedidos de correção do escritório, com a resposta da Intercert.</p>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">{r.subject}</span>
                  <Badge size="sm" variant="outline">
                    {r.kindLabel}
                  </Badge>
                  <Badge size="sm" variant={r.status === "pendente" ? "info" : r.status === "aprovada" ? "success" : "muted"}>
                    {r.statusLabel}
                  </Badge>
                </div>
                <p className="text-xs text-muted">
                  {r.document ? `${formatDocument(r.document)} · ` : ""}enviado por {r.requestedByName} em {formatDateTime(r.createdAt)}
                  {r.decidedAt ? ` · respondido em ${formatDateTime(r.decidedAt)}` : ""}
                </p>
                {r.outcome ? <p className="text-sm text-muted">{r.outcome}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </PageContainer>
  );
}
