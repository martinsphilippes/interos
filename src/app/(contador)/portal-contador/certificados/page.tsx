import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheck } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { getCertificateSaleOptions, getOfficeCertificates, type PortalCertificateRow } from "@/server/accountant-portal/certificates";
import { sellPortalCertificateAction } from "@/server/accountant-portal/certificate-actions";
import { scopeOf } from "@/server/accountant-portal/scope";
import { CERTIFICATE_SITUATIONS, CERTIFICATE_SITUATION_LABELS, isCertificateSituation, type CertificateSituation } from "@/domain/certificates";
import { formatCurrency, formatDate, formatDateKey, formatDateTime, formatDocument } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { CertificateSaleDialog } from "@/components/portal-contador/certificates";

export const metadata: Metadata = { title: "Certificados" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const TONE: Record<CertificateSituation, "info" | "success" | "warning" | "danger" | "muted"> = {
  em_andamento: "info",
  valido: "success",
  a_vencer: "warning",
  vencido: "danger",
  cancelado: "muted",
};

/** O que importa ao contador em cada situação: a etapa da emissão, a validade ou o motivo de não ter seguido. */
function detail(r: PortalCertificateRow): string {
  if (r.situation === "em_andamento") {
    if (r.schedule) return `Validação ${r.schedule.modeLabel.toLowerCase()} em ${formatDateTime(r.schedule.at)}`;
    return `Pedido de ${formatDate(r.createdAt)}`;
  }
  if (r.situation === "cancelado") return "Pedido cancelado";
  const until = r.validUntil ? formatDateKey(r.validUntil) : "—";
  if (r.situation === "vencido") return `Venceu em ${until}`;
  if (r.situation === "a_vencer") return r.daysToEnd === 0 ? "Vence hoje" : `Vence em ${r.daysToEnd} ${r.daysToEnd === 1 ? "dia" : "dias"} · ${until}`;
  return `Válido até ${until}`;
}

/**
 * Certificados da carteira (seção 7.7; D1): os pedidos que o escritório vendeu e os dos clientes com a categoria
 * certificados. Os cartões filtram a lista pela URL (`?situacao=`). Vender e renovar: responsável e operador.
 */
export default async function PortalContadorCertificados({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.certificados");
  const sp = await searchParams;
  const raw = one(sp.situacao);
  const filter = isCertificateSituation(raw) ? raw : undefined;
  const scope = scopeOf(ctx);
  const canSell = canPortal(ctx, "contador.certificados.vender");
  const [{ rows, summary }, options] = await Promise.all([getOfficeCertificates(scope), canSell ? getCertificateSaleOptions(scope) : Promise.resolve(null)]);
  const visible = filter ? rows.filter((r) => r.situation === filter) : rows;
  // Renovar: certificado emitido de cliente que continua na carteira com a categoria Certificados.
  const saleClients = new Set(options?.clients.map((c) => c.id) ?? []);
  const renewable = (r: PortalCertificateRow) => (r.situation === "valido" || r.situation === "a_vencer" || r.situation === "vencido") && !r.renewedBy && saleClients.has(r.clientId);

  return (
    <PageContainer>
      <PageHeader
        title="Certificados"
        description="Certificados digitais da carteira: os pedidos que o escritório vendeu e os dos clientes que autorizaram a categoria Certificados. A Intercert cobra o cliente, agenda a validação e emite."
        actions={canSell && options ? <CertificateSaleDialog officeId={ctx.office.id} options={options} action={sellPortalCertificateAction} /> : null}
      />
      {canSell && options && options.products.length === 0 ? (
        <p className="mb-4 rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm text-muted">Nenhum certificado liberado para venda pelo portal no momento. Fale com a Intercert.</p>
      ) : null}
      {/* O número fica no pé do cartão, na mesma altura em toda a linha, mesmo quando um rótulo quebra em 2 linhas
          ("Vencem em 30 dias" no iPad deitado). */}
      <nav aria-label="Situação dos certificados" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Link href="/portal-contador/certificados" aria-current={!filter ? "page" : undefined} className={cn("flex flex-col justify-between gap-1 rounded-lg border px-3 py-2 text-sm", !filter ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover")}>
          <span className="text-muted">Todos</span>
          <span className="text-lg font-semibold tabular-nums text-foreground">{rows.length}</span>
        </Link>
        {CERTIFICATE_SITUATIONS.map((s) => (
          <Link
            key={s}
            href={`/portal-contador/certificados?situacao=${s}`}
            aria-current={filter === s ? "page" : undefined}
            className={cn("flex flex-col justify-between gap-1 rounded-lg border px-3 py-2 text-sm", filter === s ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover")}
          >
            <span className="text-muted">{s === "a_vencer" ? "Vencem em 30 dias" : CERTIFICATE_SITUATION_LABELS[s]}</span>
            <span className="text-lg font-semibold tabular-nums text-foreground">{summary[s]}</span>
          </Link>
        ))}
      </nav>
      {visible.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BadgeCheck />}
            title={rows.length === 0 ? "Nenhum certificado na carteira" : "Nenhum certificado nesta situação"}
            description={rows.length === 0 ? "Aparecem aqui os certificados que o escritório vender e os dos clientes da carteira que autorizaram a categoria Certificados." : "Escolha outra situação nos cartões acima."}
          />
        </Card>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          {visible.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                  <span className="truncate">{r.holderName}</span>
                  <Badge size="sm" variant={TONE[r.situation]}>
                    {r.statusLabel}
                  </Badge>
                  {r.renewal ? (
                    <Badge size="sm" variant="outline">
                      Renovação
                    </Badge>
                  ) : null}
                </p>
                <p className="text-xs text-muted">
                  {r.code} · {r.productName} ({r.mediaLabel}) · titular {formatDocument(r.holderDocument)}
                </p>
                <p className="text-xs text-muted">
                  Cliente {r.clientName}
                  {r.soldByOffice ? ` · vendido pelo escritório${r.soldBy ? ` (${r.soldBy})` : ""}${r.price !== undefined ? ` · ${formatCurrency(r.price)}${r.discountPct ? ` (desconto ${r.discountPct}%)` : ""}` : ""}` : " · vendido pela Intercert"}
                </p>
                <p className="text-xs text-muted">
                  {detail(r)}
                  {r.protocol ? ` · protocolo ${r.protocol}` : ""}
                  {r.renewedBy ? ` · renovação no pedido ${r.renewedBy}` : ""}
                </p>
              </div>
              {canSell && options && options.products.length > 0 && renewable(r) ? (
                <div className="shrink-0">
                  <CertificateSaleDialog
                    officeId={ctx.office.id}
                    options={options}
                    action={sellPortalCertificateAction}
                    renewal={{ id: r.id, clientId: r.clientId, clientName: r.clientName, productId: r.productId, productName: r.productName, holderName: r.holderName, holderDocument: r.holderDocument }}
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
