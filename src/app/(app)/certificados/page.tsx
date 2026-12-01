import type { Metadata } from "next";
import Link from "next/link";
import { requireScreen } from "@/server/auth/session";
import { CERTIFICATE_VIEWS, getCertificatesWorkspace, type CertificateView } from "@/server/certificates/queries";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { CertificatesView } from "@/components/certificates/certificates-view";

export const metadata: Metadata = { title: "Certificados" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const VIEW_LABELS: Record<CertificateView, string> = {
  fila: "Em andamento",
  aguardando_pagamento: "Aguardando pagamento",
  pago: "A agendar",
  agendado: "Agendados",
  emitido: "Emitidos",
  a_vencer: "Vencem em 30 dias",
  cancelado: "Cancelados",
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Operação › Certificados (docs/portal-contador/03-especificacao.md, seção 7.6; D1): venda simples de certificado
 * digital e a fila da certificação. Visão na URL (`?ver=`); cada botão pela sua chave (as actions revalidam).
 */
export default async function CertificatesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("operacao.certificados");
  const sp = await searchParams;
  const raw = one(sp.ver);
  const view: CertificateView = (CERTIFICATE_VIEWS as readonly string[]).includes(raw ?? "") ? (raw as CertificateView) : "fila";
  const ws = await getCertificatesWorkspace(user, view);
  return (
    <PageContainer>
      <PageHeader title="Certificados" description="Venda de certificado digital (sem contrato para assinar: aceite na compra e cobrança na hora) e a fila da certificação: pagamento, validação, emissão e validade." />
      <nav aria-label="Situação dos pedidos" className="mb-4 flex flex-wrap gap-2">
        {CERTIFICATE_VIEWS.map((v) => (
          <Link
            key={v}
            href={v === "fila" ? "/certificados" : `/certificados?ver=${v}`}
            aria-current={view === v ? "page" : undefined}
            className={cn("inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm", view === v ? "border-brand bg-brand-soft text-foreground" : "border-border text-muted hover:bg-surface-hover")}
          >
            {VIEW_LABELS[v]}
            <span className="tabular-nums text-xs">{ws.counts[v]}</span>
          </Link>
        ))}
      </nav>
      <CertificatesView ws={ws} />
    </PageContainer>
  );
}
