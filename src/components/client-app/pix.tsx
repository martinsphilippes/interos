import type { ChargePayee } from "@/domain/partners/office-charges";
import { CopyCode } from "./copy-code";

export interface PixToPayProps {
  code: string;
  /** O mesmo código em QR (SVG de `qrSvg`): serve a quem abriu no computador; no celular ninguém lê a própria tela. */
  qr: string;
  payee: ChargePayee;
}

/** Pagar com Pix: copiar o código ou ler o QR Code, e para quem vai o dinheiro. */
export function PixToPay({ code, qr, payee }: PixToPayProps) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className="hidden size-44 shrink-0 overflow-hidden rounded-xl border border-border bg-white sm:block [&>svg]:size-full" role="img" aria-label="QR Code do Pix" dangerouslySetInnerHTML={{ __html: qr }} />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <CopyCode code={code} />
        <div className="text-base text-muted">
          <p>
            Quem recebe: <strong className="text-foreground [overflow-wrap:anywhere]">{payee.name}</strong>
          </p>
          <p className="[overflow-wrap:anywhere]">Chave Pix: {payee.key}</p>
          <p className="mt-1 text-sm">Confira o nome no aplicativo do banco antes de confirmar.</p>
        </div>
      </div>
    </div>
  );
}
