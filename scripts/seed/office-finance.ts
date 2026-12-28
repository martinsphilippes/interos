/**
 * Financeiro do escritório — dados de demonstração do Alfa: honorários de três clientes (um reajustado há dois meses, um
 * com 13º), as contas que se repetem, um serviço parcelado e uma compra em parcelas, com meio ano de movimento. Quase tudo
 * em dia: um cliente em atraso (com um honorário pago pela metade), um pagamento avisado pelo app e uma conta que vence
 * hoje. Usa o mesmo planejador e as mesmas mudanças do sistema.
 */
import { COLLECTIONS } from "../../src/domain/types";
import { addDays, addMonths, monthOf } from "../../src/domain/partners/bank-calendar";
import { applyFee, type FeeChange } from "../../src/domain/partners/office-fees";
import {
  changeEntry,
  dayIn,
  defaultFinanceSettings,
  installmentsOf,
  payableUntil,
  planEntries,
  plannedUntil,
  type EntryChange,
  type FinanceCategory,
  type FinanceEntry,
  type FinanceEntryData,
  type FinanceRule,
  type PaymentMethod,
} from "../../src/domain/partners/office-finance";
import type { OfficeClient } from "../../src/domain/partners/office-clients";
import { dateKey } from "../../src/lib/format";
import { daysAgo } from "./lib";
import type { SeedContext } from "./context";

const ANA = { id: "pu_demo_ana", name: "Ana Ribeiro" };
const JOANA = { id: "ap_demo_joana", name: "Joana Lima" };

export function seedOfficeFinance({ store }: SeedContext, officeId: string, clients: readonly OfficeClient[]): void {
  const [market, clinic, studio] = clients;
  const today = dateKey(new Date());
  const first = addMonths(monthOf(today), -5);
  const base = { organizationId: "", officeId, createdAt: daysAgo(35), updatedAt: daysAgo(35), createdBy: ANA.id };
  store.add(COLLECTIONS.partnerFinanceSettings, officeId, {
    ...defaultFinanceSettings(officeId, today),
    opening: { date: `${first}-01`, amount: 7400, informed: true },
    // O domínio .example não existe: ninguém recebe um Pix de demonstração.
    pix: { kind: "email", key: "financeiro@alfacontabil.example", name: "Alfa Contabilidade", city: "Crato", updatedAt: daysAgo(35), updatedByName: ANA.name },
    createdAt: base.createdAt,
    updatedBy: ANA.id,
  });

  const fee = (client: OfficeClient, ...changes: [from: string, change: Omit<FeeChange, "clientId">][]): FinanceRule =>
    changes.reduce<FinanceRule | undefined>((rule, [from, change]) => ({ ...base, ...applyFee(rule, { clientId: client.id, ...change }, from, { officeId, feeDay: 10 })! }), undefined)!;
  const bill = (key: string, description: string, category: FinanceCategory, amount: number, day: number, method: PaymentMethod): FinanceRule => ({
    ...base,
    id: `partner_finance_rule_alfa_${key}`,
    kind: "pagar",
    description,
    category,
    method,
    frequency: "mensal",
    start: dayIn(first, day),
    terms: [{ from: `${first}-01`, amount }],
  });
  const rules: FinanceRule[] = [
    fee(market, [first, { amount: 1180, day: 10 }], [addMonths(monthOf(today), -2), { amount: 1290 }]),
    fee(clinic, [first, { amount: 2450, day: 5, thirteenth: 12 }]),
    fee(studio, [first, { amount: 780, day: 15 }]),
    bill("aluguel", "Aluguel da sala", "aluguel", 980, 5, "boleto"),
    bill("salarios", "Salário da Carla", "pessoal", 1620, 5, "pix"),
    bill("sistemas", "Sistema contábil", "sistemas", 389.9, 15, "cartao"),
    bill("internet", "Internet", "contas", 129.9, 20, "debito"),
  ];
  for (const { id, organizationId, ...rule } of rules) {
    void organizationId;
    store.add(COLLECTIONS.partnerFinanceRules, id, rule);
  }

  const log = [{ at: base.createdAt, byName: ANA.name, text: "Lançou" }];
  const single = (key: string, data: Pick<FinanceEntryData, "kind" | "description" | "category" | "amount" | "dueDate"> & Partial<FinanceEntryData>): FinanceEntryData => ({
    officeId,
    dueMonth: monthOf(data.dueDate),
    status: "aberto",
    open: true,
    log,
    ...data,
    id: `partner_finance_entry_alfa_${key}`,
  });
  const split = (key: string, total: number, start: string, count: number, data: Pick<FinanceEntryData, "kind" | "description" | "category"> & Partial<FinanceEntryData>) =>
    installmentsOf(total, start, { count, mode: "total", every: "mensal" }).map((p) => single(`${key}_${p.n}`, { ...data, amount: p.amount, dueDate: p.dueDate, installment: { group: `alfa_${key}`, n: p.n, of: count } }));
  const planned = planEntries({ today, rules, activeClients: new Set(clients.map((c) => c.id)), entries: [], through: plannedUntil(today), since: new Map(rules.map((r) => [r.id, r.start])), feeCompetence: "anterior" }).create;
  const entries = [
    ...planned,
    ...split("alteracao", 900, dayIn(addMonths(monthOf(today), -1), 25), 3, { kind: "receber", description: "Alteração contratual", category: "servicos", clientId: clinic.id, method: "pix" }),
    ...split("notebook", 3590, dayIn(addMonths(monthOf(today), -2), 12), 6, { kind: "pagar", description: "Notebook da recepção", category: "material", method: "cartao", document: "NF 4821" }),
    single("papelaria", { kind: "pagar", description: "Papelaria", category: "material", amount: 186.4, dueDate: today, method: "boleto" }),
    single("manutencao", { kind: "pagar", description: "Manutenção do ar-condicionado", category: "terceiros", amount: 250, dueDate: addDays(today, 3), method: "pix", note: "Trocar também o filtro." }),
    single("lucros", { kind: "pagar", description: "Distribuição de lucros", category: "lucros", amount: 2000, dueDate: dayIn(addMonths(monthOf(today), -1), 28), method: "pix" }),
    single("curso", { kind: "pagar", description: "Curso de reforma tributária", category: "outras_despesas", amount: 340, dueDate: dayIn(monthOf(today), 8), method: "cartao" }),
  ].map((e): FinanceEntry => ({ ...base, ...e }));

  const change = (entry: FinanceEntry, what: EntryChange, day: string, by = ANA, restId?: string) => {
    const result = changeEntry(entry, what, { at: `${day}T14:00:00.000Z`, today: day, by }, { restId });
    if ("error" in result) throw new Error(`${entry.id}: ${result.error}`);
    return result;
  };
  const lastDue = (client: OfficeClient, back = 0) => entries.filter((e) => e.ruleId === `hon__${client.id}` && payableUntil(e.dueDate) < today).sort((a, b) => b.dueDate.localeCompare(a.dueDate))[back]?.id;
  const [late, half, told] = [lastDue(studio), lastDue(studio, 1), lastDue(market)];
  const done = entries.flatMap((e): (FinanceEntry | FinanceEntryData)[] => {
    if (e.id.endsWith("_curso")) return [change(e, { kind: "cancelar", reason: "Turma adiada" }, addDays(today, -1)).entry];
    const day = payableUntil(e.dueDate);
    if (day >= today) return [e];
    if (e.id === late) return [change(e, { kind: "cobrar" }, addDays(today, -1)).entry];
    if (e.id === told) return [change(e, { kind: "avisar", paid: true }, addDays(today, -1), JOANA).entry];
    if (e.id !== half) return [change(e, { kind: "baixar", on: day }, day).entry];
    const { entry, rest } = change(e, { kind: "baixar", on: day, amount: 300, method: "pix", rest: "aberto" }, day, ANA, "partner_finance_entry_alfa_restante");
    return [entry, rest!];
  });
  for (const entry of done) {
    const { id, organizationId, ...data } = { ...base, ...entry };
    void organizationId;
    store.add(COLLECTIONS.partnerFinanceEntries, id, data);
  }
}
