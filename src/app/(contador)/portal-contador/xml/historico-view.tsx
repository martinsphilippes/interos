import { History } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { XML_MOVES_PAGE_SIZE, getXmlMoves } from "@/server/accountant-portal/xml";
import { undoXmlImportAction } from "@/server/accountant-portal/xml-actions";
import { formatNumber } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { UrlPagination } from "@/components/portal-contador/url-nav";
import { XmlMoveList } from "@/components/portal-contador/xml-moves";
import { pageOf, type ViewProps } from "./view";

/** O que entrou e o que saiu, quem fez e o que foi recusado. */
export async function HistoricoView({ ctx, scope, home, sp }: ViewProps) {
  const { rows, page, total } = await getXmlMoves(scope, home, pageOf(sp));
  return (
    <>
      {rows.length ? (
        <>
          <XmlMoveList key={page} officeId={ctx.office.id} rows={rows} canExport={canPortal(ctx, "contador.xml.exportar")} undo={canPortal(ctx, "contador.xml.excluir") ? undoXmlImportAction : undefined} />
          <UrlPagination page={page} pageSize={XML_MOVES_PAGE_SIZE} total={total} />
        </>
      ) : (
        <Card>
          <EmptyState icon={<History />} title="Nada por aqui ainda" description="Cada importação e cada exportação fica registrada, com quem fez e o que foi recusado." />
        </Card>
      )}
      <p className="mt-4 text-sm text-muted">
        {formatNumber(home.usage.notes)} de {formatNumber(home.usage.limit)} notas guardadas.
      </p>
    </>
  );
}
