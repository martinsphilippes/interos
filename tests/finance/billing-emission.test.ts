/**
 * Regras puras da emissão do boleto no banco (Bradesco 2b-2c): prazo de 20 dias, janela, reserva (uma emissão por
 * vez), o que impede emitir e a situação mostrada no badge; boleto baixado pelo banco (2b-2d-3): quando consultar e o
 * histórico.
 */
import { describe, expect, it } from "vitest";
import {
  bankEmissionState,
  billingHasBoleto,
  boletoAlreadyIssued,
  claimIsFresh,
  claimIsStale,
  DEFAULT_EMISSION_LEAD_DAYS,
  EMISSION_IN_PROGRESS,
  EMISSION_LEASE_MS,
  EMISSION_NEEDS_CHECK,
  EMISSION_UNCERTAIN,
  emissionBlocker,
  emissionDateKey,
  manualEmissionNeedsCheck,
  messageKey,
  needsWriteOffCheck,
  normalizeEmissionLeadDays,
  retryDue,
  scheduleBlocker,
  writtenOffBoleto,
  type EmissionView,
  type ScheduleView,
} from "@/domain/billing-emission";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const open = (patch: Partial<EmissionView> = {}): EmissionView => ({ status: "aberta", amount: 290, chargeStatus: "emissao_agendada", ...patch });
const opts = (patch: Partial<{ today: string; dueKey: string; mode: "automatica" | "manual"; confirmedNoBoleto: boolean }> = {}) => ({ today: "2026-12-10", dueKey: "2026-12-30", nowMs: NOW, mode: "automatica" as const, ...patch });

describe("prazo e janela", () => {
  it("20 dias antes do vencimento é o padrão (decisão do titular em 09/12/2026)", () => {
    expect(DEFAULT_EMISSION_LEAD_DAYS).toBe(20);
    expect(emissionDateKey("2026-12-30", 20)).toBe("2026-12-10");
    expect(emissionDateKey("2027-03-01", 20)).toBe("2027-02-09");
    expect(emissionDateKey("2027-01-05", 20)).toBe("2026-12-16");
  });

  it("prazo inválido volta ao padrão", () => {
    expect(normalizeEmissionLeadDays(25)).toBe(25);
    expect(normalizeEmissionLeadDays("30")).toBe(30);
    for (const bad of [0, 61, 2.5, -3, "", "abc", null, undefined, NaN]) expect(normalizeEmissionLeadDays(bad)).toBe(20);
  });
});

describe("reserva (uma emissão por vez)", () => {
  it("fresca até 5 minutos; depois é de uma tentativa que morreu", () => {
    expect(claimIsFresh(iso(NOW - 1000), NOW)).toBe(true);
    expect(claimIsFresh(iso(NOW - EMISSION_LEASE_MS + 1), NOW)).toBe(true);
    expect(claimIsFresh(iso(NOW - EMISSION_LEASE_MS), NOW)).toBe(false);
    expect(claimIsStale(iso(NOW - EMISSION_LEASE_MS - 1), NOW)).toBe(true);
    expect(claimIsStale(undefined, NOW)).toBe(false);
    expect(claimIsFresh(undefined, NOW)).toBe(false);
  });
});

describe("o que impede emitir", () => {
  it("agendada, em aberto e na data: pode", () => {
    expect(emissionBlocker(open(), opts())).toBeNull();
    // Vence hoje: ainda pode (o banco recusa vencimento no passado, não o de hoje).
    expect(emissionBlocker(open(), opts({ dueKey: "2026-12-10" }))).toBeNull();
  });

  it("paga, cancelada, já com boleto, sem valor, vencida", () => {
    expect(emissionBlocker(open({ status: "paga" }), opts())).toMatch(/paga/);
    expect(emissionBlocker(open({ status: "cancelada" }), opts())).toMatch(/cancelada/);
    expect(emissionBlocker(open({ externalId: "12345678901" }), opts())).toBe("Esta cobrança já tem boleto");
    expect(emissionBlocker(open({ boleto: { linhaDigitavel: "2379..." } }), opts())).toBe("Esta cobrança já tem boleto");
    expect(emissionBlocker(open({ amount: 0 }), opts())).toMatch(/sem valor/);
    expect(emissionBlocker(open(), opts({ dueKey: "2026-12-09" }))).toMatch(/vencimento já passou/);
  });

  it("dúvida e emissão em andamento travam (nunca boleto em dobro)", () => {
    expect(emissionBlocker(open({ emissionUncertain: true }), opts())).toBe(EMISSION_UNCERTAIN);
    expect(emissionBlocker(open({ emissionClaimedAt: iso(NOW - 1000) }), opts())).toBe(EMISSION_IN_PROGRESS);
  });

  it("automática só pega agendadas; manual também as antigas de emissão manual, com o Net Empresa conferido", () => {
    const manual = open({ chargeStatus: "aguardando_emissao_manual" });
    expect(emissionBlocker(manual, opts())).toBe("Cobrança fora da emissão automática");
    expect(emissionBlocker(manual, opts({ mode: "manual", confirmedNoBoleto: true }))).toBeNull();
    expect(emissionBlocker(open({ chargeStatus: undefined }), opts({ mode: "manual", confirmedNoBoleto: true }))).toBeNull();
    expect(emissionBlocker(open({ chargeStatus: "desconhecido" }), opts({ mode: "manual", confirmedNoBoleto: true }))).toBe("Esta cobrança não está aguardando boleto");
  });

  it("antiga de emissão manual sem a confirmação: recusa (o boleto pode ter sido emitido à mão); agendada não precisa", () => {
    expect(emissionBlocker(open({ chargeStatus: "aguardando_emissao_manual" }), opts({ mode: "manual" }))).toBe(EMISSION_NEEDS_CHECK);
    expect(emissionBlocker(open({ chargeStatus: undefined }), opts({ mode: "manual" }))).toBe(EMISSION_NEEDS_CHECK);
    expect(emissionBlocker(open(), opts({ mode: "manual" }))).toBeNull();
    expect(manualEmissionNeedsCheck({ chargeStatus: "emissao_agendada" })).toBe(false);
    expect(manualEmissionNeedsCheck({ chargeStatus: "aguardando_emissao_manual" })).toBe(true);
    expect(manualEmissionNeedsCheck({})).toBe(true);
  });
});

describe("situação no badge", () => {
  it("agendada, emitindo, recusada, em dúvida, a conferir", () => {
    expect(bankEmissionState(open(), NOW)).toBe("agendada");
    expect(bankEmissionState(open({ emissionClaimedAt: iso(NOW - 1000) }), NOW)).toBe("emitindo");
    expect(bankEmissionState(open({ emissionClaimedAt: iso(NOW - EMISSION_LEASE_MS - 1) }), NOW)).toBe("em_duvida");
    // Na tela (sem relógio), toda reserva é "emitindo": a velha vira dúvida na próxima tentativa ou na varredura.
    expect(bankEmissionState(open({ emissionClaimedAt: iso(NOW - EMISSION_LEASE_MS - 1) }))).toBe("emitindo");
    expect(bankEmissionState({ ...open(), emissionError: "CEP inválido" }, NOW)).toBe("recusada");
    expect(bankEmissionState(open({ emissionUncertain: true }), NOW)).toBe("em_duvida");
    expect(bankEmissionState({ ...open({ externalId: "12345678901", chargeStatus: "desconhecido" }), emissionProblems: ["valor diferente"] }, NOW)).toBe("a_conferir");
  });

  it("com boleto, paga, cancelada ou fora da emissão no banco: nada a acrescentar", () => {
    expect(bankEmissionState(open({ externalId: "12345678901", chargeStatus: "pendente" }), NOW)).toBeNull();
    expect(bankEmissionState(open({ status: "paga" }), NOW)).toBeNull();
    expect(bankEmissionState(open({ status: "cancelada", emissionUncertain: true }), NOW)).toBeNull();
    expect(bankEmissionState(open({ chargeStatus: "aguardando_emissao_manual" }), NOW)).toBeNull();
  });

  it("a baixar (2b-2c-2d-2): cancelada ou paga no meio da emissão, com o boleto vivo no banco", () => {
    const leftover = { externalId: "12345678901", emissionProblems: ["A cobrança foi cancelada enquanto o boleto era registrado no banco"] };
    expect(bankEmissionState({ ...open({ status: "cancelada" }), ...leftover }, NOW)).toBe("a_baixar");
    expect(bankEmissionState({ ...open({ status: "paga", chargeStatus: "pago" }), ...leftover }, NOW)).toBe("a_baixar");
    // Sem o nosso número (nada registrado) ou já baixado (sem a marca): nada a acrescentar.
    expect(bankEmissionState({ ...open({ status: "cancelada" }), emissionProblems: leftover.emissionProblems }, NOW)).toBeNull();
    expect(bankEmissionState(open({ status: "cancelada", externalId: "12345678901" }), NOW)).toBeNull();
  });

  it("baixado pelo banco (2b-2d-3): a cobrança em aberto ficou sem boleto porque o banco baixou o dela", () => {
    const writtenOffBoletos = [
      { provider: "bradesco", externalId: "00970021236", bankStatus: "BAIXADO CONFORME SEU PEDIDO", removedAt: "2026-11-01T09:00:00.000Z" },
      { provider: "bradesco", externalId: "00970021300", bankStatus: "BAIXADO POR DECURSO DE PRAZO", paymentDeadline: "2026-12-05", removedAt: "2026-12-06T09:00:00.000Z" },
    ];
    const dropped = open({ status: "vencida", chargeStatus: "aguardando_emissao_manual", writtenOffBoletos } as Partial<EmissionView>);
    expect(bankEmissionState(dropped, NOW)).toBe("baixado_pelo_banco");
    // O mais recente explica a falta do boleto.
    expect(writtenOffBoleto({ writtenOffBoletos })).toEqual(writtenOffBoletos[1]);
    // Com outro boleto na cobrança (ou emitindo, recusado, agendado de novo), o que vale é a situação de agora.
    expect(bankEmissionState({ ...dropped, externalId: "00970021400", chargeStatus: "pendente" }, NOW)).toBeNull();
    expect(writtenOffBoleto({ writtenOffBoletos, boleto: { linhaDigitavel: "23790.00000 00000.000000 00000.000000 0 00000000000000" } })).toBeUndefined();
    expect(bankEmissionState({ ...dropped, emissionClaimedAt: iso(NOW - 1000) }, NOW)).toBe("emitindo");
    expect(bankEmissionState({ ...dropped, emissionError: "CEP inválido" }, NOW)).toBe("recusada");
    expect(bankEmissionState({ ...dropped, chargeStatus: "emissao_agendada" }, NOW)).toBe("agendada");
    // Paga ou cancelada depois: nada a acrescentar.
    expect(bankEmissionState({ ...dropped, status: "paga" }, NOW)).toBeNull();
    expect(bankEmissionState({ ...dropped, status: "cancelada" }, NOW)).toBeNull();
  });

  it("quando consultar o boleto vencido (2b-2d-3): sem a data-limite conhecida ou depois dela; antes do vencimento, nunca", () => {
    const today = "2026-12-10";
    expect(needsWriteOffCheck({ dueKey: "2026-12-10" }, today)).toBe(false);
    expect(needsWriteOffCheck({ dueKey: "2026-12-20", paymentDeadline: "2026-12-01" }, today)).toBe(false);
    expect(needsWriteOffCheck({ dueKey: "2026-12-09" }, today)).toBe(true);
    expect(needsWriteOffCheck({ dueKey: "2026-12-01", paymentDeadline: "2026-12-30" }, today)).toBe(false);
    expect(needsWriteOffCheck({ dueKey: "2026-12-01", paymentDeadline: "2026-12-10" }, today)).toBe(false);
    expect(needsWriteOffCheck({ dueKey: "2026-12-01", paymentDeadline: "2026-12-09" }, today)).toBe(true);
  });

  it("boleto: qualquer dado do boleto/PIX ou id no provedor", () => {
    expect(billingHasBoleto({})).toBe(false);
    expect(billingHasBoleto({ boleto: { banco: "Bradesco" } })).toBe(false);
    expect(billingHasBoleto({ boleto: { nossoNumero: "1" } })).toBe(true);
    expect(billingHasBoleto({ pix: { copiaECola: "000201" } })).toBe(true);
    expect(billingHasBoleto({ paymentUrl: "https://x" })).toBe(true);
    expect(billingHasBoleto({ externalId: "1" })).toBe(true);
  });
});

describe("nova tentativa depois de recusa", () => {
  const key = (v: string) => v.slice(0, 10);
  it("a varredura tenta de novo só no dia seguinte", () => {
    expect(retryDue({}, "2026-12-10", key)).toBe(true);
    expect(retryDue({ emissionError: "CEP inválido", emissionErrorAt: "2026-12-10T08:00:00.000Z" }, "2026-12-10", key)).toBe(false);
    expect(retryDue({ emissionError: "CEP inválido", emissionErrorAt: "2026-12-09T08:00:00.000Z" }, "2026-12-10", key)).toBe(true);
  });

  it("chave de aviso estável por mensagem", () => {
    expect(messageKey("CEP inválido")).toBe(messageKey("CEP inválido"));
    expect(messageKey("CEP inválido")).not.toBe(messageKey("CPF inválido"));
    expect(messageKey("x")).toMatch(/^[0-9a-z]+$/);
  });
});

describe("voltar para a emissão automática (cobrança aguardando emissão manual)", () => {
  const manual = (patch: Partial<EmissionView> = {}) => open({ chargeStatus: "aguardando_emissao_manual", ...patch });
  const ok = { today: "2026-12-29", dueKey: "2027-01-05", confirmedNoBoleto: true };

  it("pode: em aberto, sem boleto, vence depois de amanhã e conferido no Net Empresa", () => {
    expect(scheduleBlocker(manual(), ok)).toBeNull();
    expect(scheduleBlocker(manual(), { ...ok, dueKey: "2026-12-31" })).toBeNull();
    // Cobrança antiga sem situação no provedor também volta.
    expect(scheduleBlocker(manual({ chargeStatus: undefined }), ok)).toBeNull();
  });

  it("exige conferir no Net Empresa que não há boleto", () => {
    expect(scheduleBlocker(manual(), { ...ok, confirmedNoBoleto: false })).toBe(EMISSION_NEEDS_CHECK);
  });

  it("recusa o que não está aguardando boleto ou não pode ir ao banco", () => {
    expect(scheduleBlocker(open(), ok)).toBe("Esta cobrança já está na emissão automática");
    expect(scheduleBlocker(manual({ chargeStatus: "pendente" }), ok)).toBe("Esta cobrança não está aguardando boleto");
    expect(scheduleBlocker(manual({ status: "paga" }), ok)).toBe("Cobrança paga: não precisa de boleto");
    expect(scheduleBlocker(manual({ status: "cancelada" }), ok)).toBe("Cobrança cancelada: não recebe boleto");
    expect(scheduleBlocker(manual({ boleto: { linhaDigitavel: "23790" } as EmissionView["boleto"] }), ok)).toBe("Esta cobrança já tem boleto");
    expect(scheduleBlocker(manual({ emissionUncertain: true }), ok)).toBe(EMISSION_UNCERTAIN);
    expect(scheduleBlocker(manual({ emissionClaimedAt: iso(NOW) }), ok)).toBe(EMISSION_IN_PROGRESS);
    expect(scheduleBlocker(manual({ amount: 0 }), ok)).toBe("Cobrança sem valor: não há boleto a emitir");
  });

  it("vencimento hoje ou amanhã não volta: o banco só registra boleto que vence depois do dia da emissão", () => {
    expect(scheduleBlocker(manual(), { ...ok, dueKey: "2026-12-28" })).toBe("O vencimento é hoje ou já passou: o banco não registra boleto para vencer no mesmo dia");
    expect(scheduleBlocker(manual(), { ...ok, dueKey: "2026-12-29" })).toBe("O vencimento é hoje ou já passou: o banco não registra boleto para vencer no mesmo dia");
    expect(scheduleBlocker(manual(), { ...ok, dueKey: "2026-12-30" })).toMatch(/^Vence amanhã: use «Emitir no banco» agora/);
  });

  it("recusa ou baixa pelo banco pedem «Emitir no banco», não a rotina", () => {
    const refused: ScheduleView = { ...manual(), emissionError: "CPF inválido" };
    expect(scheduleBlocker(refused, ok)).toBe("O banco recusou a última emissão: corrija o motivo e use «Emitir no banco»");
    const writtenOff: ScheduleView = { ...manual(), writtenOffBoletos: [{ provider: "bradesco", externalId: "00970021236", removedAt: "2026-12-20T12:00:00.000Z" }] };
    expect(scheduleBlocker(writtenOff, ok)).toBe("O banco baixou o boleto desta cobrança: combine com o cliente e use «Emitir no banco»");
  });
});

describe("boleto já com o cliente (aditivo do ERP, etapa 2c)", () => {
  it("com boleto, em dúvida ou emitindo agora: a mensalidade fica como está", () => {
    expect(boletoAlreadyIssued({ boleto: { linhaDigitavel: "23790.00000 00000.000000 00000.000000 1 00000000029000" } }, NOW)).toBe(true);
    expect(boletoAlreadyIssued({ externalId: "bradesco:123" }, NOW)).toBe(true);
    expect(boletoAlreadyIssued({ emissionUncertain: true }, NOW)).toBe(true);
    expect(boletoAlreadyIssued({ emissionClaimedAt: iso(NOW - 60_000) }, NOW)).toBe(true);
  });

  it("sem boleto (ou com a reserva velha, que vira dúvida antes): pode ser refeita", () => {
    expect(boletoAlreadyIssued({}, NOW)).toBe(false);
    expect(boletoAlreadyIssued({ emissionUncertain: false, emissionClaimedAt: iso(NOW - EMISSION_LEASE_MS - 1) }, NOW)).toBe(false);
  });
});
