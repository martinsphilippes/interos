/**
 * Panorama das cobranças (novo padrão dos painéis): os números do topo da Cobranças, da Contas a Receber e de Contratos,
 * as abas da lista e a linha do tempo "Quando o dinheiro entra".
 */
import { describe, expect, it } from "vitest";
import { billingPanorama, billingSituation, countByTab, inBillingTab, needsAttention, redactPanorama, type PanoramaBilling } from "@/domain/billing-panorama";

const today = "2026-12-30";
const due = (key: string) => `${key}T12:00:00.000Z`;
let seq = 0;
function bill(over: Partial<PanoramaBilling> & { due: string }): PanoramaBilling {
  const { due: d, ...rest } = over;
  seq += 1;
  return { id: `b${seq}`, status: "aberta", amount: 100, dueDate: due(d), ...rest };
}
const boleto = { nossoNumero: "123", linhaDigitavel: "2379..." } as PanoramaBilling["boleto"];

describe("situação de cada cobrança", () => {
  it("paga, vencida, com boleto, agendada, manual perto e manual longe", () => {
    expect(billingSituation(bill({ due: "2027-01-05", status: "paga" }), today)).toBe("recebido");
    expect(billingSituation(bill({ due: "2026-12-20", status: "vencida", boleto }), today)).toBe("vencido");
    expect(billingSituation(bill({ due: "2027-01-05", boleto }), today)).toBe("no_banco");
    expect(billingSituation(bill({ due: "2027-02-05", chargeStatus: "emissao_agendada" }), today)).toBe("agendado");
    expect(billingSituation(bill({ due: "2027-01-20", chargeStatus: "aguardando_emissao_manual" }), today)).toBe("sem_boleto");
    expect(billingSituation(bill({ due: "2027-04-05", chargeStatus: "aguardando_emissao_manual" }), today)).toBe("a_emitir");
  });

  it("precisa de atenção: sem boleto em até 30 dias, vencida sem boleto e recusa do banco; agendada e com boleto não", () => {
    expect(needsAttention(bill({ due: "2027-01-28", chargeStatus: "aguardando_emissao_manual" }), today)).toBe(true);
    expect(needsAttention(bill({ due: "2027-01-30", chargeStatus: "aguardando_emissao_manual" }), today)).toBe(false);
    expect(needsAttention(bill({ due: "2026-12-10", status: "vencida" }), today)).toBe(true);
    expect(needsAttention(bill({ due: "2027-01-10", emissionError: "CPF inválido" }), today)).toBe(true);
    expect(needsAttention(bill({ due: "2027-01-10", chargeStatus: "emissao_agendada" }), today)).toBe(false);
    expect(needsAttention(bill({ due: "2027-01-05", boleto }), today)).toBe(false);
    expect(needsAttention(bill({ due: "2027-01-05", status: "paga" }), today)).toBe(false);
  });
});

describe("atenção separa as vencidas sem boleto e só lista os próximos vencimentos", () => {
  it("vencida sem boleto conta à parte e a data passada não entra nos próximos vencimentos", () => {
    const p = billingPanorama(
      [bill({ due: "2026-12-10", status: "vencida" }), bill({ due: "2027-01-20", chargeStatus: "aguardando_emissao_manual" }), bill({ due: "2027-01-10", emissionError: "CPF inválido" })],
      { today, leadDays: 20 },
    );
    expect(p.attention).toMatchObject({ count: 3, missing: 1, missingOverdue: 1, bankIssues: 1, dueDates: ["2027-01-10", "2027-01-20"] });
  });
});

describe("abas da lista", () => {
  const list = [
    bill({ due: "2026-12-10", status: "vencida", boleto }),
    bill({ due: "2027-01-05", boleto }),
    bill({ due: "2027-01-29", chargeStatus: "aguardando_emissao_manual" }),
    bill({ due: "2027-01-30", chargeStatus: "emissao_agendada" }),
    bill({ due: "2027-03-05", chargeStatus: "emissao_agendada" }),
    bill({ due: "2027-01-05", status: "paga", paidAt: "2026-12-30T12:30:00.000Z" }),
    bill({ due: "2027-01-05", status: "cancelada" }),
  ];

  it("vence até hoje + 30 (inclusive); programadas depois; o resto pelo status", () => {
    expect(countByTab(list, today)).toEqual({ atencao: 1, vence: 2, programadas: 2, vencidas: 1, pagas: 1, todas: 7 });
    expect(inBillingTab(list[2], "vence", today)).toBe(true);
    expect(inBillingTab(list[3], "programadas", today)).toBe(true);
  });
});

describe("panorama", () => {
  const list = [
    bill({ due: "2026-12-10", status: "vencida", amount: 50, boleto }),
    bill({ due: "2027-01-05", amount: 200, boleto }),
    bill({ due: "2027-01-05", amount: 150, boleto }),
    bill({ due: "2027-01-20", amount: 310, chargeStatus: "aguardando_emissao_manual" }),
    bill({ due: "2027-01-28", amount: 181.5, chargeStatus: "aguardando_emissao_manual" }),
    bill({ due: "2027-01-05", amount: 185, status: "paga", paidAmount: 185, paidAt: "2026-12-30T12:00:00.000Z" }),
    bill({ due: "2027-01-10", amount: 50, status: "paga", paidAt: "2026-11-29T12:00:00.000Z" }),
    bill({ due: "2027-02-05", amount: 175.25, chargeStatus: "emissao_agendada" }),
    bill({ due: "2027-02-10", amount: 100, chargeStatus: "emissao_agendada" }),
    bill({ due: "2027-03-05", amount: 175.25, chargeStatus: "emissao_agendada" }),
    bill({ due: "2027-04-05", amount: 188.4, chargeStatus: "aguardando_emissao_manual" }),
    bill({ due: "2027-05-05", amount: 188.4, chargeStatus: "aguardando_emissao_manual" }),
    bill({ due: "2027-06-05", amount: 188.4, chargeStatus: "aguardando_emissao_manual" }),
    bill({ due: "2027-01-05", amount: 999, status: "cancelada" }),
  ];
  const p = billingPanorama(list, { today, leadDays: 20, monthRows: 3 });

  it("cartões do topo: vencido, vence até, programado e recebido no mês (pela data do pagamento)", () => {
    expect(p.until).toBe("2027-01-29");
    expect(p.overdue).toEqual({ amount: 50, count: 1 });
    expect(p.dueSoon).toEqual({ amount: 841.5, count: 4, withBoleto: 2, scheduled: 0, withoutBoleto: 2 });
    expect(p.scheduled).toEqual({ amount: 1015.7, count: 6, firstMonth: "2027-02", lastMonth: "2027-06" });
    expect(p.received).toEqual({ amount: 185, count: 1, month: "2026-12" });
  });

  it("atenção: as duas sem boleto de janeiro, com as datas", () => {
    expect(p.attention).toEqual({ amount: 491.5, count: 2, dueDates: ["2027-01-20", "2027-01-28"], missing: 2, missingOverdue: 0, bankIssues: 0, toWriteOff: 0 });
  });

  it("linha do tempo: vencidas à parte, meses com linha própria e o resto agrupado", () => {
    expect(p.timeline.map((r) => r.key)).toEqual(["vencidas", "2027-01", "2027-02", "2027-03", "2027-04_2027-06"]);
    const jan = p.timeline[1];
    expect(jan.parts.recebido).toEqual({ amount: 235, count: 2 });
    expect(jan.parts.no_banco).toEqual({ amount: 350, count: 2 });
    expect(jan.parts.sem_boleto).toEqual({ amount: 491.5, count: 2 });
    expect(jan.total).toBe(1076.5);
    const feb = p.timeline[2];
    expect(feb.parts.agendado).toEqual({ amount: 275.25, count: 2 });
    expect(feb.bankFrom).toBe("2027-01-16");
    expect(p.timeline[4]).toMatchObject({ months: ["2027-04", "2027-05", "2027-06"], total: 565.2, count: 3, manual: 3 });
    expect(p.timeline[4].bankFrom).toBeUndefined();
  });

  it("sem banco conectado não há data de ida ao banco", () => {
    const manual = billingPanorama(list, { today, leadDays: null, monthRows: 3 });
    expect(manual.timeline[2].bankFrom).toBeUndefined();
  });

  it("sem valores: as quantias zeram e as quantidades ficam", () => {
    const r = redactPanorama(p);
    expect(r.dueSoon).toMatchObject({ amount: 0, count: 4 });
    expect(r.timeline[1].total).toBe(0);
    expect(r.timeline[1].parts.no_banco).toEqual({ amount: 0, count: 2 });
  });
});

describe("sem a seção Boleto / PIX", () => {
  it("some a atenção, a divisão por boleto e as partes do boleto viram «Em aberto»", async () => {
    const { hideBoletoInfo } = await import("@/domain/billing-panorama");
    const p = hideBoletoInfo(
      billingPanorama(
        [bill({ due: "2027-01-05", amount: 200, boleto }), bill({ due: "2027-01-20", amount: 310, chargeStatus: "aguardando_emissao_manual" }), bill({ due: "2027-02-05", amount: 100, chargeStatus: "emissao_agendada" })],
        { today, leadDays: 20 },
      ),
    );
    expect(p.attention.count).toBe(0);
    expect(p.dueSoon).toMatchObject({ count: 2, withBoleto: 0, scheduled: 0, withoutBoleto: 0 });
    expect(p.timeline[0].parts.aberto).toEqual({ amount: 510, count: 2 });
    expect(p.timeline[0].parts.no_banco.count + p.timeline[0].parts.sem_boleto.count).toBe(0);
    expect(p.timeline[1].bankFrom).toBeUndefined();
  });
});

describe("somas", () => {
  it("atenção soma o valor pago das pagas e ignora as canceladas (boleto a baixar)", () => {
    const toWriteOff = { externalId: "X1", emissionProblems: ["pago enquanto registrava"] };
    const p = billingPanorama(
      [
        bill({ due: "2027-01-05", amount: 100, chargeStatus: "aguardando_emissao_manual" }),
        bill({ due: "2027-01-05", amount: 100, status: "paga", paidAmount: 90, paidAt: "2026-12-29T12:00:00.000Z", ...toWriteOff }),
        bill({ due: "2027-01-05", amount: 999, status: "cancelada", ...toWriteOff }),
      ],
      { today, leadDays: 20 },
    );
    expect(p.attention).toMatchObject({ count: 3, amount: 190, toWriteOff: 2, missing: 1 });
  });
});
