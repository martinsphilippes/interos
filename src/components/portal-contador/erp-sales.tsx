"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ShoppingCart } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import type { ErpSaleOptions } from "@/server/accountant-portal/sales";
import { formatCurrency, formatDocument } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { maskDocument } from "./certificates";

type Action = (input: Record<string, unknown>) => Promise<ActionResult<{ number: string }>>;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const net = (value: number, pct: number) => round2(value * (1 - pct / 100));
const TERMS = [12, 24, 36] as const;

/**
 * Vender pacote do ERP pelo portal (seção 7.9): cliente da carteira ou novo, pacote liberado pela Intercert, desconto até
 * o máximo do pacote, quem assina pelo cliente e as condições. O contrato vai para a assinatura do cliente pela Intercert.
 */
export function ErpSaleDialog({ officeId, options, action }: { officeId: string; options: ErpSaleOptions; action: Action }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={options.packages.length === 0}>
        <ShoppingCart /> Vender sistema
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <SaleForm officeId={officeId} options={options} action={action} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function SaleForm({ officeId, options, action, onClose }: { officeId: string; options: ErpSaleOptions; action: Action; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<"carteira" | "novo">(options.clients.length > 0 ? "carteira" : "novo");
  const [clientId, setClientId] = React.useState(options.clients[0]?.id ?? "");
  const [newClient, setNewClient] = React.useState({ document: "", name: "", email: "", phone: "" });
  const [packageId, setPackageId] = React.useState(options.packages[0]?.id ?? "");
  const [discount, setDiscount] = React.useState("0");
  const [signer, setSigner] = React.useState({ name: "", email: "" });
  const [billingDay, setBillingDay] = React.useState("10");
  const [termMonths, setTermMonths] = React.useState("12");
  const [paymentMethod, setPaymentMethod] = React.useState<"boleto" | "pix">("boleto");
  const [notes, setNotes] = React.useState("");

  const pkg = options.packages.find((p) => p.id === packageId);
  const maxDiscount = pkg?.maxDiscountPct ?? 0;
  const discountPct = Number(discount.replace(",", ".")) || 0;
  const discountInvalid = discountPct < 0 || discountPct > maxDiscount;
  const applied = Math.min(Math.max(discountPct, 0), maxDiscount);
  const monthly = pkg ? net(pkg.monthly, applied) : 0;
  const setup = pkg ? net(pkg.setup, applied) : 0;
  const clientOk = mode === "carteira" ? Boolean(clientId) : newClient.document.replace(/\D/g, "").length >= 11 && newClient.name.trim().length >= 2;
  const signerOk = signer.name.trim().length >= 2 && /.+@.+\..+/.test(signer.email.trim());

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await action({
        officeId,
        clientId: mode === "carteira" ? clientId : undefined,
        newClient: mode === "novo" ? newClient : undefined,
        packageId,
        discountPct,
        signer,
        billingDay: Number(billingDay),
        termMonths: Number(termMonths),
        paymentMethod,
        notes: notes.trim() || undefined,
      });
      if (!result.ok) return setError(result.error);
      toast.success(`Venda registrada: contrato ${result.data.number} vai para a assinatura do cliente`);
      onClose();
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Vender sistema</DialogTitle>
        <DialogDescription>O contrato sai com o preço da tabela da Intercert (e o seu desconto) e vai para a assinatura do cliente. Depois do pagamento, a Intercert libera a implantação. A comissão do escritório aparece em Minhas comissões.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 sm:grid-cols-2">
        <FormField label="Cliente" htmlFor="ps-mode" className="sm:col-span-2" hint={mode === "novo" ? "Quem ainda não é cliente da Intercert entra na sua carteira com a venda." : undefined}>
          <Select id="ps-mode" value={mode} onChange={(e) => setMode(e.target.value as "carteira" | "novo")}>
            <option value="carteira" disabled={options.clients.length === 0}>
              Cliente da carteira
            </option>
            <option value="novo">Cliente novo</option>
          </Select>
        </FormField>
        {mode === "carteira" ? (
          <FormField label="Cliente da carteira" htmlFor="ps-client" required className="sm:col-span-2">
            <Select id="ps-client" value={clientId} onChange={(e) => setClientId(e.target.value)} options={options.clients.map((c) => ({ value: c.id, label: c.document ? `${c.name} · ${formatDocument(c.document)}` : c.name }))} />
          </FormField>
        ) : (
          <>
            <FormField label="CPF ou CNPJ do cliente" htmlFor="ps-nc-doc" required>
              <Input id="ps-nc-doc" inputMode="numeric" value={newClient.document} onChange={(e) => setNewClient((c) => ({ ...c, document: maskDocument(e.target.value) }))} />
            </FormField>
            <FormField label="Nome do cliente" htmlFor="ps-nc-name" required>
              <Input id="ps-nc-name" value={newClient.name} onChange={(e) => setNewClient((c) => ({ ...c, name: e.target.value }))} />
            </FormField>
            <FormField label="E-mail do cliente" htmlFor="ps-nc-email">
              <Input id="ps-nc-email" type="email" value={newClient.email} onChange={(e) => setNewClient((c) => ({ ...c, email: e.target.value }))} />
            </FormField>
            <FormField label="Telefone do cliente" htmlFor="ps-nc-phone">
              <Input id="ps-nc-phone" inputMode="tel" value={newClient.phone} onChange={(e) => setNewClient((c) => ({ ...c, phone: e.target.value }))} />
            </FormField>
          </>
        )}
        <FormField label="Pacote" htmlFor="ps-package" required className="sm:col-span-2" hint={pkg ? `${pkg.segmentLabel} · ${formatCurrency(pkg.monthly)}/mês${pkg.setup > 0 ? ` · implantação ${formatCurrency(pkg.setup)}` : ""}${maxDiscount > 0 ? ` · desconto até ${String(maxDiscount).replace(".", ",")}%` : ""}` : undefined}>
          <Select
            id="ps-package"
            value={packageId}
            onChange={(e) => {
              setPackageId(e.target.value);
              setDiscount("0");
            }}
            options={options.packages.map((p) => ({ value: p.id, label: p.name }))}
          />
        </FormField>
        {pkg && pkg.modules.length > 0 ? (
          <div className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-xs text-muted sm:col-span-2">
            <p className="mb-1 font-medium text-foreground">Módulos do pacote</p>
            <p>{pkg.modules.join(" · ")}</p>
          </div>
        ) : null}
        <FormField label="Desconto (%)" htmlFor="ps-discount" error={pkg && discountInvalid ? `Desconto entre 0% e ${String(maxDiscount).replace(".", ",")}% neste pacote` : undefined} hint={pkg && !discountInvalid ? `Máximo ${String(maxDiscount).replace(".", ",")}%` : undefined}>
          <Input id="ps-discount" type="number" inputMode="decimal" min={0} max={maxDiscount} step="0.5" value={discount} onChange={(e) => setDiscount(e.target.value)} disabled={!pkg || maxDiscount === 0} />
        </FormField>
        <div className="flex flex-col justify-end rounded-lg border border-border px-3 py-2 text-sm">
          <span className="text-muted">Valor do contrato</span>
          <span className="font-semibold tabular-nums text-foreground">
            {formatCurrency(monthly)}/mês{setup > 0 ? ` · implantação ${formatCurrency(setup)}` : ""}
          </span>
        </div>
        <p className="text-sm font-medium text-foreground sm:col-span-2">Quem assina pelo cliente</p>
        <FormField label="Nome" htmlFor="ps-signer-name" required>
          <Input id="ps-signer-name" value={signer.name} onChange={(e) => setSigner((s) => ({ ...s, name: e.target.value }))} />
        </FormField>
        <FormField label="E-mail" htmlFor="ps-signer-email" required hint="O contrato para assinar chega neste e-mail.">
          <Input id="ps-signer-email" type="email" value={signer.email} onChange={(e) => setSigner((s) => ({ ...s, email: e.target.value }))} />
        </FormField>
        <FormField label="Dia de vencimento" htmlFor="ps-day" required>
          <Select id="ps-day" value={billingDay} onChange={(e) => setBillingDay(e.target.value)} options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: `Dia ${i + 1}` }))} />
        </FormField>
        <FormField label="Prazo do contrato" htmlFor="ps-term" required>
          <Select id="ps-term" value={termMonths} onChange={(e) => setTermMonths(e.target.value)} options={TERMS.map((t) => ({ value: String(t), label: `${t} meses` }))} />
        </FormField>
        <FormField label="Forma de pagamento" htmlFor="ps-pay" required>
          <Select id="ps-pay" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as "boleto" | "pix")} options={[{ value: "boleto", label: "Boleto" }, { value: "pix", label: "PIX" }]} />
        </FormField>
        <FormField label="Observação para a Intercert" htmlFor="ps-notes" className="sm:col-span-2">
          <Textarea id="ps-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} rows={2} placeholder="Ex.: o cliente quer começar a implantação em janeiro" />
        </FormField>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={!pkg || !clientOk || !signerOk || discountInvalid}>
          Registrar venda · {formatCurrency(monthly)}/mês
        </Button>
      </DialogFooter>
    </form>
  );
}
