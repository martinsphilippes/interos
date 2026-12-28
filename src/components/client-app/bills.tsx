"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Clock, FileUp, RotateCcw, SearchX } from "lucide-react";
import type { Bill } from "@/domain/partners/office-charges";
import { formatCurrency } from "@/lib/format";
import { payBillsAction } from "@/server/client-app/actions";
import { cn } from "@/lib/utils";
import { attempt } from "./attempt";
import { PixToPay, type PixToPayProps } from "./pix";
import { Note, Panel, Problem, appButton } from "./ui";

/** Avisa o escritório de que pagou, ou desfaz o aviso. */
function useTell(slug: string, ids: readonly string[]) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const tell = async (paid: boolean) => {
    setPending(true);
    setError(null);
    const r = await attempt(payBillsAction(slug, ids, paid));
    setPending(false);
    if (r.ok) router.refresh();
    else setError(r.error);
  };
  return { error, pending, tell };
}

const NoPix = () => <Note>O escritório ainda não informou a chave Pix. Fale com ele para combinar o pagamento.</Note>;

export interface BillBoxProps {
  slug: string;
  bill: Pick<Bill, "id" | "amount" | "state" | "stateText" | "denied">;
  /** Ausente = o escritório não cadastrou a chave. */
  pix?: PixToPayProps;
  /** Nova solicitação já escrita, para anexar o comprovante. */
  receiptHref: string;
  readOnly: boolean;
}

/** Uma conta com o escritório: quanto, até quando, o Pix e "já paguei". Quem dá baixa é o escritório. */
export function BillBox({ slug, bill, pix, receiptHref, readOnly }: BillBoxProps) {
  const { error, pending, tell } = useTell(slug, [bill.id]);
  const amount = <p className="text-2xl font-semibold tabular-nums text-foreground">{formatCurrency(bill.amount)}</p>;
  const receipt = (
    <Link href={receiptHref} className={appButton("outline")}>
      <FileUp /> Mandar o comprovante
    </Link>
  );
  if (bill.state === "paga")
    return (
      <Panel className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 p-4">
        <p className="flex items-center gap-2 text-lg font-semibold text-success-fg">
          <Check className="size-6" aria-hidden /> {bill.stateText}
        </p>
        {amount}
      </Panel>
    );
  if (bill.state === "conferindo")
    return (
      <Panel className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
          <p className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Clock className="size-6 text-muted" aria-hidden /> {bill.stateText}
          </p>
          {amount}
        </div>
        <p className="text-base text-muted">O escritório foi avisado e vai conferir no extrato. Mandar o comprovante ajuda.</p>
        {receipt}
        <Problem message={error} />
        <button type="button" className={appButton("ghost")} disabled={pending || readOnly} onClick={() => void tell(false)}>
          <RotateCcw /> {pending ? "Desfazendo…" : "Ainda não paguei"}
        </button>
      </Panel>
    );
  return (
    <Panel className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <p className={cn("text-xl font-semibold", bill.state === "vencida" ? "text-danger-fg" : bill.state === "hoje" ? "text-warning-fg" : "text-foreground")}>{bill.stateText}</p>
        {amount}
      </div>
      {bill.denied ? (
        <>
          <Note tone="warning" icon={<SearchX aria-hidden />}>
            O escritório conferiu e não achou este pagamento. Se já foi pago, mande o comprovante.
          </Note>
          {receipt}
        </>
      ) : null}
      {pix ? <PixToPay {...pix} /> : <NoPix />}
      <Problem message={error} />
      <button type="button" className={appButton("outline")} disabled={pending || readOnly} onClick={() => void tell(true)}>
        <Check /> {pending ? "Avisando…" : "Já paguei"}
      </button>
    </Panel>
  );
}

export interface PayAllBoxProps {
  slug: string;
  ids: string[];
  amount: number;
  late: boolean;
  pix?: PixToPayProps;
  readOnly: boolean;
}

/** Um Pix só para todas as contas que pedem pagamento agora. */
export function PayAllBox({ slug, ids, amount, late, pix, readOnly }: PayAllBoxProps) {
  const { error, pending, tell } = useTell(slug, ids);
  return (
    <Panel className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <p className="text-lg font-semibold text-foreground">{late ? "Total em atraso" : "Total"}</p>
        <p className="text-2xl font-semibold tabular-nums text-foreground">{formatCurrency(amount)}</p>
      </div>
      {pix ? <PixToPay {...pix} /> : <NoPix />}
      <Problem message={error} />
      <button type="button" className={appButton("outline")} disabled={pending || readOnly} onClick={() => void tell(true)}>
        <Check /> {pending ? "Avisando…" : `Já paguei as ${ids.length}`}
      </button>
    </Panel>
  );
}
