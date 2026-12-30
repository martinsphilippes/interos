"use client";

import * as React from "react";
import { Ban, CalendarClock, CircleDollarSign, FileDown, FileText, FileWarning, FileX, Landmark, Link2, Mail, MessageCircle, MoreHorizontal, Phone, Receipt, RotateCcw, SearchCheck, Send, Undo2 } from "lucide-react";
import type { Billing } from "@/domain/types";
import { BANK_EMISSION_LABELS, bankEmissionState, writtenOffBoleto, type BankEmissionState } from "@/domain/billing-emission";
import { hasPrintableBoleto } from "@/domain/boleto-print";
import { templateUsesBoletoLink, templateUsesPortalLink } from "@/domain/portal";
import { cancelBillingAction, checkBankPaymentAction, getBillingContactAction, registerBillingCallAction, registerBoletoAction, registerPaymentAction, reversePaymentAction, sendBillingMessageAction } from "@/server/finance/actions";
import type { BillingChannelResult, BillingContactInfo } from "@/server/finance/service";
import { BOLETO_FILTER_LABELS, boletoState, PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type BoletoFilter } from "@/server/finance/schemas";
import { dateKey, formatCurrency, formatDate, formatDateKey, formatPhone } from "@/lib/format";
import { BILLING_TYPE_LABELS } from "@/components/clients/labels";
import { mailtoHref } from "@/components/clients/contact-links";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { WhatsappStopNote } from "@/components/conversations/whatsapp-stop-note";
import { whatsappWithText } from "./contract-links";
import { useFinanceAction } from "./use-finance-action";
import { useFinanceAccess } from "./finance-access";
import { standaloneLabel } from "@/domain/standalone-billing";
import { money, RESTRICTED_CODE } from "./values";
import { BankEmissionDialog, type BankEmissionMode } from "./bank-emission-dialog";

/** Campos da emissão no banco (2b-2c) e do boleto baixado pelo banco (2b-2d-3) que o badge e o menu usam. */
type EmissionFields = "emissionClaimedAt" | "emissionError" | "emissionErrorAt" | "emissionUncertain" | "emissionUncertainAt" | "emissionProblems" | "emissionWarnings" | "writtenOffBoletos";

export type BillingLite = Pick<Billing, "id" | "type" | "installment" | "amount" | "dueDate" | "status"> &
  Partial<Pick<Billing, "description" | "boleto" | "pix" | "paymentUrl" | "externalId" | "provider" | "chargeStatus" | "paidAt" | "paidAmount" | EmissionFields>> & { clientName?: string };

export function billingLabel(b: Pick<Billing, "type" | "installment"> & Partial<Pick<Billing, "description">>): string {
  return standaloneLabel(b) ?? `${BILLING_TYPE_LABELS[b.type]}${b.installment ? ` ${b.installment}` : ""}`;
}

const BOLETO_VARIANT: Record<BoletoFilter, "muted" | "info" | "success"> = { sem_boleto: "muted", emitido: "info", pago: "success" };
const BANK_VARIANT: Record<BankEmissionState, "muted" | "info" | "warning" | "danger"> = {
  agendada: "muted",
  emitindo: "info",
  recusada: "warning",
  em_duvida: "danger",
  a_conferir: "warning",
  a_baixar: "danger",
  baixado_pelo_banco: "warning",
};
const BANK_HINT: Record<BankEmissionState, string> = {
  agendada: "O INTEROS registra o boleto no banco automaticamente antes do vencimento",
  emitindo: "O boleto está sendo registrado no banco agora",
  recusada: "O boleto não foi emitido: veja o motivo em «Emitir no banco»",
  em_duvida: "Não se sabe se o boleto foi registrado: confira no Net Empresa (menu da cobrança)",
  a_conferir: "O banco registrou o boleto, mas há diferenças a conferir antes de enviar ao cliente: «Resolver boleto a conferir» (menu da cobrança)",
  a_baixar: "A cobrança foi cancelada ou paga enquanto o boleto era registrado: o cliente ainda pode pagá-lo — «Baixar boleto no banco» (menu da cobrança)",
  baixado_pelo_banco:
    "O banco baixou o boleto (o prazo para pagar terminou ou houve outra baixa) e ele saiu da cobrança: o cliente não pode mais pagá-lo e o portal mostra «Solicitar 2ª via». Registre um boleto novo ou combine o pagamento",
};

/**
 * Badge "Sem boleto · Boleto emitido · Boleto pago" (D20) e, com o banco conectado, a situação da emissão (2b-2c). Na
 * cobrança cancelada só aparece o boleto "a baixar" (vivo no banco).
 */
export function BoletoBadge({ billing, size = "sm" }: { billing: Pick<Billing, "status"> & Partial<Pick<Billing, "description" | "boleto" | "pix" | "paymentUrl" | "externalId" | "chargeStatus" | EmissionFields>>; size?: "sm" | "md" }) {
  const state = boletoState(billing);
  const bank = bankEmissionState(billing);
  // Sem a seção "Boleto / PIX" (ou sem valores: a linha digitável codifica o valor) o badge não aparece / não mostra a linha.
  const access = useFinanceAccess();
  if (!access.billings.boletoView) return null;
  if (billing.status === "cancelada" && bank !== "a_baixar") return null;
  if (bank) {
    const off = bank === "baixado_pelo_banco" ? writtenOffBoleto(billing) : undefined;
    const detail =
      bank === "recusada" || bank === "em_duvida"
        ? billing.emissionError
        : bank === "a_conferir" || bank === "a_baixar"
          ? billing.emissionProblems?.join(" · ")
          : off
            ? [`nosso número ${off.externalId}`, off.bankStatus, off.paymentDeadline ? `prazo para pagar até ${formatDateKey(off.paymentDeadline)}` : null].filter(Boolean).join(" · ")
            : undefined;
    return (
      <Badge variant={BANK_VARIANT[bank]} size={size} title={detail ? `${BANK_HINT[bank]} · ${detail}` : BANK_HINT[bank]}>
        {BANK_EMISSION_LABELS[bank]}
      </Badge>
    );
  }
  const line = billing.boleto?.linhaDigitavel && billing.boleto.linhaDigitavel !== RESTRICTED_CODE ? billing.boleto.linhaDigitavel : undefined;
  return (
    <Badge variant={BOLETO_VARIANT[state]} size={size} title={line ? `Linha digitável ${line}` : undefined}>
      {BOLETO_FILTER_LABELS[state]}
    </Badge>
  );
}

/** Nota fiscal registrada para a cobrança (Faturamento): número e se já foi enviada ao cliente. */
export function InvoiceBadge({ billing, size = "sm" }: { billing: Partial<Pick<Billing, "invoiceNumber" | "invoiceKind" | "invoiceSentAt">>; size?: "sm" | "md" }) {
  if (!billing.invoiceNumber) return null;
  const kind = billing.invoiceKind === "nfe" ? "NF-e" : "NFS-e";
  return (
    <Badge variant={billing.invoiceSentAt ? "success" : "info"} size={size} title={billing.invoiceSentAt ? "Nota enviada ao cliente" : "Nota emitida, ainda não enviada ao cliente"}>
      {kind} {billing.invoiceNumber}
    </Badge>
  );
}

/** Registrar pagamento: data, valor, forma e comprovante (link). */
export function PaymentDialog({ billing, open, onOpenChange }: { billing: BillingLite; open: boolean; onOpenChange: (open: boolean) => void }) {
  const id = React.useId();
  const [form, setForm] = React.useState(() => ({ paidAt: dateKey(new Date()), amount: String(billing.amount).replace(".", ","), method: "pix", receiptUrl: "" }));
  const { pending, run } = useFinanceAction();
  const amount = Number(form.amount.includes(",") ? form.amount.replace(/\./g, "").replace(",", ".") : form.amount);

  const submit = async () => {
    const ok = await run(
      () => registerPaymentAction({ billingId: billing.id, paidAt: form.paidAt, amount, method: form.method, receiptUrl: form.receiptUrl.trim() }),
      `Pagamento de ${formatCurrency(amount)} registrado`,
    );
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Registrar pagamento</DialogTitle>
          <DialogDescription>
            {billingLabel(billing)} de {formatCurrency(billing.amount)} · vencimento {formatDate(billing.dueDate)}
            {billing.clientName ? ` · ${billing.clientName}` : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField label="Data do pagamento" htmlFor={`${id}-d`} required>
            <DateInput id={`${id}-d`} value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} className="h-11 md:h-9" />
          </FormField>
          <FormField label="Valor pago (R$)" htmlFor={`${id}-v`} required error={Number.isFinite(amount) && amount > 0 ? undefined : "Informe um valor válido"}>
            <Input id={`${id}-v`} inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="h-11 md:h-9" />
          </FormField>
          <FormField label="Forma de pagamento" htmlFor={`${id}-m`} required>
            <Select id={`${id}-m`} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} options={PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
          </FormField>
          <FormField label="Comprovante (link)" htmlFor={`${id}-u`} hint="Opcional: URL do comprovante">
            <Input id={`${id}-u`} type="url" placeholder="https://" value={form.receiptUrl} onChange={(e) => setForm({ ...form, receiptUrl: e.target.value })} className="h-11 md:h-9" />
          </FormField>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending} className="h-11 md:h-9">
            Cancelar
          </Button>
          <Button onClick={submit} loading={pending} disabled={!form.paidAt || !(amount > 0)} className="h-11 md:h-9">
            Registrar pagamento
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Registrar boleto emitido no banco/ERP (linha digitável, nosso número, PDF, PIX) — controle sem provedor. */
export function BoletoDialog({ billing, open, onOpenChange }: { billing: BillingLite; open: boolean; onOpenChange: (open: boolean) => void }) {
  const id = React.useId();
  const [form, setForm] = React.useState(() => ({
    linhaDigitavel: billing.boleto?.linhaDigitavel ?? "",
    nossoNumero: billing.boleto?.nossoNumero ?? "",
    codigoBarras: billing.boleto?.codigoBarras ?? "",
    banco: billing.boleto?.banco ?? "",
    emitidoEm: dateKey(new Date()),
    pdfUrl: billing.boleto?.pdfUrl ?? "",
    pixCopiaECola: billing.pix?.copiaECola ?? "",
    paymentUrl: billing.paymentUrl ?? "",
  }));
  const { pending, run } = useFinanceAction();
  const valid = Boolean(form.linhaDigitavel.trim() || form.nossoNumero.trim() || form.pdfUrl.trim() || form.pixCopiaECola.trim() || form.paymentUrl.trim());
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async () => {
    const ok = await run(() => registerBoletoAction({ billingId: billing.id, ...form }), (d) => (d.hasPdf ? "Boleto registrado (PDF anexado aos documentos)" : "Boleto registrado na cobrança"));
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Registrar boleto</DialogTitle>
          <DialogDescription>
            {billingLabel(billing)} de {formatCurrency(billing.amount)} · vencimento {formatDate(billing.dueDate)}
            {billing.clientName ? ` · ${billing.clientName}` : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <p className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-xs text-muted">
            Provedor de cobrança não conectado: o boleto é emitido no banco ou ERP e registrado aqui para envio, 2ª via e controle. Informe pelo menos a linha digitável, o nosso número, o PDF, o PIX ou o link de pagamento.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Linha digitável" htmlFor={`${id}-ld`} className="sm:col-span-2">
              <Input id={`${id}-ld`} inputMode="numeric" value={form.linhaDigitavel} onChange={set("linhaDigitavel")} placeholder="00000.00000 00000.000000 00000.000000 0 00000000000000" className="h-11 md:h-9" />
            </FormField>
            <FormField label="Nosso número" htmlFor={`${id}-nn`}>
              <Input id={`${id}-nn`} value={form.nossoNumero} onChange={set("nossoNumero")} className="h-11 md:h-9" />
            </FormField>
            <FormField label="Banco" htmlFor={`${id}-bk`}>
              <Input id={`${id}-bk`} value={form.banco} onChange={set("banco")} placeholder="Ex.: Sicoob, Itaú" className="h-11 md:h-9" />
            </FormField>
            <FormField label="Código de barras" htmlFor={`${id}-cb`}>
              <Input id={`${id}-cb`} inputMode="numeric" value={form.codigoBarras} onChange={set("codigoBarras")} className="h-11 md:h-9" />
            </FormField>
            <FormField label="Emitido em" htmlFor={`${id}-em`}>
              <DateInput id={`${id}-em`} value={form.emitidoEm} onChange={set("emitidoEm")} className="h-11 md:h-9" />
            </FormField>
            <FormField label="PDF do boleto (link)" htmlFor={`${id}-pdf`} hint="Vira documento “Boleto” do cliente" className="sm:col-span-2">
              <Input id={`${id}-pdf`} type="url" placeholder="https://" value={form.pdfUrl} onChange={set("pdfUrl")} className="h-11 md:h-9" />
            </FormField>
            <FormField label="PIX copia e cola" htmlFor={`${id}-pix`} className="sm:col-span-2">
              <Textarea id={`${id}-pix`} value={form.pixCopiaECola} onChange={set("pixCopiaECola")} rows={2} />
            </FormField>
            <FormField label="Link de pagamento" htmlFor={`${id}-pu`} hint="Opcional (página de pagamento do banco/ERP)" className="sm:col-span-2">
              <Input id={`${id}-pu`} type="url" placeholder="https://" value={form.paymentUrl} onChange={set("paymentUrl")} className="h-11 md:h-9" />
            </FormField>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending} className="h-11 md:h-9">
            Cancelar
          </Button>
          <Button onClick={submit} loading={pending} disabled={!valid} className="h-11 md:h-9">
            <Receipt /> Registrar boleto
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type BankMode = "emitir_banco" | "agendar_emissao" | "liberar_emissao" | "ligar_boleto" | "conferir_boleto" | "baixar_boleto";
type Mode = "pagar" | "cancelar" | "whatsapp" | "email" | "ligar" | "boleto" | "enviar_boleto" | "segunda_via" | "estornar" | BankMode | null;

/** Item do menu → modo da janela da emissão no banco. */
const BANK_DIALOG_MODE: Record<BankMode, BankEmissionMode> = { emitir_banco: "emitir", agendar_emissao: "agendar", liberar_emissao: "liberar", ligar_boleto: "ligar", conferir_boleto: "conferir", baixar_boleto: "baixar" };
const isBankMode = (m: Mode): m is BankMode => m !== null && m in BANK_DIALOG_MODE;
type MessageMode = "whatsapp" | "email" | "enviar_boleto" | "segunda_via";
type ChannelChoice = "whatsapp" | "email" | "ambos";

const MESSAGE_TITLES: Record<MessageMode, string> = { whatsapp: "Cobrança por WhatsApp", email: "Cobrança por e-mail (complementar)", enviar_boleto: "Enviar boleto", segunda_via: "2ª via do boleto" };

function describeResults(results: BillingChannelResult[]): string {
  return results
    .map((r) => {
      const via = r.channel === "whatsapp" ? "WhatsApp" : "E-mail";
      if (r.delivery === "enviada") return `${via} enviado${r.attachment ? " com o PDF do boleto" : ""}`;
      if (r.delivery === "manual") return `${via} registrado (envio manual)`;
      if (r.delivery === "falha") return `${via}: falha no envio (registrada)`;
      return `${via} não enviado (${r.error ?? "opt-out"})`;
    })
    .join(" · ");
}

/**
 * Menu de ações de uma cobrança: pagamento, cobrança por WhatsApp (principal) e e-mail (complementar), ligação,
 * boleto (registrar, enviar, 2ª via), cancelamento e, para cobrança paga, estorno do pagamento.
 * Canais consultam o estado real das integrações: sem WhatsApp/e-mail conectado o botão abre o wa.me/mailto com o
 * texto pronto e registra "enviado manualmente"; sem VoIP, o tel: abre o discador e o resultado é registrado à mão.
 * Sem provedor de cobrança, o boleto é emitido no banco/ERP e registrado aqui — nunca simulado.
 */
export function BillingActions({
  billing,
  compact,
  hideValues,
  payButtonClassName,
}: {
  billing: BillingLite;
  compact?: boolean;
  hideValues?: boolean;
  /** Classes do atalho "Pagar" ao lado do menu (ex.: esconder em tabelas estreitas; o menu mantém "Registrar pagamento"). */
  payButtonClassName?: string;
}) {
  const id = React.useId();
  // Capacidades do servidor (uma chave por ação); baixa e boleto pedem o valor, então exigem "Visualizar valores".
  const access = useFinanceAccess();
  const hidden = hideValues ?? !access.values;
  const can = access.billings;
  const canPay = can.pay && !hidden;
  const canBoleto = can.boletoCreate && can.boletoView && !hidden;
  const canSendBoleto = can.boletoSend && can.boletoView;
  // «Emitir no banco» / «Liberar nova emissão»: só com o provedor de cobrança conectado (capacidade do servidor).
  const canBankEmit = can.bankEmit && can.boletoView && !hidden;
  // «Conferir pagamento no banco»: só a cobrança com boleto emitido pelo INTEROS no banco (2b-2c-2b).
  const canBankCheck = can.bankCheck && can.boletoView && !hidden;
  const emittedAtBank = Boolean(billing.externalId && billing.provider && billing.provider !== "manual");
  const [mode, setMode] = React.useState<Mode>(null);
  const [text, setText] = React.useState("");
  const [channel, setChannel] = React.useState<ChannelChoice>("whatsapp");
  const [contact, setContact] = React.useState<BillingContactInfo | null>(null);
  const [loadingContact, setLoadingContact] = React.useState(false);
  const { pending, run } = useFinanceAction();
  const open = billing.status === "aberta" || billing.status === "vencida";
  const paid = billing.status === "paga";
  const hasBoleto = boletoState(billing) !== "sem_boleto";
  const bank = bankEmissionState(billing);
  // Boleto a conferir (2b-2c-2d-2): não vai ao cliente até ser conferido de novo ou baixado no banco.
  const toReview = bank === "a_conferir";
  const sendable = hasBoleto && !toReview;
  // Boleto que sobrou vivo no banco na cobrança cancelada ou paga no meio da emissão: só a baixa.
  const leftover = bank === "a_baixar" && canBankEmit && emittedAtBank;
  // Boleto emitido pelo INTEROS no banco vem de lá: «Registrar/Atualizar boleto» é só para o boleto de fora.
  const canManualBoleto = canBoleto && !emittedAtBank;
  // «Boleto em PDF» (2b-2d): o PDF do boleto do banco, gerado pelo INTEROS (mostra o valor: exige ver os valores).
  const canBoletoPdf = can.boletoView && !hidden && hasPrintableBoleto(billing);
  const anyOpenAction = canPay || can.collect || canManualBoleto || canSendBoleto || canBankEmit || (canBankCheck && emittedAtBank) || can.cancel || canBoletoPdf;
  if (!open && !paid && !leftover) return null;
  if ((open && !anyOpenAction) || (paid && !can.reverse && !leftover)) return null;

  const isMessage = (m: Mode): m is MessageMode => m === "whatsapp" || m === "email" || m === "enviar_boleto" || m === "segunda_via";
  const includeBoleto = mode === "enviar_boleto" || mode === "segunda_via";

  const openMode = async (m: Mode) => {
    setText("");
    setMode(m);
    if (isMessage(m) || m === "ligar") {
      setChannel(m === "email" ? "email" : "whatsapp");
      setLoadingContact(true);
      const result = await getBillingContactAction({ billingId: billing.id });
      setLoadingContact(false);
      if (!result.ok) {
        toast.error(result.error);
        setMode(null);
        return;
      }
      setContact(result.data);
      if (m === "whatsapp" || m === "email") setText(result.data.message);
      if (m === "enviar_boleto" || m === "segunda_via") setText(m === "segunda_via" ? result.data.messageWithBoleto.replace("Segue o boleto", "Segue a 2ª via do boleto") : result.data.messageWithBoleto);
    }
  };

  const close = () => setMode(null);

  const cancel = async () => {
    if (await run(() => cancelBillingAction({ billingId: billing.id, reason: text }), "Cobrança cancelada")) close();
  };
  const registerCall = async () => {
    if (await run(() => registerBillingCallAction({ billingId: billing.id, notes: text }), "Ligação registrada")) close();
  };
  // Consulta o boleto no banco agora; pago → baixa pelo caminho da conciliação. O tom do aviso segue o desfecho.
  const checkPayment = async () => {
    const waiting = toast.loading("Consultando o boleto no banco…");
    await run(
      () => checkBankPaymentAction({ billingId: billing.id }),
      (d) => d.message,
      undefined,
      (d) => ((d.kind === "baixada" && !d.divergent) || d.kind === "ja_processada" ? "success" : d.kind === "nao_pago" ? "info" : "warning"),
    );
    toast.dismiss(waiting);
  };
  const reverse = async () => {
    if (await run(() => reversePaymentAction({ billingId: billing.id, reason: text }), (d) => `Pagamento estornado: cobrança volta a ${d.status === "vencida" ? "vencida" : "em aberto"}`)) close();
  };
  // `device`: a pessoa envia pelo WhatsApp do aparelho dela e o INTEROS só registra.
  const send = async (ch: ChannelChoice, device = false) => {
    const ok = await run(
      () => sendBillingMessageAction({ billingId: billing.id, channel: ch, text, includeBoleto, secondCopy: mode === "segunda_via", device }),
      (d) => describeResults(d.results),
    );
    if (ok) close();
  };
  // {linkPortal} (D31) e o {linkBoleto} (Bradesco 2b-2d-2b: no boleto emitido pelo INTEROS, o PDF no portal): os links
  // são gerados no servidor, no envio — o texto do wa.me/mailto manual só existe depois da action. Abre-se a janela no
  // clique (bloqueio de pop-up) e ela recebe o endereço devolvido.
  const withPortal = templateUsesPortalLink(text);
  const withBoletoLink = templateUsesBoletoLink(text);
  const linksOnSend = withPortal || withBoletoLink;
  const sendWithPortal = async (ch: "whatsapp" | "email") => {
    const win = ch === "whatsapp" ? window.open("about:blank", "_blank") : null;
    let target: string | null = null;
    const ok = await run(
      () => sendBillingMessageAction({ billingId: billing.id, channel: ch, text, includeBoleto, secondCopy: mode === "segunda_via", device: ch === "whatsapp" }),
      (d) => describeResults(d.results),
      (d) => {
        target = d.results.find((r) => r.channel === ch)?.url ?? null;
      },
    );
    if (ok && target) {
      if (win) win.location.replace(target);
      else window.location.assign(target);
    } else win?.close();
    if (ok) close();
  };

  // O WhatsApp da Meta está ligado, mas não entrega esta mensagem.
  const whatsappStop = channel !== "email" && contact?.phone && !contact.optOut.whatsapp ? contact.whatsappStop : undefined;
  const subject = contact?.emailSubject ?? "Cobrança — Intercert";
  const waLink = contact?.whatsappUrl ? whatsappWithText(contact.whatsappUrl, text) : null;
  const mailLink = contact?.email ? mailtoHref([contact.email], includeBoleto ? subject.replace("Cobrança", "Boleto") : subject, text) : null;

  /** Botão de envio de um canal: ação direta quando conectado; link wa.me/mailto que também registra quando manual. */
  const channelButton = (ch: "whatsapp" | "email") => {
    if (!contact) return null;
    const connected = ch === "whatsapp" ? contact.whatsappConnected : contact.emailConnected;
    const optOut = ch === "whatsapp" ? contact.optOut.whatsapp : contact.optOut.email;
    const to = ch === "whatsapp" ? contact.phone : contact.email;
    const Icon = ch === "whatsapp" ? MessageCircle : Mail;
    const label = ch === "whatsapp" ? "WhatsApp" : "e-mail";
    if (optOut)
      return (
        <Button key={ch} disabled className="h-11 md:h-9">
          <Icon /> Cliente sem {label} (opt-out)
        </Button>
      );
    if (!to)
      return (
        <Button key={ch} disabled className="h-11 md:h-9">
          <Icon /> Sem {ch === "whatsapp" ? "telefone" : "e-mail"}
        </Button>
      );
    if (connected)
      return (
        <Button key={ch} onClick={() => send(ch)} loading={pending} disabled={loadingContact || !text.trim()} className="h-11 md:h-9">
          <Icon /> Enviar por {label}
        </Button>
      );
    const href = ch === "whatsapp" ? waLink : mailLink;
    const byHand = linksOnSend ? (
      <Button onClick={() => void sendWithPortal(ch)} loading={pending} disabled={loadingContact || !text.trim()} className="h-11 md:h-9">
        <Icon /> Abrir {ch === "whatsapp" ? "WhatsApp" : "e-mail"} e registrar
      </Button>
    ) : (
      <Button asChild className="h-11 md:h-9">
        <a href={href ?? "#"} target={ch === "whatsapp" ? "_blank" : undefined} rel="noreferrer" onClick={() => void send(ch, ch === "whatsapp")} aria-disabled={pending || !text.trim()}>
          <Icon /> Abrir {ch === "whatsapp" ? "WhatsApp" : "e-mail"} e registrar
        </a>
      </Button>
    );
    return (
      <React.Fragment key={ch}>
        {ch === "whatsapp" && whatsappStop ? (
          <Button disabled className="h-11 md:h-9">
            <Icon /> Enviar por WhatsApp
          </Button>
        ) : null}
        {byHand}
      </React.Fragment>
    );
  };

  const dialogTitle = mode === "ligar" ? "Ligação de cobrança" : mode === "cancelar" ? "Cancelar cobrança" : mode === "estornar" ? "Estornar pagamento" : isMessage(mode) ? MESSAGE_TITLES[mode] : "";
  const textLabel = mode === "ligar" ? "Resultado da ligação" : mode === "cancelar" || mode === "estornar" ? "Motivo" : "Mensagem";
  const placeholder = mode === "ligar" ? "Ex.: cliente prometeu pagar até sexta" : mode === "cancelar" ? "Ex.: cobrança duplicada" : mode === "estornar" ? "Ex.: pagamento identificado no cliente errado" : "Mensagem com valor, vencimento e oferta de 2ª via/PIX";
  const textDialogOpen = mode !== null && mode !== "pagar" && mode !== "boleto" && !isBankMode(mode);

  return (
    <>
      <div className="flex items-center justify-end gap-1">
        {!compact && open && canPay ? (
          <Button size="sm" variant="outline" className={cn("h-10 md:h-8", payButtonClassName)} onClick={() => openMode("pagar")}>
            <CircleDollarSign /> Pagar
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-10 md:size-8" aria-label={`Ações da cobrança ${billingLabel(billing)}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {open ? (
              <>
                {canPay ? (
                  <DropdownMenuItem onSelect={() => openMode("pagar")}>
                    <CircleDollarSign /> Registrar pagamento
                  </DropdownMenuItem>
                ) : null}
                {canBankCheck && emittedAtBank ? (
                  <DropdownMenuItem onSelect={() => void checkPayment()} disabled={pending}>
                    <SearchCheck /> Conferir pagamento no banco
                  </DropdownMenuItem>
                ) : null}
                {can.collect ? (
                  <>
                    <DropdownMenuItem onSelect={() => openMode("whatsapp")}>
                      <MessageCircle /> Cobrar por WhatsApp
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => openMode("email")}>
                      <Mail /> Cobrar por e-mail (complementar)
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => openMode("ligar")}>
                      <Phone /> Ligar
                    </DropdownMenuItem>
                  </>
                ) : null}
                {canManualBoleto || canSendBoleto || canBankEmit || canBoletoPdf ? <DropdownMenuSeparator /> : null}
                {canBankEmit && toReview && emittedAtBank ? (
                  <DropdownMenuItem onSelect={() => openMode("conferir_boleto")}>
                    <FileWarning /> Resolver boleto a conferir
                  </DropdownMenuItem>
                ) : null}
                {canBankEmit && !hasBoleto ? (
                  bank === "em_duvida" ? (
                    <>
                      <DropdownMenuItem onSelect={() => openMode("ligar_boleto")}>
                        <Link2 /> Achei o boleto no banco
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => openMode("liberar_emissao")}>
                        <RotateCcw /> Liberar nova emissão
                      </DropdownMenuItem>
                    </>
                  ) : (
                    <>
                      <DropdownMenuItem onSelect={() => openMode("emitir_banco")}>
                        <Landmark /> Emitir no banco
                      </DropdownMenuItem>
                      {/* Cobrança "aguardando emissão manual" (criada antes de o banco estar conectado): volta para a rotina. */}
                      {(billing.chargeStatus === "aguardando_emissao_manual" || billing.chargeStatus === undefined) && bank === null && billing.status === "aberta" ? (
                        <DropdownMenuItem onSelect={() => openMode("agendar_emissao")}>
                          <CalendarClock /> Voltar para a emissão automática
                        </DropdownMenuItem>
                      ) : null}
                    </>
                  )
                ) : null}
                {canManualBoleto ? (
                  <DropdownMenuItem onSelect={() => openMode("boleto")}>
                    <Receipt /> {hasBoleto ? "Atualizar boleto" : "Registrar boleto"}
                  </DropdownMenuItem>
                ) : null}
                {canSendBoleto ? (
                  <>
                    <DropdownMenuItem onSelect={() => openMode("enviar_boleto")} disabled={!sendable}>
                      <Send /> Enviar boleto{!hasBoleto ? " (registre antes)" : toReview ? " (confira antes)" : ""}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => openMode("segunda_via")} disabled={!sendable}>
                      <FileText /> 2ª via do boleto
                    </DropdownMenuItem>
                  </>
                ) : null}
                {canBoletoPdf ? (
                  <DropdownMenuItem asChild>
                    <a href={`/api/financeiro/cobrancas/${encodeURIComponent(billing.id)}/boleto`} target="_blank" rel="noopener noreferrer">
                      <FileDown /> Boleto em PDF
                    </a>
                  </DropdownMenuItem>
                ) : null}
                {can.cancel ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem destructive onSelect={() => openMode("cancelar")}>
                      <Ban /> Cancelar cobrança
                    </DropdownMenuItem>
                  </>
                ) : null}
              </>
            ) : (
              <>
                {leftover ? (
                  <DropdownMenuItem onSelect={() => openMode("baixar_boleto")}>
                    <FileX /> Baixar boleto no banco
                  </DropdownMenuItem>
                ) : null}
                {paid && can.reverse ? (
                  <DropdownMenuItem destructive onSelect={() => openMode("estornar")}>
                    <Undo2 /> Estornar pagamento
                  </DropdownMenuItem>
                ) : null}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {mode === "pagar" ? <PaymentDialog billing={billing} open onOpenChange={(o) => !o && close()} /> : null}
      {mode === "boleto" ? <BoletoDialog billing={billing} open onOpenChange={(o) => !o && close()} /> : null}
      {isBankMode(mode) ? <BankEmissionDialog billing={billing} label={billingLabel(billing)} mode={BANK_DIALOG_MODE[mode]} hidden={hidden} onClose={close} /> : null}

      <Dialog open={textDialogOpen} onOpenChange={(o) => !pending && !o && close()}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>
              {billingLabel(billing)} de {money(billing.amount, hidden)} · vencimento {formatDate(billing.dueDate)}
              {billing.clientName ? ` · ${billing.clientName}` : ""}
              {paid && billing.paidAt ? ` · pago em ${formatDate(billing.paidAt)}${billing.paidAmount !== undefined && !hidden ? ` (${formatCurrency(billing.paidAmount)})` : ""}` : ""}
              {contact && (isMessage(mode) || mode === "ligar") ? ` · ${contact.contactName}${contact.phone ? ` ${formatPhone(contact.phone)}` : ""}${contact.email && isMessage(mode) ? ` · ${contact.email}` : ""}` : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            {isMessage(mode) || mode === "ligar" ? (
              loadingContact ? (
                <p className="text-sm text-muted">Carregando contato…</p>
              ) : contact ? (
                <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2 text-xs text-muted">
                  {mode === "ligar" ? (
                    <p>{contact.voipConnected ? "Telefonia conectada." : "Telefonia não conectada · registro manual: ligue pelo discador e registre o resultado (sem gravação)."}</p>
                  ) : (
                    <>
                      {whatsappStop ? null : (
                        <p>WhatsApp (principal): {contact.optOut.whatsapp ? "cliente optou por não receber." : contact.whatsappConnected ? "conectado — a mensagem é enviada pela API da Meta." : "envio manual: o botão abre o WhatsApp com o texto pronto e a cobrança fica registrada como enviada manualmente."}</p>
                      )}
                      <p>E-mail (complementar): {contact.optOut.email ? "cliente optou por não receber." : contact.emailConnected ? "conectado — enviado pelo INTEROS." : "não conectado · envio manual: o botão abre o seu e-mail com assunto e texto prontos e registra o envio."}</p>
                      {contact.emailWithWhatsapp && channel === "whatsapp" ? <p>Configuração de canais: ao cobrar por WhatsApp, o e-mail complementar vai junto.</p> : null}
                      {includeBoleto ? <p>Boleto registrado: {contact.boletoSummary ?? "—"}</p> : null}
                      {includeBoleto && contact.boletoPdf ? (
                        <p>
                          PDF do boleto (emitido pelo INTEROS): vai pelo link {"{linkBoleto}"}
                          {contact.emailConnected && !contact.optOut.email ? " e, no e-mail enviado pelo INTEROS, também anexo" : ""}.
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null
            ) : null}
            {isMessage(mode) && whatsappStop ? <WhatsappStopNote stop={whatsappStop} /> : null}
            {mode === "estornar" ? (
              <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-fg">
                A cobrança volta a “em aberto” ou “vencida” (pela data de vencimento) e o pagamento fica guardado no histórico. Comissões elegíveis desta cobrança com título ainda não pago voltam a “aguardando recebimento” (título cancelado); comissão já paga não é alterada — o gestor financeiro é avisado. Contrato já liberado não regride.
              </p>
            ) : null}
            {isMessage(mode) && contact ? (
              <FormField label="Canal" htmlFor={`${id}-c`}>
                <Select id={`${id}-c`} value={channel} onChange={(e) => setChannel(e.target.value as ChannelChoice)} options={[{ value: "whatsapp", label: "WhatsApp (principal)" }, { value: "email", label: "E-mail (complementar)" }, { value: "ambos", label: "WhatsApp + e-mail" }]} />
              </FormField>
            ) : null}
            <FormField label={textLabel} htmlFor={`${id}-t`} required={mode === "cancelar" || mode === "estornar"}>
              <Textarea id={`${id}-t`} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} rows={isMessage(mode) ? (includeBoleto ? 7 : 5) : 3} />
            </FormField>
            {isMessage(mode) && contact && access.contracts.portalCreate ? (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                {withPortal ? (
                  <span data-testid="portal-placeholder-hint">{"{linkPortal}"} vira um link novo do portal do cliente (válido por 30 dias), gerado no envio; o registro guarda o link mascarado.</span>
                ) : (
                  <Button type="button" variant="ghost" size="sm" className="h-10 md:h-8" onClick={() => setText((t) => `${t.trim()}\n{linkPortal}`)}>
                    <Link2 /> Incluir link do portal
                  </Button>
                )}
              </div>
            ) : null}
            {isMessage(mode) && contact && withBoletoLink ? (
              <p className="text-xs text-muted" data-testid="boleto-placeholder-hint">
                {!contact.boletoPdf
                  ? "{linkBoleto} vira o link do boleto registrado (o PDF anexado a ele ou o link de pagamento), quando houver."
                  : access.contracts.portalCreate
                    ? "{linkBoleto} vira o link do boleto em PDF, gerado no envio: um link novo do portal do cliente, válido por 30 dias; o registro guarda o link mascarado."
                    : "{linkBoleto} sai da mensagem: o link do boleto em PDF é um link do portal do cliente, e gerá-lo pede a permissão «Gerar e enviar link do portal do cliente». A linha digitável e o Pix continuam."}
              </p>
            ) : null}
            {mode === "ligar" && contact?.telUrl ? (
              <Button asChild variant="outline" className="h-11 md:h-9">
                <a href={contact.telUrl}>
                  <Phone /> Ligar para {formatPhone(contact.phone)}
                </a>
              </Button>
            ) : null}
            {mode === "ligar" && contact && !contact.phone ? <p className="text-xs text-danger-fg">Cliente sem telefone cadastrado.</p> : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={pending} className="h-11 md:h-9">
              Voltar
            </Button>
            {mode === "cancelar" ? (
              <Button variant="destructive" onClick={cancel} loading={pending} disabled={text.trim().length < 3} className="h-11 md:h-9">
                Cancelar cobrança
              </Button>
            ) : mode === "estornar" ? (
              <Button variant="destructive" onClick={reverse} loading={pending} disabled={text.trim().length < 5} className="h-11 md:h-9">
                <Undo2 /> Estornar pagamento
              </Button>
            ) : mode === "ligar" ? (
              <Button onClick={registerCall} loading={pending} disabled={loadingContact} className="h-11 md:h-9">
                Registrar ligação
              </Button>
            ) : isMessage(mode) && contact ? (
              channel === "ambos" ? (
                contact.whatsappConnected && contact.emailConnected && !contact.optOut.whatsapp && !contact.optOut.email ? (
                  <Button onClick={() => send("ambos")} loading={pending} disabled={loadingContact || !text.trim()} className="h-11 md:h-9">
                    <Send /> Enviar por WhatsApp e e-mail
                  </Button>
                ) : (
                  <>
                    {channelButton("whatsapp")}
                    {channelButton("email")}
                  </>
                )
              ) : (
                channelButton(channel)
              )
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
