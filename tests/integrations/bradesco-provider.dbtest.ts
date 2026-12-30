/**
 * Bradesco 2b-2c-3 no banco de dados (npm run test:db; docs/integracao-bradesco.md): o Bradesco ligado como provedor
 * de cobrança, com o provedor de verdade (billing-provider, store, bank-emission) e só o registro no banco substituído
 * — nada sai para a rede (o token e o mTLS também são substituídos e contados: têm de ficar em zero).
 * - homologação: modo manual (RN1), a emissão recusa e a varredura é ignorada;
 * - produção sem o certificado: a emissão recusa ("Falta o certificado de produção") sem reservar a cobrança nem chamar
 *   o banco; a varredura não emite (com o motivo) e a conciliação é ignorada com o motivo; o painel mostra o que falta;
 * - produção com o certificado e sem o contrato de cobrança: recusa ("Faltam os dados do contrato de cobrança");
 * - com tudo: a cobrança antiga "aguardando emissão manual" é emitida por «Emitir no banco» (com a confirmação de que
 *   não há boleto no Net Empresa) e a cobrança nova nasce agendada;
 * - lista de Cobranças: o que falta no cadastro de cada cliente (só o nome dos campos), filtros «Falta dado do cliente»
 *   e «Recusado pelo banco» e a ordem por nome quando o vencimento é o mesmo.
 *
 * Isolamento: os documentos `bradesco__homologacao`/`bradesco__producao` que existirem antes são guardados e voltam no
 * fim; as variáveis do Bradesco são restauradas; cliente, contrato, cobranças, eventos e avisos com prefixo próprio.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { BankIntegration } from "@/domain/banking";
import type { Billing, Client, Contract } from "@/domain/types";
import type { BillingProvider, ChargeResult } from "@/server/integrations/billing-provider";
import { asCurrentUser, SEED_USERS } from "../permissions/fixtures";
import { makeCert, makePfx } from "./cert-fixtures";

const fake = vi.hoisted(() => ({ charges: [] as string[], network: 0 }));

// Registro do boleto: o adaptador de verdade decide se chama; aqui o registro devolve um boleto pronto.
vi.mock("@/server/integrations/bradesco/charge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/integrations/bradesco/charge")>()),
  createBradescoCharge: async (b: Billing): Promise<ChargeResult> => {
    fake.charges.push(b.id);
    const nossoNumero = String(20_000_000_000 + fake.charges.length);
    return {
      provider: "bradesco",
      externalId: nossoNumero,
      status: "pendente",
      boleto: { linhaDigitavel: `23793.38128 ${nossoNumero}`, nossoNumero, codigoBarras: `2379${nossoNumero}`, banco: "Bradesco", emitidoEm: new Date().toISOString() },
      pix: { copiaECola: `000201${nossoNumero}` },
    };
  },
}));
// Rede: nenhuma chamada pode sair (token e mTLS contam e falham).
vi.mock("@/server/integrations/bradesco/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/integrations/bradesco/client")>();
  return {
    ...actual,
    requestBradescoToken: async () => {
      fake.network += 1;
      throw new actual.BradescoError("rede desligada no teste", "configuracao");
    },
    mtlsPost: async () => {
      fake.network += 1;
      throw new actual.BradescoError("rede desligada no teste", "configuracao");
    },
  };
});

const { closeDocdb, docdb } = await import("@/server/docdb");
const { create, getById, remove, update } = await import("@/server/db");
const { COLLECTIONS } = await import("@/domain/types");
const { EMISSION_NEEDS_CHECK } = await import("@/domain/billing-emission");
const { addDaysKey } = await import("@/domain/readjustment");
const { getBillingProvider } = await import("@/server/integrations/billing-provider");
const { getBradescoAdminSummary, saveBradescoCertificate, saveBradescoCollectionSettings } = await import("@/server/integrations/bradesco/store");
const { emitBillingAtBank, initialChargeStatus, runBankEmissions } = await import("@/server/finance/bank-emission");
const { reconcileBankPayments } = await import("@/server/finance/bank-payments");
const { dueIso, todayKey } = await import("@/server/finance/billing");
const { previewBulkEmission, previewBulkGeneration } = await import("@/server/finance/bulk");
const { listBillings } = await import("@/server/finance/queries");
const { generateBillings } = await import("@/server/finance/service");
const ADMIN = asCurrentUser(SEED_USERS.find((u) => u.role === "admin")!);

const RUN = `bp${Date.now().toString(36)}`;
const ACTOR = { id: `${RUN}_fin`, name: "Financeiro Teste" };
const CLIENT_ID = `${RUN}_cli`;
const CONTRACT_ID = `${RUN}_ct`;
const IDS = ["bradesco__homologacao", "bradesco__producao"];
const previous = new Map<string, BankIntegration | null>();
const ENV_NAMES = ["BRADESCO_AMBIENTE", "BRADESCO_COBRANCA_CLIENT_ID", "BRADESCO_COBRANCA_CLIENT_SECRET", "BRADESCO_PIX_CLIENT_ID", "BRADESCO_PIX_CLIENT_SECRET"];
const previousEnv = Object.fromEntries(ENV_NAMES.map((n) => [n, process.env[n]]));
const TODAY = todayKey();

// Certificado de produção emitido por uma AC (o autoassinado não serve em produção).
const ca = makeCert({ cn: "AC TESTE INTEROS", ca: true });
const holder = makeCert({ cn: "EMPRESA TESTE LTDA:11222333000181", issuer: ca });

const COLLECTION = {
  beneficiaryDocument: "33.416.079/0001-95",
  beneficiaryName: "Empresa Teste Ltda",
  beneficiaryAddress: "Rua Exemplo, 100, Centro, Juazeiro do Norte/CE, CEP 63010-000",
  agency: "386",
  account: "41000",
  wallet: 9,
  species: 4,
  finePct: 2,
  interestMonthPct: 1,
  chargesFromDays: 1,
  writeOffDays: 0,
};

let seq = 0;
async function billing(patch: Partial<Billing>, dueInDays: number): Promise<Billing> {
  seq += 1;
  const due = addDaysKey(TODAY, dueInDays);
  return create<Billing>(
    COLLECTIONS.billing,
    { clientId: CLIENT_ID, contractId: CONTRACT_ID, type: "mensalidade", competence: due.slice(0, 7), installment: seq, amount: 290, dueDate: dueIso(due), status: "aberta", ...patch } as never,
    `${RUN}_b${seq}`,
  );
}
const load = async (id: string) => (await getById<Billing>(COLLECTIONS.billing, id))!;

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  for (const id of IDS) {
    previous.set(id, await getById<BankIntegration>(COLLECTIONS.bankIntegrations, id));
    if (previous.get(id)) await remove(COLLECTIONS.bankIntegrations, id);
  }
  await create<Client>(COLLECTIONS.clients, { legalName: `Quantso ${RUN} LTDA`, tradeName: `Quantso ${RUN}`, document: "35176948000187", status: "ativo", email: `${RUN}@quantso-teste.com.br`, mrr: 0, tags: [] } as never, CLIENT_ID);
  await create<Contract>(
    COLLECTIONS.contracts,
    { clientId: CLIENT_ID, number: `CT-${RUN}`, version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 290, hardwareTotal: 0, billingDay: 10, recurrence: "mensal", termMonths: 12, signers: [], financialStatus: "aprovado", documentIds: [], createdBy: ACTOR.id } as never,
    CONTRACT_ID,
  );
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.notifications where data->>'entityId' like ${`${RUN}%`}`;
  await sql`delete from interos.events where data->>'clientId' like ${`${CLIENT_ID}%`}`;
  await sql`delete from interos.billing where data->>'clientId' like ${`${CLIENT_ID}%`}`;
  await sql`delete from interos.contracts where data->>'clientId' like ${`${CLIENT_ID}%`}`;
  await sql`delete from interos.clients where id like ${`${CLIENT_ID}%`}`;
  await sql`delete from interos.settings where id = 'setting_conciliacao_banco'`; // a conciliação guarda a falha
  for (const id of IDS) {
    await remove(COLLECTIONS.bankIntegrations, id).catch(() => undefined);
    const doc = previous.get(id);
    if (doc) await create<BankIntegration>(COLLECTIONS.bankIntegrations, Object.fromEntries(Object.entries(doc).filter(([k]) => k !== "id")) as Omit<BankIntegration, "id">, id);
  }
  for (const n of ENV_NAMES) {
    if (previousEnv[n] === undefined) delete process.env[n];
    else process.env[n] = previousEnv[n];
  }
  await closeDocdb();
});

function setEnv(ambiente: string) {
  for (const n of ENV_NAMES) delete process.env[n];
  process.env.BRADESCO_AMBIENTE = ambiente;
  process.env.BRADESCO_COBRANCA_CLIENT_ID = "id-cobranca";
  process.env.BRADESCO_COBRANCA_CLIENT_SECRET = "segredo-cobranca";
}

describe("Bradesco ligado como provedor de cobrança (2b-2c-3)", () => {
  // A cobrança que já existe "aguardando emissão manual", com vencimento em 20 dias (o caso da produção).
  let waiting: Billing;

  it("homologação: modo manual — a emissão recusa e a varredura é ignorada, sem chamar o banco", async () => {
    setEnv("homologacao");
    expect(getBillingProvider().name).toBe("manual");
    expect(initialChargeStatus()).toBe("aguardando_emissao_manual");
    waiting = await billing({ chargeStatus: "aguardando_emissao_manual" }, 20);
    const out = await emitBillingAtBank(waiting.id, ACTOR, { mode: "manual", confirmedNoBoleto: true });
    expect(out).toMatchObject({ kind: "bloqueado", message: expect.stringContaining("Nenhum provedor de cobrança conectado") });
    expect(await runBankEmissions()).toMatchObject({ skipped: true });
    expect(fake.charges).toEqual([]);
  });

  it("produção sem o certificado: recusa clara, sem reservar a cobrança nem chamar o banco; o painel mostra o que falta", async () => {
    setEnv("producao");
    expect(getBillingProvider().name).toBe("bradesco");
    const out = await emitBillingAtBank(waiting.id, ACTOR, { mode: "manual", confirmedNoBoleto: true });
    expect(out.kind).toBe("bloqueado");
    expect(out.message).toMatch(/^Falta o certificado de produção/);
    // Lote: a prévia diz o mesmo e a tela não deixa emitir.
    expect((await previewBulkEmission(ADMIN, [waiting.id])).notReady).toMatch(/^Falta o certificado de produção/);
    const after = await load(waiting.id);
    expect(after.chargeStatus).toBe("aguardando_emissao_manual");
    expect(after.emissionClaimedAt).toBeUndefined();
    expect(after.emissionError).toBeUndefined();

    // Varredura: a agendada na janela não vai ao banco; fica para a próxima rodada, com o motivo.
    const scheduled = await billing({ chargeStatus: "emissao_agendada" }, 5);
    const sweep = await runBankEmissions();
    expect(sweep.skipped).toBe(false);
    expect(sweep.notReady).toMatch(/^Falta o certificado de produção/);
    expect(sweep.emitted).toBe(0);
    expect((await load(scheduled.id)).emissionError).toBeUndefined();

    // Conciliação: ignorada com o motivo (não pede a lista de pagos ao banco).
    expect(await reconcileBankPayments()).toMatchObject({ skipped: true, reason: expect.stringMatching(/^Falta o certificado de produção/) });

    const summary = await getBradescoAdminSummary();
    expect(summary.readiness.find((i) => i.key === "emissao")).toMatchObject({ status: "pendente", detail: expect.stringContaining("Falta o certificado de produção") });
    expect(fake.charges).toEqual([]);
    expect(fake.network).toBe(0);
  });

  it("produção com o certificado e sem o contrato de cobrança: recusa clara, sem chamar o banco", async () => {
    await saveBradescoCertificate({ kind: "pfx", data: makePfx(holder.key, [holder.cert, ca.cert], "s3nha"), password: "s3nha" }, ACTOR);
    const out = await emitBillingAtBank(waiting.id, ACTOR, { mode: "manual", confirmedNoBoleto: true });
    expect(out.kind).toBe("bloqueado");
    expect(out.message).toMatch(/^Faltam os dados do contrato de cobrança/);
    expect((await getBradescoAdminSummary()).readiness.find((i) => i.key === "emissao")?.detail).toContain("Faltam os dados do contrato de cobrança");
    expect(fake.charges).toEqual([]);
    expect(fake.network).toBe(0);
  });

  it("com tudo: a cobrança 'aguardando emissão manual' é emitida por «Emitir no banco» depois da confirmação; a nova nasce agendada", async () => {
    await saveBradescoCollectionSettings(COLLECTION, ACTOR);
    expect((await getBradescoAdminSummary()).readiness.find((i) => i.key === "emissao")).toMatchObject({ status: "ok", detail: expect.stringContaining("Ligada") });
    expect(initialChargeStatus()).toBe("emissao_agendada");

    // Sem conferir no Net Empresa que não há boleto (pode ter sido emitido à mão): não emite.
    expect(await emitBillingAtBank(waiting.id, ACTOR, { mode: "manual" })).toMatchObject({ kind: "bloqueado", message: EMISSION_NEEDS_CHECK });
    expect(fake.charges).toEqual([]);

    const out = await emitBillingAtBank(waiting.id, ACTOR, { mode: "manual", confirmedNoBoleto: true });
    expect(out.kind).toBe("emitido");
    expect(fake.charges).toEqual([waiting.id]);
    const emitted = await load(waiting.id);
    expect(emitted).toMatchObject({ provider: "bradesco", externalId: "20000000001", chargeStatus: "pendente", boleto: { nossoNumero: "20000000001", banco: "Bradesco" } });
    // Uma vez só: a segunda tentativa recusa (já tem boleto).
    expect(await emitBillingAtBank(waiting.id, ACTOR, { mode: "manual", confirmedNoBoleto: true })).toMatchObject({ kind: "bloqueado", message: "Esta cobrança já tem boleto" });
    expect(fake.charges).toEqual([waiting.id]);
    expect(fake.network).toBe(0);
  });

  it("lote «Emitir no banco»: a prévia separa as prontas das com problema, sem chamar o banco nem gravar", async () => {
    const before = [...fake.charges];
    const near = await billing({ chargeStatus: "emissao_agendada" }, 10);
    const manual = await billing({ chargeStatus: "aguardando_emissao_manual" }, 15);
    const far = await billing({ chargeStatus: "emissao_agendada" }, 60);
    const dueToday = await billing({ chargeStatus: "emissao_agendada" }, 0);
    // Cliente sem endereço: o cadastro não serve para o boleto.
    const noAddress = await previewBulkEmission(ADMIN, [near.id]);
    expect(noAddress.items[0].problem).toMatch(/Cadastro do cliente incompleto para o boleto: falta logradouro, bairro, cidade, UF, CEP/);

    await update<Client>(COLLECTIONS.clients, CLIENT_ID, { address: { street: "Rua Exemplo", number: "100", district: "Centro", city: "Salvador", state: "BA", zip: "40231060" } });
    const p = await previewBulkEmission(ADMIN, [near.id, manual.id, far.id, dueToday.id, waiting.id, "nao_existe"]);
    expect(p.notReady).toBeUndefined();
    const by = new Map(p.items.map((i) => [i.billingId, i]));
    expect(by.get(near.id)).toMatchObject({ needsCheck: false, amount: 290, contractNumber: `CT-${RUN}` });
    expect(by.get(near.id)!.problem).toBeUndefined();
    expect(by.get(near.id)!.scheduledFor).toBeUndefined();
    expect(by.get(manual.id)).toMatchObject({ needsCheck: true });
    expect(by.get(manual.id)!.problem).toBeUndefined();
    // Fora da janela de 20 dias: pronta, mas avisa que a rotina automática emite no dia certo.
    expect(by.get(far.id)).toMatchObject({ scheduledFor: addDaysKey(TODAY, 40) });
    expect(by.get(dueToday.id)!.problem).toMatch(/precisa ser depois de hoje/);
    expect(by.get(waiting.id)!.problem).toBe("Esta cobrança já tem boleto");
    expect(by.get("nao_existe")!.problem).toBe("Cobrança não encontrada");
    expect(fake.charges).toEqual(before);
    expect((await load(near.id)).emissionClaimedAt).toBeUndefined();
  });

  it("lista de Cobranças: aponta o que falta no cadastro, filtra e ordena por nome, numa conferência só e sem chamar o banco", async () => {
    const before = [...fake.charges];
    const address = { street: "Rua Exemplo", number: "100", district: "Centro", city: "Salvador", state: "BA", zip: "40231060" };
    const due = addDaysKey(TODAY, 12);
    // Mesmo vencimento para todos: a ordem sai do nome do cliente (acento e maiúscula não contam).
    const make = async (suffix: string, name: string, patch: Partial<Billing> = {}, over: Partial<Client> = {}) => {
      const clientId = `${CLIENT_ID}_${suffix}`;
      await create<Client>(COLLECTIONS.clients, { legalName: `${name} LTDA`, tradeName: `${name} ${RUN}`, document: "35176948000187", status: "ativo", email: `${suffix}@quantso-teste.com.br`, mrr: 0, tags: [], address, ...over } as never, clientId);
      const b = await billing({ clientId, contractId: CONTRACT_ID, chargeStatus: "aguardando_emissao_manual", dueDate: dueIso(due), ...patch }, 12);
      return b.id;
    };
    const zebra = await make("z", "Zebra");
    const agua = await make("a", "Água", {}, { address: { ...address, street: "", zip: "123" } });
    const abacaxi = await make("b", "abacaxi", { emissionError: "O Bradesco recusou (400): CEP inválido" });
    const paid = await make("p", "Paga", { status: "paga", paidAt: dueIso(TODAY) });
    const mine = (rows: { id: string }[]) => rows.map((r) => r.id).filter((id) => [zebra, agua, abacaxi, paid].includes(id));

    const check = vi.spyOn(getBillingProvider() as Required<BillingProvider>, "chargeProblems");
    const all = await listBillings({}, { bankChecks: true });
    expect(check).toHaveBeenCalledTimes(1);
    expect(check.mock.calls[0][0].map((i) => i.billing.id)).not.toContain(paid);
    expect(mine(all.rows)).toEqual([abacaxi, agua, zebra, paid]);
    expect(all.rows.find((r) => r.id === agua)!.bankCheck).toEqual({ billing: [], clientMissing: ["logradouro", "CEP com 8 dígitos"] });
    for (const id of [zebra, abacaxi, paid]) expect(all.rows.find((r) => r.id === id)!.bankCheck, id).toBeUndefined();

    const incomplete = await listBillings({ boleto: "falta_dado" }, { bankChecks: true });
    expect(mine(incomplete.rows)).toEqual([agua]);
    expect(incomplete.rows.every((r) => r.bankCheck!.clientMissing.length > 0)).toBe(true);
    expect(incomplete.totals.count).toBe(incomplete.rows.length);
    expect(mine((await listBillings({ boleto: "recusado" }, { bankChecks: true })).rows)).toEqual([abacaxi]);

    // Quem não emite boletos: nada é conferido, nada aparece e os dois filtros não valem.
    check.mockClear();
    const plain = await listBillings({ boleto: "falta_dado" });
    expect(check).not.toHaveBeenCalled();
    expect(mine(plain.rows)).toEqual([abacaxi, agua, zebra, paid]);
    expect(plain.rows.some((r) => r.bankCheck)).toBe(false);
    check.mockRestore();
    expect(fake.charges).toEqual(before);
    expect(fake.network).toBe(0);
  });

  it("lote «Gerar cobranças»: a prévia mostra o que a geração cria de verdade; depois de gerado, recusa", async () => {
    const make = (suffix: string, patch: Partial<Contract>) =>
      create<Contract>(
        COLLECTIONS.contracts,
        { clientId: CLIENT_ID, number: `CT-${RUN}-${suffix}`, version: 1, status: "assinado", items: [], setupTotal: 50, monthlyTotal: 100, hardwareTotal: 0, billingDay: 10, recurrence: "mensal", termMonths: 3, signatureEnvelopeId: `${RUN}_env`, signers: [{ id: "s1", name: "Teste", email: "t@teste.com.br", role: "Contratante", status: "assinado" }], financialStatus: "pendente", documentIds: [], createdBy: ACTOR.id, ...patch } as never,
        `${RUN}_ct_${suffix}`,
      );
    const signed = await make("ok", {});
    const unsigned = await make("aberto", { signers: [{ id: "s1", name: "Teste", email: "t@teste.com.br", role: "Contratante", status: "pendente" }] as never });
    const [a, b] = await previewBulkGeneration(ADMIN, [signed.id, unsigned.id]);
    expect(a).toMatchObject({ count: 4, total: 350 });
    expect(a.problem).toBeUndefined();
    expect(b).toMatchObject({ count: 0, problem: expect.stringMatching(/^Gere as cobranças depois que todos assinarem/) });

    const created = await generateBillings(signed.id, ACTOR);
    expect(created).toHaveLength(a.count);
    expect(created.reduce((s, x) => s + x.amount, 0)).toBe(a.total);
    expect((await previewBulkGeneration(ADMIN, [signed.id]))[0].problem).toBe("As cobranças deste contrato já foram geradas");
  });
});
