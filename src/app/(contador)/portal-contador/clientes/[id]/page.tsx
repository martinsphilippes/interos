import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { getPortfolioClient } from "@/server/accountant-portal/portfolio";
import { requestClientCorrectionAction } from "@/server/accountant-portal/request-actions";
import { scopeOf } from "@/server/accountant-portal/scope";
import { PARTNER_LINK_CATEGORY_LABELS, isPartnerLinkCategory } from "@/domain/partners/types";
import { formatDate, formatDocument, formatPhone } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CorrectionDialog } from "@/components/portal-contador/client-requests";

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Dados cadastrais em pares rótulo/valor. No celular o rótulo fica acima do valor: com o rótulo ao lado, o valor
 * ficava com ~160px e o e-mail quebrava no meio. A partir de 640px, rótulo à esquerda (como o DataList).
 */
function CadastroList({ items }: { items: { label: string; value?: React.ReactNode }[] }) {
  return (
    <dl className="flex flex-col divide-y divide-border/70">
      {items.map((item) => (
        <div key={item.label} className="grid gap-0.5 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-center sm:gap-3">
          <dt className="text-sm text-muted">{item.label}</dt>
          <dd className="min-w-0 break-words text-sm text-foreground">{item.value === undefined || item.value === "" ? <span className="text-muted-light">—</span> : item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const ctx = await requirePortalScreen("contador.clientes");
  const { id } = await params;
  const client = await getPortfolioClient(scopeOf(ctx), id);
  return { title: client ? client.tradeName : "Cliente não encontrado" };
}

/** Ficha do cliente da carteira: as autorizações e, só com a categoria cadastro, os dados cadastrais. */
export default async function PortalContadorCliente({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.clientes");
  const { id } = await params;
  const client = await getPortfolioClient(scopeOf(ctx), id);
  // Vínculo inativo, de outro escritório ou inexistente: "não encontrado" (nunca revela que existe).
  if (!client) notFound();
  const sp = await searchParams;
  const back = new URLSearchParams();
  const q = one(sp.q);
  const categoria = one(sp.categoria);
  if (q) back.set("q", q.slice(0, 100));
  if (isPartnerLinkCategory(categoria)) back.set("categoria", categoria);
  const reg = client.registration;
  const address = reg?.address;
  const addressText = address ? [address.street && `${address.street}${address.number ? `, ${address.number}` : ""}`, address.complement, address.district, address.city && `${address.city}${address.state ? `/${address.state}` : ""}`, address.zip && `CEP ${address.zip}`].filter(Boolean).join(" · ") : "";

  return (
    <PageContainer size="narrow">
      <div className="mb-3">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/portal-contador/clientes${back.size ? `?${back.toString()}` : ""}`}>
            <ArrowLeft /> Carteira
          </Link>
        </Button>
      </div>
      <PageHeader
        title={client.tradeName}
        description={client.document ? formatDocument(client.document) : "Sem documento cadastrado"}
        actions={
          reg && canPortal(ctx, "contador.clientes.pedir-correcao") ? (
            <CorrectionDialog
              officeId={ctx.office.id}
              clientId={client.id}
              action={requestClientCorrectionAction}
              initial={{ tradeName: client.tradeName, legalName: reg.legalName, phone: reg.phone, whatsapp: reg.whatsapp, email: reg.email, website: reg.website, address: reg.address }}
            />
          ) : null
        }
      />
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>O que o escritório pode ver</CardTitle>
            <CardDescription>Na carteira desde {formatDate(client.since)}. Cada categoria foi autorizada pelo cliente.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y divide-border">
              {client.grants.map((g) => (
                <li key={g.category} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Badge variant="outline">{PARTNER_LINK_CATEGORY_LABELS[g.category]}</Badge>
                  <span className="text-xs text-muted">
                    Autorizado por {g.authorizedBy} em {formatDate(g.authorizedAt)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        {reg ? (
          <Card>
            <CardHeader>
              <CardTitle>Cadastro</CardTitle>
            </CardHeader>
            <CardContent>
              <CadastroList
                items={[
                  { label: "Razão social", value: reg.legalName },
                  { label: "Endereço", value: addressText },
                  { label: "Telefone", value: reg.phone ? <span className="whitespace-nowrap">{formatPhone(reg.phone)}</span> : undefined },
                  { label: "WhatsApp", value: reg.whatsapp ? <span className="whitespace-nowrap">{formatPhone(reg.whatsapp)}</span> : undefined },
                  { label: "E-mail", value: reg.email ? <span className="[overflow-wrap:anywhere]">{reg.email}</span> : undefined },
                  { label: "Site", value: reg.website ? <span className="[overflow-wrap:anywhere]">{reg.website}</span> : undefined },
                  {
                    label: "Contato principal",
                    value: reg.primaryContact
                      ? [reg.primaryContact.name, reg.primaryContact.role, reg.primaryContact.email, reg.primaryContact.phone ? formatPhone(reg.primaryContact.phone) : undefined].filter(Boolean).join(" · ")
                      : undefined,
                  },
                ]}
              />
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="flex items-start gap-3 text-sm text-muted">
              <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
              O cliente não autorizou a categoria Cadastro para o seu escritório: os dados cadastrais não aparecem aqui.
            </CardContent>
          </Card>
        )}
      </div>
    </PageContainer>
  );
}
