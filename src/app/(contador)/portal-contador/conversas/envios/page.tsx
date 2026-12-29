import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, FileText, Megaphone, Plus, Send } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { officeNumbers } from "@/server/accountant-portal/chat";
import { listBatches } from "@/server/accountant-portal/chat-batches";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { BatchStatusBadge, batchLine } from "@/components/portal-contador/chat-batch-parts";
import { ChatNav, NoNumber } from "@/components/portal-contador/chat-nav";
import { BATCHES_PATH, batchHref, newBatchHref } from "@/components/portal-contador/chat-path";
import { formatWhen } from "@/lib/format";

export const metadata: Metadata = { title: "Envios pelo WhatsApp" };

/** ConnectInter: os envios em lote do escritório, do mais novo para o mais antigo (seção 8.9). */
export default async function Envios({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePortalScreen("contador.conversas");
  const before = [(await searchParams).antes].flat()[0];
  const scope = scopeOf(ctx);
  const [{ rows, before: older }, numbers] = await Promise.all([listBatches(scope, before), officeNumbers(scope)]);
  const sends = canPortal(ctx, "contador.conversas.enviar-lote");
  const settings = canPortal(ctx, "contador.conversas.ajustes.ver");
  const ready = numbers.some((n) => n.status === "ativo");
  const start = (
    <Button asChild>
      <Link href={newBatchHref()}>
        <Plus /> Novo envio
      </Link>
    </Button>
  );
  return (
    <PageContainer>
      <PageHeader title="Envios pelo WhatsApp" description="As guias do mês e os avisos, para muitos clientes de uma vez." actions={sends && ready && rows.length ? start : undefined} />
      <ChatNav active="envios" settings={settings} className="mb-4" />
      {rows.length ? (
        <Card className="overflow-hidden">
          <ul>
            {rows.map((b) => {
              const Icon = b.kind === "documentos" ? FileText : Megaphone;
              return (
                <li key={b.id} className="border-b border-border last:border-b-0">
                  <Link href={batchHref(b.id)} className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-hover md:px-5">
                    <Icon className="size-5 shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{b.title}</span>
                        <BatchStatusBadge status={b.status} />
                      </span>
                      <span className="mt-0.5 block text-sm text-muted">{batchLine(b)}</span>
                      <span className="block text-xs text-muted">
                        {b.byName}, {formatWhen(b.createdAt)}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : !ready ? (
        <NoNumber settings={settings} />
      ) : (
        <EmptyState
          icon={<Send />}
          title={before ? "Não há envios mais antigos" : "Mande as guias do mês de uma vez"}
          description={before ? undefined : "Cada cliente recebe os documentos dele na conversa de sempre, e você acompanha quem recebeu e quem leu."}
          action={sends && !before ? start : undefined}
        />
      )}
      {before || older ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {before ? (
            <Button asChild variant="outline" size="sm" className="max-md:h-11">
              <Link href={BATCHES_PATH}>Voltar aos mais novos</Link>
            </Button>
          ) : null}
          {older ? (
            <Button asChild variant="outline" size="sm" className="max-md:h-11">
              <Link href={`${BATCHES_PATH}?${new URLSearchParams({ antes: older })}`}>Mostrar mais antigos</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
    </PageContainer>
  );
}
