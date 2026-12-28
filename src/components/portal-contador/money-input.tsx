"use client";

import * as React from "react";
import { parseMoneyInput } from "@/domain/stock";
import { Input, type InputProps } from "@/components/ui/input";

const text = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 1500 → "1.500,00". */
export const moneyText = (v: number): string => text.format(v);

/** Número que pode ser negativo: "-1.500,00". */
export function parseSigned(raw: string): number {
  const t = raw.trim().replace(/^R\$\s*/i, "");
  const v = parseMoneyInput(t.replace(/^[-+−]\s*/, ""));
  return /^[-−]/.test(t) ? -v : v;
}

export interface MoneyInputProps extends Omit<InputProps, "value" | "onChange" | "type" | "leadingIcon"> {
  value: string;
  onValue: (text: string) => void;
  /** Aceita valor negativo. O teclado numérico do iPhone não tem o sinal: abre o completo. */
  signed?: boolean;
}

/** Valor em reais. Ao sair do campo, mostra como foi entendido: "1500" vira "1.500,00". */
export function MoneyInput({ value, onValue, signed, ...props }: MoneyInputProps) {
  return (
    <Input
      inputMode={signed ? "text" : "decimal"}
      autoComplete="off"
      maxLength={20}
      placeholder="0,00"
      leadingIcon={<span className="text-sm">R$</span>}
      value={value}
      onChange={(e) => onValue(e.target.value)}
      onBlur={() => {
        const v = signed ? parseSigned(value) : parseMoneyInput(value);
        if (Number.isFinite(v)) onValue(moneyText(v));
      }}
      {...props}
    />
  );
}
