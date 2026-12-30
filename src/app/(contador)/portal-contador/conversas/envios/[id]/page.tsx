import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { channelLabel } from "@/domain/partners/office-chat";
import { BATCH_FILTERS } from "@/domain/partners/office-chat-batch";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { officeNumbers } from "@/server/accountant-portal/chat";
import { cancelBatchAction } from "@/server/accountant-portal/chat-actions";
import { getBatch } from "@/server/accountant-portal/chat-batches";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PageContainer } from "@/components/layout/page-container";
import { BatchProgress } from "@/components/portal-contador/chat-batch-progress";

export const metadata: Metadata = { title: "Envio pelo WhatsApp" };

/** ConnectInter: um envio em lote, mensagem por mensagem (seção 8.9). */
export default async function Envio({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePortalScreen("contador.conversas");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const one = (name: string) => [sp[name]].flat()[0] ?? "";
  const filter = BATCH_FILTERS.find((f) => f === one("situacao"));
  const q = one("q").trim().slice(0, 100);
  const scope = scopeOf(ctx);
  const at = new Date().getTime();
  const [batch, numbers] = await Promise.all([getBatch(scope, id, { filter, q, page: Number(one("pagina")) || 1 }), officeNumbers(scope)]);
  if (!batch) notFound();
  const number = numbers.length > 1 ? numbers.find((n) => n.id === batch.batch.channelId) : undefined;
  return (
    <PageContainer>
      <BatchProgress officeId={ctx.office.id} at={at} start={batch} filter={filter} q={q} channel={number && channelLabel(number)} before={one("antes") === "1"} cancel={canPortal(ctx, "contador.conversas.enviar-lote") ? cancelBatchAction : undefined} />
    </PageContainer>
  );
}
