"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { parsePayCode } from "@/domain/partners/pay-code";
import { cn } from "@/lib/utils";
import { appButton } from "./ui";

export interface CopyCodeProps {
  code: string;
  /** De qual conta é o código, quando há várias na tela. */
  about?: string;
  /** Menor, para vir numa lista. */
  small?: boolean;
  className?: string;
}

/** Copia o código e diz onde colar: é o passo em que mais gente trava. */
export function CopyCode({ code, about, small, className }: CopyCodeProps) {
  const [state, setState] = React.useState<"" | "copiado" | "manual">("");
  const pix = parsePayCode(code)?.kind === "pix";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setState("copiado");
    } catch {
      setState("manual");
    }
  };
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <button type="button" className={small ? appButton("outline") : appButton("primary", "min-h-14 text-lg")} onClick={() => void copy()}>
        {state === "copiado" ? <Check /> : <Copy />} {state === "copiado" ? "Copiado" : pix ? "Copiar Pix" : "Copiar código de barras"}
        {about ? <span className="sr-only"> de {about}</span> : null}
      </button>
      {state === "copiado" ? (
        <p className={cn("text-center text-success-fg", small ? "text-sm" : "text-base")} role="status">
          Agora abra o aplicativo do seu banco e cole em {pix ? "“Pix Copia e Cola”" : "“Pagar conta”"}.
        </p>
      ) : null}
      {state === "manual" ? <textarea readOnly value={code} onFocus={(e) => e.target.select()} aria-label="Código para pagar" className="min-h-20 rounded-xl border border-border-strong bg-surface-muted p-3 font-mono text-sm" /> : null}
    </div>
  );
}
