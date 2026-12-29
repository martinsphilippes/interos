import { CheckCircle2 } from "lucide-react";
import { canPortal } from "@/server/auth/partner-session";
import { getXmlOrphans } from "@/server/accountant-portal/xml";
import { registerXmlClientsAction, removeXmlOrphansAction } from "@/server/accountant-portal/xml-actions";
import { MAX_ORPHAN_GROUPS } from "@/domain/partners/xml-views";
import { formatNumber } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { XmlOrphanList } from "@/components/portal-contador/xml-orphans";
import type { ViewProps } from "./view";

/** Notas de quem não está em Meus clientes: cadastrar quem falta, ou excluir o que veio por engano. */
export async function SemClienteView({ ctx, scope, home }: ViewProps) {
  const { groups, notes, read, more } = await getXmlOrphans(scope, home);
  const partial = read < notes;
  const shown = [partial && `as ${formatNumber(read)} notas mais recentes`, more && `os ${MAX_ORPHAN_GROUPS} que mais aparecem`].filter(Boolean);
  const canRegister = canPortal(ctx, "contador.meus-clientes.gerir");
  if (!groups.length)
    return (
      <Card>
        <EmptyState icon={<CheckCircle2 />} title="Toda nota tem cliente" description="Aqui aparecem as notas em que ninguém é cliente do escritório: quase sempre, um cliente novo que ainda não foi cadastrado." />
      </Card>
    );
  return (
    <>
      <p className="mb-4 max-w-3xl text-sm text-muted">
        {notes === 1 ? "1 nota é" : `${formatNumber(notes)} notas são`} de quem não está em Meus clientes. {canRegister ? "Cadastre quem for do escritório, e as notas vão sozinhas para o mês de cada um." : "Peça ao responsável para cadastrar quem for do escritório: as notas vão sozinhas para o mês de cada um."}
        {shown.length ? ` Aqui estão ${shown.join(" e, nelas, ")}. Resolvidos estes, os outros aparecem.` : ""}
      </p>
      <XmlOrphanList officeId={ctx.office.id} groups={groups} partial={partial} register={canRegister ? registerXmlClientsAction : undefined} remove={canPortal(ctx, "contador.xml.excluir") ? removeXmlOrphansAction : undefined} />
    </>
  );
}
