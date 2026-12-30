/**
 * Lista «Por cliente» de Contas a Receber: o que vai para o navegador e a busca. Puro, sem React nem servidor (testável).
 */
import { formatDate } from "@/lib/format";
import type { ReceivableClient } from "@/server/finance/queries";

/**
 * Linha que vai para o navegador. Fica de fora o que a lista não mostra (a cobrança vencida mais antiga, com boleto e
 * PIX, e as faixas do aging); as contagens de boleto só vêm com a permissão de ver o boleto. A razão social e o
 * CPF/CNPJ (só os números) servem apenas para a busca: não aparecem na linha.
 */
export interface ReceivableClientRow {
  clientId: string;
  clientName: string;
  /** Só quando difere do nome mostrado. */
  legalName?: string;
  documentDigits?: string;
  open: number;
  overdue: number;
  overdueCount: number;
  openCount: number;
  nextDueDate?: string;
  boletoIssued: number;
  boletoMissing: number;
}

export interface ReceivablesSearchOptions {
  /** Sem «Visualizar valores» os valores chegam zerados: a busca não usa valor nenhum. */
  hidden: boolean;
  /** Sem a permissão de ver o boleto, «emitido» e «sem boleto» não entram na busca. */
  boletoView: boolean;
}

export interface ReceivablesIndexEntry {
  row: ReceivableClientRow;
  text: string;
  documentDigits: string;
}

/** Minúsculas, sem acento e com um espaço só (o real formatado traz espaço fixo depois do «R$»). */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();

/** Valor como aparece na tela, sem o «R$»: 1.234,56. */
const amount = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Projeta as linhas do aging para o navegador (ver ReceivableClientRow). */
export function toReceivableClientRows(clients: ReceivableClient[], boletoView: boolean): ReceivableClientRow[] {
  return clients.map((c) => {
    const digits = c.document?.replace(/\D/g, "");
    return {
      clientId: c.clientId,
      clientName: c.clientName,
      legalName: c.legalName && plain(c.legalName) !== plain(c.clientName) ? c.legalName : undefined,
      documentDigits: digits || undefined,
      open: c.open,
      overdue: c.overdue,
      overdueCount: c.overdueCount,
      openCount: c.openCount,
      nextDueDate: c.nextDueDate,
      boletoIssued: boletoView ? c.boletoIssued : 0,
      boletoMissing: boletoView ? c.boletoMissing : 0,
    };
  });
}

/** O texto em que a busca procura: o que a linha mostra, mais a razão social. */
function searchText(row: ReceivableClientRow, options: ReceivablesSearchOptions): string {
  const parts = [row.clientName, row.legalName ?? ""];
  if (!options.hidden) {
    for (const value of [row.open, row.overdue, row.open + row.overdue]) {
      if (value <= 0) continue;
      const shown = amount.format(value);
      // Com e sem o ponto do milhar: «1.234,56» e «1234,56» acham o mesmo valor.
      parts.push(shown, shown.replace(/\./g, ""));
    }
  }
  if (row.nextDueDate) parts.push(formatDate(row.nextDueDate));
  if (row.overdueCount > 0) parts.push("vencido vencida inadimplente");
  if (row.openCount > 0) parts.push("a vencer");
  if (options.boletoView && row.boletoIssued > 0) parts.push(`${row.boletoIssued} emitido${row.boletoIssued === 1 ? "" : "s"} boleto emitido`);
  if (options.boletoView && row.boletoMissing > 0) parts.push(`${row.boletoMissing} sem boleto`);
  return plain(parts.join(" "));
}

/** Monta o índice uma vez por lista (a tela refaz só quando as linhas mudam, não a cada letra digitada). */
export function buildReceivablesIndex(rows: ReceivableClientRow[], options: ReceivablesSearchOptions): ReceivablesIndexEntry[] {
  return rows.map((row) => ({ row, text: searchText(row, options), documentDigits: row.documentDigits ?? "" }));
}

/** Palavras da busca. O «R$» sai: todo valor tem, e «R$350» tem de achar «350,00». */
export function searchWords(search: string): string[] {
  return plain(search.replace(/r\$/gi, " "))
    .split(" ")
    .filter(Boolean);
}

function matchesWord(entry: ReceivablesIndexEntry, word: string): boolean {
  if (entry.text.includes(word)) return true;
  // CPF/CNPJ pelos números, com ou sem pontuação; como na busca de clientes, só a partir de 4 dígitos.
  if (!/^[\d./-]+$/.test(word)) return false;
  const digits = word.replace(/\D/g, "");
  return digits.length >= 4 && entry.documentDigits.includes(digits);
}

/** Linhas em que TODAS as palavras aparecem (nome, razão social, CPF/CNPJ, valor, data ou situação). Busca vazia = todas. */
export function searchReceivables(index: ReceivablesIndexEntry[], search: string): ReceivableClientRow[] {
  const words = searchWords(search);
  if (words.length === 0) return index.map((e) => e.row);
  return index.filter((e) => words.every((w) => matchesWord(e, w))).map((e) => e.row);
}
