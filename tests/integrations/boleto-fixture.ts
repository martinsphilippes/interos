/** Boleto do Bradesco montado como o banco monta (código de barras e linha digitável), para os testes. */
import { barcodeCheckDigit, boletoDueFactor } from "@/domain/bradesco-cobranca";

/** Módulo 10 dos campos da linha digitável. */
const mod10 = (digits: string) => {
  let sum = 0;
  for (let i = digits.length - 1, w = 2; i >= 0; i--, w = w === 2 ? 1 : 2) {
    const p = Number(digits[i]) * w;
    sum += p > 9 ? p - 9 : p;
  }
  return (10 - (sum % 10)) % 10;
};

export interface BoletoFixtureInput {
  /** Agência com 4 dígitos, conta com 7 e nosso número com 11. */
  agency: string;
  account: string;
  nossoNumero: string;
  /** aaaa-mm-dd */
  dueDate: string;
  cents: number;
}

export function bradescoBoleto({ agency, account, nossoNumero, dueDate, cents }: BoletoFixtureInput): { codigoBarras: string; linhaDigitavel: string } {
  const free = `${agency}09${nossoNumero}${account}0`;
  const tail = `${boletoDueFactor(dueDate)}${String(cents).padStart(10, "0")}${free}`;
  const code = `2379${barcodeCheckDigit(`2379${tail}`)}${tail}`;
  const field = (f: string) => `${f.slice(0, 5)}.${f.slice(5)}${mod10(f)}`;
  return { codigoBarras: code, linhaDigitavel: `${field(`2379${free.slice(0, 5)}`)} ${field(free.slice(5, 15))} ${field(free.slice(15, 25))} ${code[4]} ${code.slice(5, 19)}` };
}
