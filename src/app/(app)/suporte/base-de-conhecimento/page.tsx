import type { Metadata } from "next";
import { BookOpen, Eye, Layers, Plus, ThumbsUp } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { articleDraftFromTicket } from "@/server/support/knowledge-search";
import { getTicket, listArticles } from "@/server/support/queries";
import { formatNumber, formatPercent, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { ArticleEditor } from "@/components/support/article-editor";
import { ArticlesList } from "@/components/support/articles-list";

export const metadata: Metadata = { title: "Base de Conhecimento" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const BASE_PATH = "/suporte/base-de-conhecimento";

/**
 * Base de conhecimento organizada por produto, módulo, categoria, problema e palavras-chave (rascunhos só com a seção
 * suporte.base-de-conhecimento.rascunhos.ver). ?chamado=<id> abre o editor com o rascunho gerado a partir do chamado
 * (exige criar artigo e o chamado dentro do escopo de Chamados).
 */
export default async function KnowledgeBasePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("suporte.base-de-conhecimento");
  const sp = await searchParams;
  const canCreate = can(user, "suporte.base-de-conhecimento.criar");
  const showDrafts = can(user, "suporte.base-de-conhecimento.rascunhos.ver");
  const sourceTicketId = first(sp.chamado);
  const [{ articles, products, categories, modules }, source] = await Promise.all([listArticles({ includeDrafts: showDrafts }), canCreate && sourceTicketId ? getTicket(sourceTicketId, user) : Promise.resolve(null)]);

  const published = articles.filter((a) => a.published);
  const drafts = articles.length - published.length;
  const votes = published.reduce((s, a) => s + a.helpful + a.notHelpful, 0);
  const helpful = published.reduce((s, a) => s + a.helpful, 0);
  const views = published.reduce((s, a) => s + a.views, 0);
  const organized = published.filter((a) => a.module && a.problem && a.keywords.length > 0).length;
  const situacao = first(sp.situacao);
  // Publicados e visualizações abrem a lista dos publicados; sem rascunhos à vista, a lista inteira já é isso.
  const publishedHref = drafts > 0 ? `${BASE_PATH}?situacao=publicado` : BASE_PATH;

  return (
    <PageContainer>
      <PageHeader
        title="Base de Conhecimento"
        description="Soluções documentadas por produto, módulo e problema: consulte antes de responder e registre o que resolveu."
        breadcrumbs={[{ label: "Suporte", href: "/suporte" }, { label: "Base de Conhecimento" }]}
        actions={
          canCreate ? (
            source ? (
              <ArticleEditor
                products={products}
                categories={categories}
                modules={modules}
                sourceTicketId={source.ticket.id}
                initial={articleDraftFromTicket(source.ticket)}
                defaultOpen
                trigger={
                  <Button className="min-h-[44px] md:min-h-0">
                    <Plus /> Artigo do chamado {source.ticket.number}
                  </Button>
                }
              />
            ) : (
              <ArticleEditor
                products={products}
                categories={categories}
                modules={modules}
                trigger={
                  <Button className="min-h-[44px] md:min-h-0">
                    <Plus /> Novo artigo
                  </Button>
                }
              />
            )
          ) : null
        }
      />
      <KpiStrip columns={4} mobileColumns={2} className="mb-2">
        <StatCard
          compact
          label="Artigos publicados"
          value={formatNumber(published.length)}
          icon={<BookOpen />}
          tone="purple"
          href={publishedHref}
          hint={published.length === 0 ? "Nenhum artigo publicado ainda" : drafts > 0 ? `Em toda a base agora, sem ${plural(drafts, "rascunho")}` : "Em toda a base agora"}
        />
        <StatCard
          compact
          label="Organizados"
          value={published.length ? formatPercent(organized / published.length) : "—"}
          icon={<Layers />}
          tone="info"
          hint={published.length ? `${formatNumber(organized)} de ${plural(published.length, "publicado")} com módulo, problema e palavras-chave` : "Nenhum artigo publicado ainda"}
        />
        <StatCard compact label="Visualizações" value={formatNumber(views)} icon={<Eye />} tone="secondary" href={publishedHref} hint="Desde o início, somando os artigos publicados" />
        <StatCard
          compact
          label="Avaliados como úteis"
          value={votes > 0 ? formatPercent(helpful / votes) : "—"}
          icon={<ThumbsUp />}
          tone={votes === 0 ? "neutral" : helpful / votes >= 0.8 ? "success" : "warning"}
          hint={votes > 0 ? `${formatNumber(helpful)} de ${plural(votes, "voto")} desde o início` : "Nenhum voto ainda"}
        />
      </KpiStrip>
      <p className="mb-5 text-xs text-muted">Estes números são de toda a base: a busca e os filtros abaixo não os mudam.</p>
      <ArticlesList
        articles={articles}
        products={products}
        categories={categories}
        modules={modules}
        initial={{ q: first(sp.q), produto: first(sp.produto), modulo: first(sp.modulo), categoria: first(sp.categoria), situacao: situacao === "publicado" || situacao === "rascunho" ? situacao : "" }}
      />
    </PageContainer>
  );
}
