"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, CalendarClock, Plus, RefreshCw, XCircle } from "lucide-react";
import type { CertificateRow, CertificatesWorkspace } from "@/server/certificates/queries";
import { cancelCertificateOrderAction, emitCertificateAction, scheduleCertificateAction, sellCertificateAction } from "@/server/certificates/actions";
import { CERTIFICATE_ORDER_STATUS_LABELS, VALIDATION_MODE_LABELS, VALIDATION_MODES, certificatePrice, holderKind, holderMatches, validityEnd, type CertificateOrderStatus, type ValidationMode } from "@/domain/certificates";
import { SALE_PAYMENT_METHOD_LABELS } from "@/domain/sale-closing";
import { SALE_PAYMENT_METHODS, type SalePaymentMethod } from "@/domain/types";
import { dateKey, formatCurrency, formatDate, formatDateKey, formatDateTime, formatDocument } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { ClientCombobox } from "@/components/tasks/client-combobox";

const TONE: Record<CertificateOrderStatus, "warning" | "info" | "brand" | "success" | "muted"> = {
  aguardando_pagamento: "warning",
  pago: "info",
  agendado: "brand",
  emitido: "success",
  cancelado: "muted",
};

// Dia no fuso da operação (o mesmo do servidor): à noite, o dia em UTC já seria o seguinte.
const todayKey = () => dateKey(new Date());
const plusDays = (n: number) => dateKey(new Date(Date.now() + n * 86_400_000));
const onlyDigits = (v: string) => v.replace(/\D/g, "");
/** ISO (UTC) → valor do campo datetime-local, no horário de quem está agendando. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type Dialogs =
  | { kind: "vender"; renewal?: CertificateRow }
  | { kind: "agendar"; row: CertificateRow }
  | { kind: "emitir"; row: CertificateRow }
  | { kind: "cancelar"; row: CertificateRow }
  | null;

/** Operação › Certificados: a fila da certificação e a venda simples (seção 7.6). */
export function CertificatesView({ ws }: { ws: CertificatesWorkspace }) {
  const [dialog, setDialog] = React.useState<Dialogs>(null);
  const close = () => setDialog(null);
  return (
    <div className="flex flex-col gap-4">
      {ws.can.sell ? (
        <div className="flex justify-end">
          <Button onClick={() => setDialog({ kind: "vender" })} disabled={ws.products.length === 0}>
            <Plus /> Vender certificado
          </Button>
        </div>
      ) : null}
      {ws.can.sell && ws.products.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm text-muted">
          Nenhum certificado à venda: cadastre em Administração › Produtos um produto da categoria &ldquo;Certificado digital&rdquo; com o perfil (validade, mídia e titular) e o preço.
        </p>
      ) : null}
      {ws.rows.length === 0 ? (
        <Card>
          <EmptyState icon={<BadgeCheck />} title="Nenhum pedido nesta lista" description="Os pedidos aparecem aqui quando um certificado é vendido pelo Interos (e, em breve, pelo Portal do Contador)." />
        </Card>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          {ws.rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 p-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                  <span>{r.holderName}</span>
                  <Badge size="sm" variant={TONE[r.status]}>
                    {CERTIFICATE_ORDER_STATUS_LABELS[r.status]}
                  </Badge>
                  {r.channel === "portal" ? (
                    <Badge size="sm" variant="outline">
                      Portal do Contador
                    </Badge>
                  ) : null}
                </p>
                <p className="text-xs text-muted">
                  {r.code} · {r.productName} ({r.mediaLabel}) · {formatCurrency(r.price)}
                  {r.discountPct > 0 ? ` (desconto ${r.discountPct}%)` : ""}
                </p>
                <p className="text-xs text-muted">
                  Cliente {r.clientName} · titular {formatDocument(r.holderDocument)} · {r.holderEmail}
                  {r.holderPhone ? ` · ${r.holderPhone}` : ""}
                </p>
                <p className="text-xs text-muted">{statusLine(r)}</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                {(r.status === "pago" || r.status === "agendado") && ws.can.schedule ? (
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "agendar", row: r })}>
                    <CalendarClock /> {r.status === "agendado" ? "Reagendar" : "Agendar"}
                  </Button>
                ) : null}
                {(r.status === "pago" || r.status === "agendado") && ws.can.emit ? (
                  <Button size="sm" onClick={() => setDialog({ kind: "emitir", row: r })}>
                    <BadgeCheck /> Registrar emissão
                  </Button>
                ) : null}
                {r.status === "emitido" && ws.can.sell ? (
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "vender", renewal: r })}>
                    <RefreshCw /> Renovar
                  </Button>
                ) : null}
                {(r.status === "aguardando_pagamento" || r.status === "pago" || r.status === "agendado") && ws.can.cancel ? (
                  <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancelar", row: r })}>
                    <XCircle /> Cancelar
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={dialog !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent size={dialog?.kind === "vender" ? "lg" : "md"}>
          {dialog?.kind === "vender" ? <SellForm ws={ws} renewal={dialog.renewal} onClose={close} /> : null}
          {dialog?.kind === "agendar" ? <ScheduleForm row={dialog.row} onClose={close} /> : null}
          {dialog?.kind === "emitir" ? <EmitForm row={dialog.row} onClose={close} /> : null}
          {dialog?.kind === "cancelar" ? <CancelForm row={dialog.row} onClose={close} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function statusLine(r: CertificateRow): string {
  if (r.status === "emitido") return `Emitido em ${r.emittedAt ? formatDateKey(r.emittedAt) : "—"} · protocolo ${r.protocol ?? "—"} · válido até ${r.validUntil ? formatDateKey(r.validUntil) : "—"}`;
  if (r.status === "agendado" && r.schedule) return `Validação ${VALIDATION_MODE_LABELS[r.schedule.mode].toLowerCase()} em ${formatDateTime(r.schedule.at)}${r.schedule.notes ? ` · ${r.schedule.notes}` : ""}`;
  if (r.status === "pago") return "Pago: falta agendar a validação";
  if (r.status === "cancelado") return `Cancelado${r.cancelReason ? `: ${r.cancelReason}` : ""}`;
  const by = r.channel === "portal" ? ` pelo escritório ${r.officeName ?? "parceiro"}${r.soldByPartner ? ` (${r.soldByPartner})` : ""}` : r.sellerName ? ` por ${r.sellerName}` : "";
  return `Vendido em ${formatDate(r.createdAt)}${by} · aguardando o pagamento no Financeiro`;
}

function useSubmit(onDone: () => void) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>, success: string) => {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (!r.ok) return setError(r.error);
      toast.success(success);
      onDone();
      router.refresh();
    });
  };
  return { pending, error, run };
}

function SellForm({ ws, renewal, onClose }: { ws: CertificatesWorkspace; renewal?: CertificateRow; onClose: () => void }) {
  const { pending, error, run } = useSubmit(onClose);
  const [mode, setMode] = React.useState<"existente" | "novo">("existente");
  const [clientId, setClientId] = React.useState<string | undefined>(renewal?.clientId);
  const [newClient, setNewClient] = React.useState({ document: "", name: "", email: "", phone: "" });
  const [holder, setHolder] = React.useState({ document: renewal ? formatDocument(renewal.holderDocument) : "", name: renewal?.holderName ?? "", email: renewal?.holderEmail ?? "", phone: renewal?.holderPhone ?? "" });
  const [productId, setProductId] = React.useState(ws.products.find((p) => p.id === renewal?.productId)?.id ?? ws.products[0]?.id ?? "");
  const [discount, setDiscount] = React.useState("0");
  const [dueDate, setDueDate] = React.useState(plusDays(3));
  const [paymentMethod, setPaymentMethod] = React.useState<SalePaymentMethod>("boleto");
  const [accepted, setAccepted] = React.useState(false);
  const product = ws.products.find((p) => p.id === productId);
  const discountPct = Number(discount) || 0;
  const maxDiscount = product?.maxDiscountPct ?? 0;
  // O servidor recusa acima do máximo: avisa no campo e trava o botão antes de enviar.
  const discountInvalid = discountPct < 0 || discountPct > maxDiscount;
  const price = product ? certificatePrice(product.price, Math.min(Math.max(discountPct, 0), maxDiscount)) : 0;
  const holderOk = product ? holderMatches(product.holder, onlyDigits(holder.document)) : true;
  const fillHolderFromClient = () => {
    if (mode === "novo") return setHolder((h) => ({ ...h, document: newClient.document, name: newClient.name, email: newClient.email || h.email, phone: newClient.phone || h.phone }));
    const c = ws.clients.find((x) => x.id === clientId);
    if (c) setHolder((h) => ({ ...h, document: c.document ? formatDocument(c.document) : h.document, name: c.tradeName }));
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(
      () =>
        sellCertificateAction({
          clientId: mode === "existente" ? clientId : undefined,
          newClient: mode === "novo" ? newClient : undefined,
          holder,
          productId,
          discountPct,
          dueDate,
          paymentMethod,
          renewalOf: renewal?.id,
        }),
      renewal ? "Renovação registrada: cobrança gerada no Financeiro" : "Venda registrada: cobrança gerada no Financeiro",
    );
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>{renewal ? `Renovar ${renewal.productName}` : "Vender certificado"}</DialogTitle>
        <DialogDescription>Venda simples: sem contrato para assinar. O aceite do comprador fica registrado e a cobrança sai na hora; depois de paga, o pedido vai para a fila da certificação.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 sm:grid-cols-2">
        {!renewal ? (
          <FormField label="Cliente" htmlFor="ct-mode" className="sm:col-span-2">
            <Select id="ct-mode" value={mode} onChange={(e) => setMode(e.target.value as "existente" | "novo")}>
              <option value="existente">Cliente cadastrado</option>
              <option value="novo">Cliente novo (cadastrar na venda, sem duplicar pelo CPF/CNPJ)</option>
            </Select>
          </FormField>
        ) : null}
        {mode === "existente" ? (
          <FormField label="Cliente cadastrado" htmlFor="ct-client" required className="sm:col-span-2">
            <ClientCombobox id="ct-client" clients={ws.clients} value={clientId} onChange={setClientId} placeholder="Escolha o cliente" disabled={Boolean(renewal)} />
          </FormField>
        ) : (
          <>
            <FormField label="CPF ou CNPJ do cliente" htmlFor="ct-nc-doc" required>
              <Input id="ct-nc-doc" inputMode="numeric" value={newClient.document} onChange={(e) => setNewClient((c) => ({ ...c, document: e.target.value }))} />
            </FormField>
            <FormField label="Nome do cliente" htmlFor="ct-nc-name" required>
              <Input id="ct-nc-name" value={newClient.name} onChange={(e) => setNewClient((c) => ({ ...c, name: e.target.value }))} />
            </FormField>
            <FormField label="E-mail do cliente" htmlFor="ct-nc-email">
              <Input id="ct-nc-email" type="email" value={newClient.email} onChange={(e) => setNewClient((c) => ({ ...c, email: e.target.value }))} />
            </FormField>
            <FormField label="Telefone do cliente" htmlFor="ct-nc-phone">
              <Input id="ct-nc-phone" inputMode="tel" value={newClient.phone} onChange={(e) => setNewClient((c) => ({ ...c, phone: e.target.value }))} />
            </FormField>
          </>
        )}
        <FormField label="Certificado" htmlFor="ct-product" required className="sm:col-span-2" hint={product ? `${product.mediaLabel} · ${product.holderLabel} · validade ${product.validityMonths} meses · ${formatCurrency(product.price)}${product.maxDiscountPct > 0 ? ` · desconto até ${product.maxDiscountPct}%` : ""}` : undefined}>
          <Select
            id="ct-product"
            value={productId}
            onChange={(e) => {
              setProductId(e.target.value);
              setDiscount("0");
            }}
            options={ws.products.map((p) => ({ value: p.id, label: p.name }))}
          />
        </FormField>
        <div className="flex items-end justify-between gap-2 sm:col-span-2">
          <p className="text-sm font-medium text-foreground">Titular do certificado</p>
          {!renewal ? (
            <Button type="button" size="sm" variant="ghost" onClick={fillHolderFromClient}>
              Usar os dados do cliente
            </Button>
          ) : null}
        </div>
        <FormField label="CPF ou CNPJ do titular" htmlFor="ct-h-doc" required hint={!holderOk && holder.document ? (holderKind(holder.document) === "cpf" ? "Este certificado é e-CNPJ: informe um CNPJ" : "Este certificado é e-CPF: informe um CPF") : undefined}>
          <Input id="ct-h-doc" inputMode="numeric" value={holder.document} onChange={(e) => setHolder((h) => ({ ...h, document: e.target.value }))} disabled={Boolean(renewal)} />
        </FormField>
        <FormField label="Nome do titular" htmlFor="ct-h-name" required>
          <Input id="ct-h-name" value={holder.name} onChange={(e) => setHolder((h) => ({ ...h, name: e.target.value }))} />
        </FormField>
        <FormField label="E-mail do titular" htmlFor="ct-h-email" required hint="A certificadora manda as instruções para este e-mail">
          <Input id="ct-h-email" type="email" value={holder.email} onChange={(e) => setHolder((h) => ({ ...h, email: e.target.value }))} />
        </FormField>
        <FormField label="Telefone do titular" htmlFor="ct-h-phone">
          <Input id="ct-h-phone" inputMode="tel" value={holder.phone} onChange={(e) => setHolder((h) => ({ ...h, phone: e.target.value }))} />
        </FormField>
        <FormField label="Desconto (%)" htmlFor="ct-discount" error={product && discountInvalid ? `Desconto entre 0% e ${maxDiscount}% neste certificado` : undefined} hint={product && !discountInvalid ? `Máximo ${maxDiscount}% · valor final ${formatCurrency(price)}` : undefined}>
          <Input id="ct-discount" type="number" inputMode="decimal" min={0} max={maxDiscount} step="0.5" value={discount} onChange={(e) => setDiscount(e.target.value)} disabled={!product || maxDiscount === 0} />
        </FormField>
        <FormField label="Vencimento da cobrança" htmlFor="ct-due" required>
          <Input id="ct-due" type="date" min={todayKey()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
        <FormField label="Forma de pagamento" htmlFor="ct-pay" required>
          <Select id="ct-pay" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as SalePaymentMethod)} options={SALE_PAYMENT_METHODS.map((m) => ({ value: m, label: SALE_PAYMENT_METHOD_LABELS[m] }))} />
        </FormField>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="mt-1" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          <span>O comprador aceitou os termos da Intercert para a compra deste certificado (fica registrado com a data e quem vendeu).</span>
        </label>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending} disabled={!accepted || !product || !holderOk || discountInvalid}>
          Registrar venda · {formatCurrency(price)}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ScheduleForm({ row, onClose }: { row: CertificateRow; onClose: () => void }) {
  const { pending, error, run } = useSubmit(onClose);
  const [at, setAt] = React.useState(row.schedule?.at ? toLocalInput(row.schedule.at) : "");
  const [mode, setMode] = React.useState<ValidationMode>(row.schedule?.mode ?? "videoconferencia");
  const [notes, setNotes] = React.useState(row.schedule?.notes ?? "");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => scheduleCertificateAction({ orderId: row.id, at: new Date(at).toISOString(), mode, notes: notes || undefined }), "Validação agendada");
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Agendar a validação</DialogTitle>
        <DialogDescription>
          {row.code} · {row.productName} · titular {row.holderName}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4">
        <FormField label="Data e hora" htmlFor="sc-at" required>
          <Input id="sc-at" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required />
        </FormField>
        <FormField label="Modalidade" htmlFor="sc-mode" required>
          <Select id="sc-mode" value={mode} onChange={(e) => setMode(e.target.value as ValidationMode)} options={VALIDATION_MODES.map((m) => ({ value: m, label: VALIDATION_MODE_LABELS[m] }))} />
        </FormField>
        <FormField label="Observação" htmlFor="sc-notes">
          <Textarea id="sc-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: link da videochamada, endereço do posto" />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Voltar
        </Button>
        <Button type="submit" loading={pending} disabled={!at}>
          Agendar
        </Button>
      </DialogFooter>
    </form>
  );
}

function EmitForm({ row, onClose }: { row: CertificateRow; onClose: () => void }) {
  const { pending, error, run } = useSubmit(onClose);
  const [protocol, setProtocol] = React.useState("");
  const [emittedAt, setEmittedAt] = React.useState(todayKey());
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => emitCertificateAction({ orderId: row.id, protocol, emittedAt }), "Emissão registrada");
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Registrar a emissão</DialogTitle>
        <DialogDescription>
          {row.code} · {row.productName} · titular {row.holderName}. A chave privada não passa pelo Interos: o titular baixa o certificado no sistema da certificadora.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4">
        <FormField label="Protocolo da certificadora" htmlFor="em-protocol" required>
          <Input id="em-protocol" value={protocol} onChange={(e) => setProtocol(e.target.value)} required />
        </FormField>
        <FormField label="Data da emissão" htmlFor="em-date" required hint={/^\d{4}-\d{2}-\d{2}$/.test(emittedAt) ? `Válido até ${formatDateKey(validityEnd(emittedAt, row.validityMonths))} (${row.validityMonths} meses)` : undefined}>
          <Input id="em-date" type="date" max={todayKey()} value={emittedAt} onChange={(e) => setEmittedAt(e.target.value)} required />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Voltar
        </Button>
        <Button type="submit" loading={pending} disabled={protocol.trim().length < 3}>
          Registrar emissão
        </Button>
      </DialogFooter>
    </form>
  );
}

function CancelForm({ row, onClose }: { row: CertificateRow; onClose: () => void }) {
  const { pending, error, run } = useSubmit(onClose);
  const [reason, setReason] = React.useState("");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => cancelCertificateOrderAction({ orderId: row.id, reason }), "Pedido cancelado");
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Cancelar o pedido {row.code}?</DialogTitle>
        <DialogDescription>A cobrança em aberto é cancelada junto. Cobrança já paga: estorne o pagamento no Financeiro antes.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4">
        <FormField label="Motivo" htmlFor="cc-reason" required>
          <Textarea id="cc-reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Voltar
        </Button>
        <Button type="submit" variant="destructive" loading={pending} disabled={reason.trim().length < 5}>
          Cancelar pedido
        </Button>
      </DialogFooter>
    </form>
  );
}
