import type { Metadata } from "next";
import { AlertTriangle } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { getXmlHome } from "@/server/accountant-portal/xml";
import { finishXmlImportAction, undoXmlImportAction } from "@/server/accountant-portal/xml-actions";
import { formatBytes } from "@/domain/stored-files";
import { formatNumber } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { ViewNav } from "@/components/portal-contador/page-nav";
import { XmlImportButton } from "@/components/portal-contador/xml-import";
import { XML_VIEWS, xmlHref, type XmlView } from "@/components/portal-contador/xml-path";
import { ChavesView } from "./chaves-view";
import { ClientesView } from "./clientes-view";
import { HistoricoView } from "./historico-view";
import { NotasView } from "./notas-view";
import { NumerosView } from "./numeros-view";
import { SemClienteView } from "./sem-cliente-view";
import { oneOf, type ViewProps } from "./view";

export const metadata: Metadata = { title: "Notas em XML" };
/** Desfazer e cadastrar mexem em milhares de notas por vez: as ações desta página têm até um minuto. */
export const maxDuration = 60;

const VIEW_LABELS: Record<XmlView, string> = { clientes: "Por cliente", numeros: "Números que faltam", notas: "Notas", "sem-cliente": "Sem cliente", chaves: "Conferir chaves", historico: "Histórico" };
const VIEWS: Record<XmlView, (props: ViewProps) => React.ReactNode | Promise<React.ReactNode>> = { clientes: ClientesView, numeros: NumerosView, notas: NotasView, "sem-cliente": SemClienteView, chaves: ChavesView, historico: HistoricoView };
/** A partir daqui o espaço aparece em destaque. */
const NEARLY_FULL = 0.8;

/**
 * XMLInter: as notas fiscais dos clientes, em XML (seção 8.8). Importar, ver de quem falta, cobrar e exportar para o
 * sistema contábil. Tudo o que filtra fica na URL.
 */
export default async function PortalContadorXml({ searchParams }: { searchParams: Promise<ViewProps["sp"]> }) {
  const ctx = await requirePortalScreen("contador.xml");
  const sp = await searchParams;
  const scope = scopeOf(ctx);
  const home = await getXmlHome(scope, ctx.office);
  const view = oneOf(sp.visao, XML_VIEWS) ?? "clientes";
  const counts: Partial<Record<XmlView, number>> = { numeros: home.gaps.reduce((sum, g) => sum + g.n, 0), "sem-cliente": home.orphans };
  const { notes, limit, bytes, maxBytes } = home.usage;
  // Poucas notas muito grandes acabam com o espaço antes da quantidade.
  const [used, what] = bytes / maxBytes > notes / limit ? [bytes / maxBytes, `${formatBytes(bytes)} de ${formatBytes(maxBytes)}`] : [notes / limit, `${formatNumber(notes)} de ${formatNumber(limit)} notas`];
  return (
    <PageContainer>
      <PageHeader
        title="Notas em XML"
        description="As notas de cada cliente, mês a mês: o que chegou, o que falta e o que já foi para o sistema contábil."
        actions={canPortal(ctx, "contador.xml.importar") ? <XmlImportButton officeId={ctx.office.id} finish={finishXmlImportAction} undo={canPortal(ctx, "contador.xml.excluir") ? undoXmlImportAction : undefined} /> : null}
      />
      <ViewNav className="mb-4" label="Notas em XML" views={XML_VIEWS.map((v) => ({ key: v, label: VIEW_LABELS[v], active: view === v, count: counts[v], href: xmlHref(v) }))} />
      {used >= NEARLY_FULL ? (
        <p className="mb-4 flex gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {used >= 1 ? "O espaço para guardar notas acabou" : "O espaço para guardar notas está acabando"}: {what}. Peça mais à Intercert.
          </span>
        </p>
      ) : null}
      {await VIEWS[view]({ ctx, scope, home, sp })}
    </PageContainer>
  );
}
