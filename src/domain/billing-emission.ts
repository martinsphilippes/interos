/**
 * Emissão do boleto no banco a partir da cobrança já gravada (Bradesco 2b-2c). Regras puras, sem banco de dados:
 *
 * - Com o provedor de cobrança conectado, a cobrança nasce "emissao_agendada": nada vai ao banco na geração. O boleto
 *   é registrado N dias antes do vencimento (padrão 20 — decisão do titular em 09/12/2026, para o 1º lembrete da régua,
 *   15 dias antes, já levar o boleto), pela varredura `emissao_boletos` ou pelo botão «Emitir no banco».
 * - Uma emissão por vez: a cobrança é reservada (`emissionClaimedAt`) antes da chamada ao banco. Reserva com mais de
 *   5 minutos é de uma tentativa que morreu no meio — pode ter registrado o boleto —, então vira "em dúvida".
 * - Em dúvida (`emissionUncertain`): nada é reenviado até alguém conferir no Net Empresa; outra tentativa pode cobrar
 *   o cliente em dobro.
 * - Recusa do banco (nada registrado): fica `emissionError`; a varredura tenta de novo no dia seguinte.
 * - Boleto a conferir (`emissionProblems`, 2b-2c-2d-2): registrado, mas com diferenças — não vai ao cliente até alguém
 *   «Conferir de novo» (passou → liberado) ou «Baixar no banco» (a cobrança espera «Emitir no banco», decisão D-c). Na
 *   cobrança cancelada ou paga no meio da emissão, o boleto fica "a baixar" até a baixa no banco.
 * - Boleto baixado pelo banco (2b-2d-3): o prazo para pagar terminou (ou houve outra baixa) — o boleto sai da cobrança
 *   em aberto, que espera um boleto novo (D-c), e fica no histórico `writtenOffBoletos`.
 */
import type { Billing, BillingWrittenOffBoleto } from "./types";
import { addDaysKey } from "./readjustment";

/** Dias antes do vencimento em que o boleto vai ao banco (decisão do titular, 09/12/2026). */
export const DEFAULT_EMISSION_LEAD_DAYS = 20;
export const MIN_EMISSION_LEAD_DAYS = 1;
export const MAX_EMISSION_LEAD_DAYS = 60;
/** Uma tentativa leva no máximo ~35 s (token + registro); reserva mais velha que isto é de tentativa que morreu. */
export const EMISSION_LEASE_MS = 5 * 60_000;

/** Prazo válido (inteiro de 1 a 60); qualquer outra coisa volta ao padrão de 20 dias. */
export function normalizeEmissionLeadDays(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isInteger(n) && n >= MIN_EMISSION_LEAD_DAYS && n <= MAX_EMISSION_LEAD_DAYS ? n : DEFAULT_EMISSION_LEAD_DAYS;
}

/** A cobrança já tem boleto/PIX (registrado à mão ou devolvido pelo provedor) ou id no provedor. */
export function billingHasBoleto(b: Partial<Pick<Billing, "boleto" | "pix" | "paymentUrl" | "externalId">>): boolean {
  return Boolean(b.boleto?.linhaDigitavel || b.boleto?.nossoNumero || b.boleto?.pdfUrl || b.boleto?.codigoBarras || b.pix?.copiaECola || b.paymentUrl || b.externalId);
}

/**
 * O boleto da cobrança já está (ou pode estar) com o cliente: já tem boleto, a emissão ficou em dúvida (o banco pode ter
 * registrado) ou há uma emissão em andamento agora. O aditivo de módulo do ERP não mexe nela (etapa 2c, decisão 3 de
 * 30/12/2026): a mudança entra na mensalidade seguinte e o cliente nunca recebe dois boletos nem fica com um cancelado.
 */
export function boletoAlreadyIssued(b: Partial<Pick<Billing, "boleto" | "pix" | "paymentUrl" | "externalId" | "emissionUncertain" | "emissionClaimedAt">>, nowMs: number): boolean {
  return billingHasBoleto(b) || b.emissionUncertain === true || claimIsFresh(b.emissionClaimedAt, nowMs);
}

/** Dia (AAAA-MM-DD) em que o boleto vai ao banco: o vencimento (AAAA-MM-DD) menos N dias. */
export function emissionDateKey(dueKey: string, leadDays: number): string {
  return addDaysKey(dueKey, -leadDays);
}

/** A reserva ainda é de uma tentativa em andamento? */
export function claimIsFresh(claimedAt: string | undefined, nowMs: number): boolean {
  if (!claimedAt) return false;
  const at = Date.parse(claimedAt);
  return Number.isFinite(at) && nowMs - at < EMISSION_LEASE_MS;
}

/** Reserva velha: a tentativa morreu no meio e pode ter registrado o boleto. */
export function claimIsStale(claimedAt: string | undefined, nowMs: number): boolean {
  return Boolean(claimedAt) && !claimIsFresh(claimedAt, nowMs);
}

export type EmissionMode = "automatica" | "manual";

export type EmissionView = Pick<Billing, "status" | "amount"> &
  Partial<Pick<Billing, "chargeStatus" | "boleto" | "pix" | "paymentUrl" | "externalId" | "emissionClaimedAt" | "emissionUncertain">>;

export const EMISSION_IN_PROGRESS = "O boleto desta cobrança está sendo registrado no banco agora: aguarde um instante e recarregue a tela";
export const EMISSION_UNCERTAIN =
  "A emissão anterior ficou em dúvida: confira no Net Empresa se o boleto existe. Se existir, use «Achei o boleto no banco» e informe o nosso número; se não existir, use «Liberar nova emissão»";
export const EMISSION_NEEDS_CHECK = "Confirme que conferiu no Net Empresa que não há boleto desta cobrança: ele pode ter sido emitido à mão";

/**
 * «Emitir no banco» numa cobrança fora da emissão agendada (a antiga "aguardando emissão manual") exige confirmar no
 * Net Empresa que não há boleto: ele pode ter sido emitido à mão sem registro no INTEROS (boleto em dobro).
 */
export function manualEmissionNeedsCheck(b: Partial<Pick<Billing, "chargeStatus">>): boolean {
  return b.chargeStatus !== "emissao_agendada";
}

/**
 * Por que NÃO emitir agora (null = pode). `dueKey` e `today` em AAAA-MM-DD. A emissão automática só pega cobranças
 * "emissao_agendada"; a manual também aceita as antigas "aguardando emissão manual", com a confirmação de que não há
 * boleto no Net Empresa (`confirmedNoBoleto`). Reserva velha cai em "em andamento" aqui: quem reserva (o servidor) a
 * transforma em dúvida antes de chegar a esta regra.
 */
export function emissionBlocker(b: EmissionView, opts: { today: string; dueKey: string; nowMs: number; mode: EmissionMode; confirmedNoBoleto?: boolean }): string | null {
  if (b.status === "paga") return "Cobrança paga: não precisa de boleto";
  if (b.status === "cancelada") return "Cobrança cancelada: não recebe boleto";
  if (billingHasBoleto(b)) return "Esta cobrança já tem boleto";
  if (b.emissionUncertain) return EMISSION_UNCERTAIN;
  if (b.emissionClaimedAt) return EMISSION_IN_PROGRESS;
  if (!(b.amount > 0)) return "Cobrança sem valor: não há boleto a emitir";
  if (opts.dueKey < opts.today) return "O vencimento já passou: o banco não registra boleto vencido";
  if (opts.mode === "automatica" && b.chargeStatus !== "emissao_agendada") return "Cobrança fora da emissão automática";
  if (opts.mode === "manual" && b.chargeStatus !== undefined && b.chargeStatus !== "emissao_agendada" && b.chargeStatus !== "aguardando_emissao_manual") {
    return "Esta cobrança não está aguardando boleto";
  }
  if (opts.mode === "manual" && manualEmissionNeedsCheck(b) && !opts.confirmedNoBoleto) return EMISSION_NEEDS_CHECK;
  return null;
}

/**
 * O que impede o banco de registrar o boleto de uma cobrança, separado por onde se corrige: na própria cobrança
 * (vencimento, valor…) ou no cadastro do cliente (só o NOME dos campos que faltam, nunca o conteúdo).
 */
export interface ChargeCheck {
  billing: string[];
  clientMissing: string[];
}

/** As mesmas faltas em frases, para a prévia do lote e a recusa da emissão (vazio = nada impede). */
export function chargeCheckProblems(check: ChargeCheck): string[] {
  return check.clientMissing.length > 0 ? [...check.billing, `Cadastro do cliente incompleto para o boleto: falta ${check.clientMissing.join(", ")}`] : check.billing;
}

export type ScheduleView = EmissionView & Partial<Pick<Billing, "emissionError" | "writtenOffBoletos">>;

/**
 * Por que a cobrança NÃO pode voltar para a emissão automática agora (null = pode). Só a cobrança em aberto,
 * "aguardando emissão manual", sem boleto, sem recusa ou baixa do banco pendente e que vence depois de amanhã; exige
 * confirmar no Net Empresa que não há boleto dela (pode ter sido emitido à mão). Volta para "emissao_agendada": o boleto
 * vai ao banco N dias antes do vencimento (ou na próxima rodada, se já estiver nesse prazo) e aparece no portal do
 * cliente.
 */
export function scheduleBlocker(b: ScheduleView, opts: { today: string; dueKey: string; confirmedNoBoleto?: boolean }): string | null {
  if (b.status === "paga") return "Cobrança paga: não precisa de boleto";
  if (b.status === "cancelada") return "Cobrança cancelada: não recebe boleto";
  if (billingHasBoleto(b)) return "Esta cobrança já tem boleto";
  if (b.emissionUncertain) return EMISSION_UNCERTAIN;
  if (b.emissionClaimedAt) return EMISSION_IN_PROGRESS;
  if (b.chargeStatus === "emissao_agendada") return "Esta cobrança já está na emissão automática";
  if (b.chargeStatus !== undefined && b.chargeStatus !== "aguardando_emissao_manual") return "Esta cobrança não está aguardando boleto";
  if (!(b.amount > 0)) return "Cobrança sem valor: não há boleto a emitir";
  // O banco só registra boleto que vence DEPOIS do dia da emissão, e a próxima rodada pode ser só amanhã.
  if (opts.dueKey <= opts.today) return "O vencimento é hoje ou já passou: o banco não registra boleto para vencer no mesmo dia";
  if (opts.dueKey <= addDaysKey(opts.today, 1)) return "Vence amanhã: use «Emitir no banco» agora (a próxima rodada da rotina pode ser só amanhã, e o banco não registra boleto que vence no mesmo dia)";
  // Recusa e baixa pelo banco pedem uma decisão de alguém antes de um boleto novo (2b-2d-3): «Emitir no banco».
  if (b.emissionError) return "O banco recusou a última emissão: corrija o motivo e use «Emitir no banco»";
  if (writtenOffBoleto(b)) return "O banco baixou o boleto desta cobrança: combine com o cliente e use «Emitir no banco»";
  if (!opts.confirmedNoBoleto) return EMISSION_NEEDS_CHECK;
  return null;
}

/** Máximo de cobranças ou contratos numa ação em lote (acima disso, outro lote). */
export const BULK_LIMIT = 100;

/**
 * A cobrança pode ser marcada para «Emitir no banco» em lote? Só pela situação dela (a tela não tem relógio:
 * `daysToDue` vem do servidor); cadastro do cliente e contrato de cobrança são conferidos na prévia do lote.
 */
export function bulkEmissionCandidate(b: EmissionView, daysToDue: number): boolean {
  return (b.status === "aberta" || b.status === "vencida") && emissionBlocker(b, { today: "1", dueKey: daysToDue < 0 ? "0" : "1", nowMs: 0, mode: "manual", confirmedNoBoleto: true }) === null;
}

/** A cobrança marcada pode «Voltar para a emissão automática» em lote? Como `bulkEmissionCandidate`: a prévia confere o resto. */
export function bulkScheduleCandidate(b: ScheduleView, daysToDue: number): boolean {
  const today = "2000-01-01"; // só a distância até o vencimento conta
  return scheduleBlocker(b, { today, dueKey: addDaysKey(today, daysToDue), confirmedNoBoleto: true }) === null;
}

/**
 * Situação da emissão no banco (para o badge). null = nada a acrescentar ao estado do boleto. "a_baixar": a cobrança
 * foi cancelada ou paga enquanto o boleto era registrado e ele continua vivo no banco (o cliente pode pagá-lo).
 */
export type BankEmissionState = "agendada" | "emitindo" | "recusada" | "em_duvida" | "a_conferir" | "a_baixar" | "baixado_pelo_banco";

export const BANK_EMISSION_LABELS: Record<BankEmissionState, string> = {
  agendada: "Boleto agendado",
  emitindo: "Emitindo no banco",
  recusada: "Banco recusou",
  em_duvida: "Emissão em dúvida",
  a_conferir: "Boleto a conferir",
  a_baixar: "Boleto a baixar",
  baixado_pelo_banco: "Boleto baixado pelo banco",
};

export type BankEmissionView = Pick<Billing, "status"> &
  Partial<Pick<Billing, "chargeStatus" | "boleto" | "pix" | "paymentUrl" | "externalId" | "emissionClaimedAt" | "emissionError" | "emissionUncertain" | "emissionProblems" | "writtenOffBoletos">>;

/**
 * Sem `nowMs` (tela: sem relógio na renderização), toda reserva conta como "emitindo" — reserva velha vira dúvida na
 * próxima tentativa ou na varredura horária. "baixado_pelo_banco": a cobrança em aberto ficou sem boleto porque o banco
 * baixou o dela (2b-2d-3) e ainda não recebeu outro.
 */
export function bankEmissionState(b: BankEmissionView, nowMs?: number): BankEmissionState | null {
  if (b.status === "paga" || b.status === "cancelada") return b.externalId && b.emissionProblems && b.emissionProblems.length > 0 ? "a_baixar" : null;
  if (b.emissionUncertain) return "em_duvida";
  if (b.emissionProblems && b.emissionProblems.length > 0) return "a_conferir";
  if (billingHasBoleto(b)) return null;
  if (b.emissionClaimedAt) return nowMs === undefined || claimIsFresh(b.emissionClaimedAt, nowMs) ? "emitindo" : "em_duvida";
  if (b.emissionError) return "recusada";
  if (b.chargeStatus === "emissao_agendada") return "agendada";
  if (writtenOffBoleto(b)) return "baixado_pelo_banco";
  return null;
}

/**
 * O boleto que o banco baixou, quando a cobrança ficou sem boleto por isso (2b-2d-3) — para o portal explicar a 2ª via
 * e a tela do Financeiro mostrar o motivo. Com outro boleto na cobrança, undefined.
 */
export function writtenOffBoleto(b: Partial<Pick<Billing, "boleto" | "pix" | "paymentUrl" | "externalId" | "writtenOffBoletos">>): BillingWrittenOffBoleto | undefined {
  if (billingHasBoleto(b)) return undefined;
  return b.writtenOffBoletos?.at(-1);
}

/**
 * A conciliação consulta o boleto da cobrança vencida para saber se o banco o baixou (2b-2d-3) enquanto a data-limite
 * para pagamento não é conhecida ou depois que ela passou; antes do vencimento, a lista de pagos basta. Datas em
 * AAAA-MM-DD.
 */
export function needsWriteOffCheck(input: { dueKey: string; paymentDeadline?: string }, today: string): boolean {
  if (input.dueKey >= today) return false;
  return !input.paymentDeadline || input.paymentDeadline < today;
}

/**
 * A varredura tenta de novo uma recusa só no dia seguinte (o motivo costuma pedir correção de cadastro; o botão
 * «Emitir no banco» tenta na hora depois de corrigir).
 */
export function retryDue(b: Partial<Pick<Billing, "emissionError" | "emissionErrorAt">>, today: string, dateKeyOf: (iso: string) => string): boolean {
  if (!b.emissionError || !b.emissionErrorAt) return true;
  return dateKeyOf(b.emissionErrorAt) < today;
}

/** Chave curta e estável de um texto (aviso único por mensagem de erro). */
export function messageKey(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
