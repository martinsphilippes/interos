import "server-only";
/**
 * O que a conciliação bancária (bank-payments.ts) guarda de uma rodada para a outra, em `settings/conciliacao_banco`:
 * - até onde a lista de pagos do banco já foi lida (`since`/`until`): a rodada seguinte continua dali, relendo só os
 *   últimos dias, em vez de pedir de novo tudo desde o boleto em aberto mais antigo;
 * - desde quando a conferência falha e o último motivo (`failingSince`/`lastError`): com 24 h de falha, o gestor do
 *   Financeiro e os administradores recebem um aviso, um só por falha.
 * O estado é de um provedor: trocado o provedor de cobrança, tudo recomeça.
 */
import { createIfAbsent, getById, list, update } from "@/server/db";
import { notify } from "@/server/notifications";
import { getDepartmentManager } from "@/server/workflow/service";
import type { PaymentsCoverage } from "@/domain/bank-payment";
import { COLLECTIONS, type Settings, type User } from "@/domain/types";
import { formatDateTime } from "@/lib/format";

const SETTING_KEY = "conciliacao_banco";
const SETTING_ID = `setting_${SETTING_KEY}`;
/** Falha que dura menos que isso se resolve sozinha na rodada seguinte: não vira aviso. */
const NOTICE_AFTER_MS = 24 * 3_600_000;

export interface BankPaymentsState {
  /** Período da lista de pagos já lido por inteiro (null = nunca lido). */
  coverage: PaymentsCoverage | null;
  /** Instante (ISO) da primeira falha seguida; null = a última conferência terminou bem. */
  failingSince: string | null;
  lastError: string | null;
}

const EMPTY: BankPaymentsState = { coverage: null, failingSince: null, lastError: null };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

export async function readBankPaymentsState(provider: string): Promise<BankPaymentsState> {
  const value = (await getById<Settings>(COLLECTIONS.settings, SETTING_ID))?.value;
  if (!value || value.provider !== provider) return EMPTY;
  const since = text(value.since);
  const until = text(value.until);
  return {
    coverage: since && until && DAY.test(since) && DAY.test(until) ? { since, until } : null,
    failingSince: text(value.failingSince),
    lastError: text(value.lastError),
  };
}

/** Grava o estado inteiro. Duas rodadas ao mesmo tempo: a marca que fica pode ser a mais antiga — só relê mais dias. */
export async function saveBankPaymentsState(provider: string, state: BankPaymentsState): Promise<void> {
  const value = { provider, since: state.coverage?.since ?? null, until: state.coverage?.until ?? null, failingSince: state.failingSince, lastError: state.lastError };
  const { created } = await createIfAbsent<Settings>(COLLECTIONS.settings, SETTING_ID, { key: SETTING_KEY, value, description: "Conciliação bancária: até onde a lista de pagos do banco foi lida e desde quando a conferência falha." });
  if (!created) await update<Settings>(COLLECTIONS.settings, SETTING_ID, { value });
}

/** Esquece até onde a lista foi lida: a próxima rodada relê desde a emissão do boleto em aberto mais antigo. */
export async function forgetPaidListCoverage(provider: string): Promise<void> {
  const state = await readBankPaymentsState(provider);
  if (state.coverage) await saveBankPaymentsState(provider, { ...state, coverage: null });
}

/** A conferência falhou: guarda o motivo e desde quando; devolve o estado novo. */
export async function saveBankPaymentsFailure(provider: string, state: BankPaymentsState, error: string, now: Date): Promise<BankPaymentsState> {
  const next: BankPaymentsState = { ...state, failingSince: state.failingSince ?? now.toISOString(), lastError: error };
  if (next.failingSince !== state.failingSince || next.lastError !== state.lastError) await saveBankPaymentsState(provider, next);
  return next;
}

/**
 * Aviso de conferência falhando há 24 h ou mais, ao gestor do Financeiro e aos administradores: um por falha (a chave é
 * o começo dela). `effect` diz o que acontece com as baixas enquanto isso.
 */
export async function notifyBankPaymentsFailure(state: BankPaymentsState, effect: string, now: Date): Promise<void> {
  if (!state.failingSince || now.getTime() - Date.parse(state.failingSince) < NOTICE_AFTER_MS) return;
  const [manager, admins] = await Promise.all([getDepartmentManager("financeiro"), list<User>(COLLECTIONS.users, { where: [["role", "==", "admin"]] })]);
  await notify({
    userIds: [manager?.id ?? "", ...admins.filter((u) => u.active !== false).map((u) => u.id)],
    kind: "critica",
    title: "A baixa automática dos boletos falha há mais de 24 horas",
    body: `A conferência dos boletos pagos no banco falha desde ${formatDateTime(state.failingSince)}. Motivo: ${state.lastError}. ${effect}`,
    href: "/financeiro/cobrancas",
    key: `${SETTING_KEY}_falha_${state.failingSince}`,
  });
}
