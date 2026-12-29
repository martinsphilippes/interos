import "server-only";
/**
 * O Bradesco como provedor de cobrança do INTEROS (`BillingProvider`, ../billing-provider.ts) — etapa 2b-2c-3 de
 * docs/integracao-bradesco.md. Só boleto (Cobrança com QR Code); o Pix avulso fica fora.
 *
 * Quando é usado: `getBillingProvider()` o devolve quando o catálogo (../status.ts) marca a cobrança como conectada —
 * BRADESCO_AMBIENTE=producao e BRADESCO_COBRANCA_CLIENT_ID/SECRET na Vercel (leitura síncrona, só variáveis). O resto
 * (certificado de produção no cofre e dados do contrato de cobrança) precisa ler o banco de dados: fica em `blocker()`,
 * que a emissão, a varredura e a conciliação consultam ANTES de chamar o banco — faltando algo, recusam com a mensagem
 * ("Falta o certificado de produção…", "Faltam os dados do contrato de cobrança…") e nada sai do INTEROS. O painel do
 * Bradesco mostra a mesma mensagem (item "Emissão do boleto pelas cobranças").
 *
 * Cada operação é a função já testada de ./charge.ts (que também recusa fora de produção ou sem o contrato de
 * cobrança). O Bradesco não envia aviso de pagamento ao INTEROS: a baixa vem da conferência rápida a cada 5 minutos
 * (`getChargeDetail`, src/server/finance/bank-payments.ts) e da conciliação automática (`listPayments`).
 */
import { boletoRequestFromBilling } from "@/domain/bradesco-cobranca";
import { dateKey } from "@/lib/format";
import { DEFAULT_EMISSION_LEAD_DAYS } from "@/domain/billing-emission";
import type { BillingProvider } from "@/server/integrations/billing-provider";
import { cancelBradescoCharge, createBradescoCharge, findBradescoCharge, getBradescoChargeDetail, listBradescoProviderPayments } from "./charge";
import { bradescoBillingReadiness, bradescoEnvironment, getBradescoIntegration } from "./store";

export const bradescoBillingProvider: BillingProvider = {
  // Literal (e não BRADESCO_PROVIDER): o valor é o mesmo e não depende da ordem de carga dos módulos.
  name: "bradesco",
  blocker: (now) => bradescoBillingReadiness(now),
  async chargeProblems(items, now = new Date()) {
    const settings = (await getBradescoIntegration("producao"))?.collection;
    if (!settings) return items.map(() => ({ billing: [], clientMissing: [] })); // sem o contrato de cobrança, `blocker` já para tudo
    const issueDate = dateKey(now);
    return items.map(({ billing, client, contractNumber }) => {
      const r = boletoRequestFromBilling({ billing: { ...billing, dueDate: dateKey(billing.dueDate) }, client, contractNumber, settings, issueDate });
      return r.ok ? { billing: [], clientMissing: [] } : r.check;
    });
  },
  async createCharge(billing, client) {
    // A emissão já conferiu (`blocker`); conferir de novo aqui garante que nada vai ao banco sem certificado ou contrato.
    const missing = await bradescoBillingReadiness();
    if (missing) throw new Error(missing);
    return createBradescoCharge(billing, client);
  },
  async emissionLeadDays() {
    const environment = bradescoEnvironment();
    if (environment !== "producao") return DEFAULT_EMISSION_LEAD_DAYS;
    return (await getBradescoIntegration(environment))?.collection?.emissionLeadDays ?? DEFAULT_EMISSION_LEAD_DAYS;
  },
  async getChargeStatus(billing) {
    return (await getBradescoChargeDetail(billing)).status;
  },
  getChargeDetail: (billing) => getBradescoChargeDetail(billing),
  listPayments: (range, now) => listBradescoProviderPayments(range, now),
  cancelCharge: (billing) => cancelBradescoCharge(billing),
  findCharge: (billing, externalId) => findBradescoCharge(billing, externalId),
  async handleWebhook() {
    return {
      handled: false,
      billingIds: [],
      message: "O Bradesco não envia avisos de pagamento ao INTEROS: a baixa vem da conferência rápida a cada 5 minutos (agendador da Central), da conciliação automática (varredura conciliacao_bancaria) e de «Conferir pagamento no banco».",
      payments: [],
    };
  },
};
