import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { DRIVE_MAX_SELECTION } from "@/domain/partners/office-drive";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { reviewBatchAction } from "@/server/accountant-portal/chat-actions";
import { getBatchSetup, getBatchStart, type BatchSource } from "@/server/accountant-portal/chat-batches";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { UrlSelect } from "@/components/ui/url-select";
import { BatchForm } from "@/components/portal-contador/chat-batch-form";
import { BatchStarter } from "@/components/portal-contador/chat-batch-start";
import { NoNumber } from "@/components/portal-contador/chat-nav";
import { BATCHES_PATH, newBatchHref } from "@/components/portal-contador/chat-path";

export const metadata: Metadata = { title: "Novo envio" };
/** A conferência lê a carteira e as conversas inteiras. */
export const maxDuration = 60;

/**
 * ConnectInter: envio novo (seção 8.9). O endereço diz o que mandar: `arquivos` (do DriveInter), `pasta` e `mes`, ou
 * `tipo=aviso`. Sem nada disso, a tela mostra por onde começar.
 */
export default async function NovoEnvio({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePortalScreen("contador.conversas");
  if (!canPortal(ctx, "contador.conversas.enviar-lote")) redirect(BATCHES_PATH);
  const sp = await searchParams;
  const one = (name: string) => [sp[name]].flat()[0] ?? "";
  const fileIds = one("arquivos").split(",").filter(Boolean).slice(0, DRIVE_MAX_SELECTION);
  const from: BatchSource | undefined = fileIds.length ? { fileIds } : one("pasta") ? { folder: one("pasta"), competence: one("mes") } : undefined;
  const notice = !from && one("tipo") === "aviso";
  const crumbs = [{ label: "Envios", href: BATCHES_PATH }];

  if (!from && !notice) {
    const home = await getBatchStart(scopeOf(ctx));
    return (
      <PageContainer>
        <PageHeader title="Novo envio" description="As guias do mês, ou um aviso, para muitos clientes de uma vez pelo WhatsApp do escritório." breadcrumbs={[...crumbs, { label: "Novo" }]} />
        {home.channels.length ? <BatchStarter key={ctx.office.id} officeId={ctx.office.id} home={home} upload={canPortal(ctx, "contador.documentos.organizar")} /> : <NoNumber settings={canPortal(ctx, "contador.conversas.ajustes.ver")} />}
      </PageContainer>
    );
  }

  const setup = await getBatchSetup(ctx, { channelId: one("numero"), from });
  const title = notice ? "Novo aviso" : "Conferir o envio";
  const steps = [...crumbs, { label: "Novo", href: newBatchHref() }, { label: notice ? "Aviso" : "Conferir" }];
  if ("problem" in setup) {
    return (
      <PageContainer>
        <PageHeader title={title} breadcrumbs={steps} />
        <EmptyState
          icon={<CircleAlert />}
          title={setup.problem}
          action={
            <Button asChild variant="outline">
              <Link href={newBatchHref()}>Começar de novo</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  return (
    <PageContainer>
      <PageHeader
        title={title}
        description={setup.folder}
        breadcrumbs={steps}
        actions={setup.channels.length > 1 ? <UrlSelect param="numero" label="Número que manda" value={setup.channelId} options={setup.channels.map((c) => ({ value: c.id, label: [...new Set([c.label, c.phone])].join(" · ") }))} /> : undefined}
      />
      <BatchForm key={JSON.stringify([ctx.office.id, setup.channelId, from])} officeId={ctx.office.id} myName={ctx.user.name} setup={setup} from={from} check={reviewBatchAction} />
    </PageContainer>
  );
}
