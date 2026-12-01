"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { PORTAL_SALE_PAYMENT_METHODS, certificatePrice, holderKind, holderMatches } from "@/domain/certificates";
import type { CertificateSaleOptions, PortalCertificateRow } from "@/server/accountant-portal/certificates";
import { dateKey, formatCurrency, formatDocument } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";

type Action = (input: Record<string, unknown>) => Promise<ActionResult<{ code: string }>>;

const PAYMENT_LABELS: Record<(typeof PORTAL_SALE_PAYMENT_METHODS)[number], string> = { boleto: "Boleto", pix: "PIX" };
const onlyDigits = (v: string) => v.replace(/\D/g, "");
// Dia no fuso da operação (o mesmo do servidor).
const plusDays = (n: number) => dateKey(new Date(Date.now() + n * 86_400_000));

/** Máscara de CPF ou CNPJ enquanto digita (o servidor confere os dígitos verificadores). */
export function maskDocument(value: string): string {
  const d = onlyDigits(value).slice(0, 14);
  if (d.length <= 11) {
    return d
      .replace(/^(\d{3})(\d)/, "$1.$2")
      .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
      .replace(/\.(\d{3})(\d)/, ".$1-$2");
  }
  return d
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

/** Renovação a partir de um certificado da lista: cliente, titular e certificado já preenchidos. */
export type RenewalSource = Pick<PortalCertificateRow, "id" | "clientId" | "clientName" | "productId" | "productName" | "holderName" | "holderDocument">;

/**
 * Vender certificado pelo portal (seção 7.7): cliente da carteira (com a categoria certificados) ou cliente novo, titular,
 * certificado liberado para o portal, desconto até o máximo do produto, vencimento e forma de pagamento, e a declaração
 * do aceite do cliente. A cobrança sai pela Intercert.
 */
export function CertificateSaleDialog({ officeId, options, action, renewal }: { officeId: string; options: CertificateSaleOptions; action: Action; renewal?: RenewalSource }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      {renewal ? (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)} aria-label={`Renovar o certificado de ${renewal.holderName}`}>
          <RefreshCw /> Renovar
        </Button>
      ) : (
        <Button onClick={() => setOpen(true)} disabled={options.products.length === 0}>
          <Plus /> Vender certificado
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <SaleForm officeId={officeId} options={options} action={action} renewal={renewal} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function SaleForm({ officeId, options, action, renewal, onClose }: { officeId: string; options: CertificateSaleOptions; action: Action; renewal?: RenewalSource; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<"carteira" | "novo">(renewal || options.clients.length > 0 ? "carteira" : "novo");
  const [clientId, setClientId] = React.useState(renewal?.clientId ?? options.clients[0]?.id ?? "");
  const [newClient, setNewClient] = React.useState({ document: "", name: "", email: "", phone: "" });
  const [holder, setHolder] = React.useState({ document: renewal ? formatDocument(renewal.holderDocument) : "", name: renewal?.holderName ?? "", email: "", phone: "" });
  const [productId, setProductId] = React.useState(options.products.find((p) => p.id === renewal?.productId)?.id ?? options.products[0]?.id ?? "");
  const [discount, setDiscount] = React.useState("0");
  const [dueDate, setDueDate] = React.useState(plusDays(3));
  const [paymentMethod, setPaymentMethod] = React.useState<(typeof PORTAL_SALE_PAYMENT_METHODS)[number]>("boleto");
  const [accepted, setAccepted] = React.useState(false);

  const product = options.products.find((p) => p.id === productId);
  const maxDiscount = product?.maxDiscountPct ?? 0;
  const discountPct = Number(discount) || 0;
  const discountInvalid = discountPct < 0 || discountPct > maxDiscount;
  const price = product ? certificatePrice(product.price, Math.min(Math.max(discountPct, 0), maxDiscount)) : 0;
  const holderDigits = onlyDigits(holder.document);
  const holderOk = !product || holderDigits.length === 0 || holderMatches(product.holder, holderDigits);
  const clientChosen = mode === "carteira" ? Boolean(clientId) : onlyDigits(newClient.document).length >= 11 && newClient.name.trim().length >= 2;

  const fillHolderFromClient = () => {
    if (mode === "novo") return setHolder((h) => ({ ...h, document: newClient.document, name: newClient.name, email: newClient.email || h.email, phone: newClient.phone || h.phone }));
    const c = options.clients.find((x) => x.id === clientId);
    if (c) setHolder((h) => ({ ...h, document: c.document ? formatDocument(c.document) : h.document, name: c.name }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await action({
        officeId,
        clientId: mode === "carteira" ? clientId : undefined,
        newClient: mode === "novo" ? newClient : undefined,
        holder,
        productId,
        discountPct,
        dueDate,
        paymentMethod,
        accepted,
        renewalOf: renewal?.id,
      });
      if (!result.ok) return setError(result.error);
      toast.success(`Pedido ${result.data.code} registrado: a Intercert envia a cobrança ao cliente`);
      onClose();
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>{renewal ? `Renovar ${renewal.productName}` : "Vender certificado"}</DialogTitle>
        <DialogDescription>Sem contrato para assinar: o aceite do cliente fica registrado com o seu nome. A Intercert envia a cobrança ao cliente e, depois do pagamento, agenda a validação.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 sm:grid-cols-2">
        {renewal ? (
          <p className="text-sm text-muted sm:col-span-2">
            Cliente <span className="font-medium text-foreground">{renewal.clientName}</span>
          </p>
        ) : (
          <FormField label="Cliente" htmlFor="pc-mode" className="sm:col-span-2" hint={mode === "novo" ? "Quem ainda não é cliente da Intercert entra na sua carteira com a venda." : undefined}>
            <Select id="pc-mode" value={mode} onChange={(e) => setMode(e.target.value as "carteira" | "novo")}>
              <option value="carteira" disabled={options.clients.length === 0}>
                Cliente da carteira (categoria Certificados)
              </option>
              <option value="novo">Cliente novo</option>
            </Select>
          </FormField>
        )}
        {renewal ? null : mode === "carteira" ? (
          <FormField label="Cliente da carteira" htmlFor="pc-client" required className="sm:col-span-2">
            <Select id="pc-client" value={clientId} onChange={(e) => setClientId(e.target.value)} options={options.clients.map((c) => ({ value: c.id, label: c.document ? `${c.name} · ${formatDocument(c.document)}` : c.name }))} />
          </FormField>
        ) : (
          <>
            <FormField label="CPF ou CNPJ do cliente" htmlFor="pc-nc-doc" required>
              <Input id="pc-nc-doc" inputMode="numeric" value={newClient.document} onChange={(e) => setNewClient((c) => ({ ...c, document: maskDocument(e.target.value) }))} />
            </FormField>
            <FormField label="Nome do cliente" htmlFor="pc-nc-name" required>
              <Input id="pc-nc-name" value={newClient.name} onChange={(e) => setNewClient((c) => ({ ...c, name: e.target.value }))} />
            </FormField>
            <FormField label="E-mail do cliente" htmlFor="pc-nc-email">
              <Input id="pc-nc-email" type="email" value={newClient.email} onChange={(e) => setNewClient((c) => ({ ...c, email: e.target.value }))} />
            </FormField>
            <FormField label="Telefone do cliente" htmlFor="pc-nc-phone">
              <Input id="pc-nc-phone" inputMode="tel" value={newClient.phone} onChange={(e) => setNewClient((c) => ({ ...c, phone: e.target.value }))} />
            </FormField>
          </>
        )}
        <FormField
          label="Certificado"
          htmlFor="pc-product"
          required
          className="sm:col-span-2"
          hint={product ? `${product.mediaLabel} · ${product.holderLabel} · validade ${product.validityMonths} meses · ${formatCurrency(product.price)}${maxDiscount > 0 ? ` · desconto até ${maxDiscount}%` : ""}` : undefined}
        >
          <Select
            id="pc-product"
            value={productId}
            onChange={(e) => {
              setProductId(e.target.value);
              setDiscount("0");
            }}
            options={options.products.map((p) => ({ value: p.id, label: p.name }))}
          />
        </FormField>
        <div className="flex items-end justify-between gap-2 sm:col-span-2">
          <p className="text-sm font-medium text-foreground">Titular do certificado</p>
          {renewal ? null : (
            <Button type="button" size="sm" variant="ghost" onClick={fillHolderFromClient}>
              Usar os dados do cliente
            </Button>
          )}
        </div>
        <FormField
          label="CPF ou CNPJ do titular"
          htmlFor="pc-h-doc"
          required
          error={!holderOk ? (holderKind(holderDigits) === "cpf" ? "Este certificado é e-CNPJ: informe um CNPJ" : "Este certificado é e-CPF: informe um CPF") : undefined}
        >
          <Input id="pc-h-doc" inputMode="numeric" value={holder.document} onChange={(e) => setHolder((h) => ({ ...h, document: maskDocument(e.target.value) }))} disabled={Boolean(renewal)} />
        </FormField>
        <FormField label="Nome do titular" htmlFor="pc-h-name" required>
          <Input id="pc-h-name" value={holder.name} onChange={(e) => setHolder((h) => ({ ...h, name: e.target.value }))} />
        </FormField>
        <FormField label="E-mail do titular" htmlFor="pc-h-email" required hint="A certificadora manda as instruções para este e-mail">
          <Input id="pc-h-email" type="email" value={holder.email} onChange={(e) => setHolder((h) => ({ ...h, email: e.target.value }))} />
        </FormField>
        <FormField label="Telefone do titular" htmlFor="pc-h-phone">
          <Input id="pc-h-phone" inputMode="tel" value={holder.phone} onChange={(e) => setHolder((h) => ({ ...h, phone: e.target.value }))} />
        </FormField>
        <FormField
          label="Desconto (%)"
          htmlFor="pc-discount"
          error={product && discountInvalid ? `Desconto entre 0% e ${maxDiscount}% neste certificado` : undefined}
          hint={product && !discountInvalid ? `Máximo ${maxDiscount}% · valor final ${formatCurrency(price)}` : undefined}
        >
          <Input id="pc-discount" type="number" inputMode="decimal" min={0} max={maxDiscount} step="0.5" value={discount} onChange={(e) => setDiscount(e.target.value)} disabled={!product || maxDiscount === 0} />
        </FormField>
        <FormField label="Vencimento da cobrança" htmlFor="pc-due" required>
          <Input id="pc-due" type="date" min={plusDays(0)} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
        <FormField label="Forma de pagamento" htmlFor="pc-pay" required>
          <Select id="pc-pay" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as (typeof PORTAL_SALE_PAYMENT_METHODS)[number])} options={PORTAL_SALE_PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_LABELS[m] }))} />
        </FormField>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="mt-1" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          <span>O cliente aceitou os termos da Intercert para a compra deste certificado (o aceite fica registrado com o seu nome e a data).</span>
        </label>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={!accepted || !product || !holderOk || holderDigits.length < 11 || discountInvalid || (!renewal && !clientChosen)}>
          Registrar venda · {formatCurrency(price)}
        </Button>
      </DialogFooter>
    </form>
  );
}
