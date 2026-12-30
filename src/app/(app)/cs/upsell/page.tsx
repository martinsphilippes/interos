import type { Metadata } from "next";
import Link from "next/link";
import { LayoutGrid, Target, Trophy } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { csCapabilities, csLinks } from "@/server/cs/access";
import { getUpsellMatrix, type UpsellSituation } from "@/server/cs/queries";
import { OPPORTUNITY_KIND_LABELS, OPPORTUNITY_STAGE_LABELS, OPPORTUNITY_STAGE_VARIANT } from "@/components/clients/labels";
import { formatCurrency, formatNumber, formatRelative, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { SectionTitle } from "@/components/ui/section-title";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { OwnerCell } from "@/components/cs/cs-bits";
import { ScopeSelect } from "@/components/cs/scope-select";
import { UpsellMatrixView } from "@/components/cs/upsell-matrix";

export const metadata: Metadata = { title: "Upsell" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Recortes da lista "Oportunidades originadas pelo CS" abertos pelos cartões (?situacao=). */
const SITUATION_TEXT: Record<UpsellSituation, string> = { abertas: "em aberto, ainda em negociação", ganhas: "ganhas" };

/**
 * Upsell: matriz de produtos da carteira e oportunidades de expansão originadas pelo CS. Tela cs.upsell; a matriz
 * respeita o escopo efetivo e só quem pode gerar oportunidade vê as células clicáveis.
 */
export default async function UpsellPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("cs.upsell");
  const caps = csCapabilities(user);
  const links = csLinks(user);
  const sp = await searchParams;
  const data = await getUpsellMatrix(user, sp);
  const { totals } = data;
  const situation = data.filters.situation;
  // Cada cartão abre a lista com o seu recorte (o mesmo número); os outros parâmetros da tela (carteira, busca, produto
  // e página da matriz) ficam como estão.
  const listHref = (next?: UpsellSituation) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(sp)) {
      const v = Array.isArray(value) ? value[0] : value;
      if (v && key !== "situacao") qs.set(key, v);
    }
    if (next) qs.set("situacao", next);
    return `/cs/upsell${qs.size ? `?${qs}` : ""}#oportunidades`;
  };

  return (
    <PageContainer>
      <PageHeader
        title="Upsell e cross-sell"
        description={caps.upsell ? "Produtos contratados × disponíveis na carteira. Gere oportunidades para o vendedor responsável direto da matriz." : "Produtos contratados × disponíveis na carteira."}
        breadcrumbs={[{ label: "Customer Success", href: links.portfolio ? "/cs" : undefined }, { label: "Upsell" }]}
        actions={<ScopeSelect owners={data.owners} value={data.scope.param} restricted={data.scope.restricted} />}
      />

      {/* Valor e quantidade no mesmo cartão (o antigo "MRR em aberto" repetia o primeiro). */}
      <KpiStrip columns={3} className="mb-6">
        <StatCard
          label="Vendas adicionais em aberto"
          value={`${formatCurrency(totals.openMrr)}/mês`}
          count={plural(totals.open, "oportunidade")}
          icon={<Target />}
          tone="info"
          hint="Geradas pelo CS, ainda em negociação"
          href={listHref("abertas")}
          compact
        />
        <StatCard
          label="Vendas adicionais ganhas"
          value={`${formatCurrency(totals.wonMrr)}/mês`}
          count={plural(totals.won, "venda", "vendas")}
          icon={<Trophy />}
          tone="success"
          hint="Geradas pelo CS, desde o início"
          href={listHref("ganhas")}
          compact
        />
        <StatCard
          label="Combinações disponíveis"
          value={formatNumber(totals.available)}
          icon={<LayoutGrid />}
          tone="neutral"
          hint="Cliente × produto não contratado · carteira e catálogo inteiros"
          compact
        />
      </KpiStrip>

      <Card className="mb-8 overflow-hidden">
        <CardHeader className="pb-0">
          <CardTitle>Matriz da carteira</CardTitle>
          <CardDescription>
            {plural(data.clients, "cliente")} × {plural(data.catalog.length, "produto ativo", "produtos ativos")} no catálogo.
          </CardDescription>
        </CardHeader>
        <UpsellMatrixView data={data} canGenerate={caps.upsell} clientLink={links.client} />
      </Card>

      <section id="oportunidades" className="scroll-mt-20">
        <SectionTitle
          title="Oportunidades originadas pelo CS"
          count={data.opportunities.length}
          description={
            situation ? (
              <>
                Só as {SITUATION_TEXT[situation]}.{" "}
                <Link href={listHref()} className="font-medium text-foreground hover:text-brand hover:underline">
                  Ver todas
                </Link>
              </>
            ) : (
              "Vendas adicionais (upsell e cross-sell) abertas e ganhas, desde o início; as perdidas ficam de fora."
            )
          }
        />
        {data.opportunities.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Target />}
              title={situation === "abertas" ? "Nenhuma venda adicional do CS em negociação" : situation === "ganhas" ? "Nenhuma venda adicional do CS ganha" : "Nenhuma oportunidade gerada pelo CS"}
              description={caps.upsell && !situation ? "Use a matriz acima para gerar a primeira." : undefined}
            />
          </Card>
        ) : (
          <Card className="overflow-hidden">
            {/*
             * Tipo e data de criação ficam na segunda linha da oportunidade. iPad em pé: oportunidade, cliente, etapa e
             * mensal; iPad deitado: + vendedor e adesão; computador: + quem gerou. Sem versão de celular: enquanto essas
             * colunas estão escondidas, quem gerou vai na segunda linha da oportunidade, o vendedor embaixo do cliente e
             * a adesão embaixo do mensal.
             */}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Oportunidade</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Etapa</TableHead>
                  <TableHead className="text-right">Mensal</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Adesão</TableHead>
                  <TableHead className="hidden lg:table-cell">Vendedor</TableHead>
                  <TableHead className="hidden xl:table-cell">Gerada por</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.opportunities.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell className="min-w-[12rem] max-w-[300px]">
                      {links.opportunities ? (
                        <Link href={`/vendas/oportunidades?oportunidade=${o.id}`} className="line-clamp-2 break-words font-medium hover:text-brand hover:underline">
                          {o.title}
                        </Link>
                      ) : (
                        <span className="line-clamp-2 break-words font-medium">{o.title}</span>
                      )}
                      <p className="mt-0.5 text-xs text-muted">
                        {OPPORTUNITY_KIND_LABELS[o.kind]} · criada <span className="whitespace-nowrap">{formatRelative(o.createdAt)}</span>
                        {o.origin ? <span className="xl:hidden"> por {o.origin.name}</span> : null}
                      </p>
                    </TableCell>
                    <TableCell className="min-w-[8rem]">
                      {links.client ? (
                        <Link href={`/clientes/${o.clientId}`} className="hover:underline">
                          {o.tradeName}
                        </Link>
                      ) : (
                        o.tradeName
                      )}
                      {o.owner ? <p className="mt-0.5 text-xs text-muted lg:hidden">Vendedor: {o.owner.name}</p> : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant={OPPORTUNITY_STAGE_VARIANT[o.stage]} size="sm">
                        {OPPORTUNITY_STAGE_LABELS[o.stage]}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {formatCurrency(o.monthlyTotal)}
                      {o.setupTotal > 0 ? <span className="block text-xs text-muted lg:hidden">+ {formatCurrency(o.setupTotal)} adesão</span> : null}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums lg:table-cell">{formatCurrency(o.setupTotal)}</TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <OwnerCell owner={o.owner} />
                    </TableCell>
                    <TableCell className="hidden xl:table-cell">
                      <OwnerCell owner={o.origin} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </section>
    </PageContainer>
  );
}
