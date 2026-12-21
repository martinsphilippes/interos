/**
 * «Aplicar pacote» (aba Módulos ERP): o plano que a aplicação de um pacote comercial monta para uma empresa.
 * Regra pura (`src/domain/erp/package-plan.ts`): liga só o que o ERP vende, as dependências entram junto, adicional só
 * marcado, o que está ligado fora do pacote fica, unidade de outro tipo de empresa não se aplica, aplicar duas vezes não
 * muda nada, código que não é unidade aguarda o ERP e versão antiga (sem adicionais) vale como lista vazia.
 */
import { describe, expect, it } from "vitest";
import { indexCatalog, normalizeCatalog } from "@/domain/erp/catalog";
import { planLicenseChanges, type ErpLicenseItem } from "@/domain/erp/license";
import { applicablePackages, mergePackageDraft, packageBilling, packageOptions, packagePlanDraft, packagePrepared, planPackageApplication, segmentFitsCompany, type PackagePlan } from "@/domain/erp/package-plan";
import type { PackageVersion, ProductPackage } from "@/domain/products/commercial";

const index = indexCatalog(
  normalizeCatalog({
    catalogVersion: "teste",
    items: [
      { code: "01", name: "Cadastros" },
      { code: "01.02", name: "Cadastro de clientes", commercialUnit: "01.02", devStatus: "OP", companyKinds: ["retail"] },
      { code: "01.04", name: "Cadastro de produtos", commercialUnit: "01.04", devStatus: "OP" },
      { code: "02", name: "Fiscal" },
      { code: "02.09", name: "Substituição tributária", commercialUnit: "02.09", devStatus: "OP", dependencies: { requiredAnyOf: [["07.01", "12.01"]] } },
      { code: "02.10", name: "Cupons da loja", commercialUnit: "02.10", devStatus: "OP", dependencies: { required: ["12.01"] } },
      { code: "04", name: "Documentos fiscais" },
      { code: "04.01", name: "Emissão de NF-e", commercialUnit: "04.01", devStatus: "EXT" },
      { code: "04.02", name: "Emissão de NFC-e", commercialUnit: "04.02", devStatus: "OP", sellable: false },
      { code: "07", name: "PDV" },
      { code: "07.01", name: "Frente de caixa", commercialUnit: "07.01", devStatus: "OP", dependencies: { required: ["01.04", "07.02"] } },
      { code: "07.02", name: "Abertura de caixa", commercialUnit: "07.02", devStatus: "OP" },
      { code: "07.18", name: "PDV offline", commercialUnit: "07.18", devStatus: "DEV", dependencies: { required: ["07.01"] } },
      { code: "07.27", name: "Recebimento de parcelas", commercialUnit: "07.27", devStatus: "OP", dependencies: { required: ["07.01", "18.02"] } },
      { code: "10", name: "Estoque" },
      { code: "10.01", name: "Saldo de estoque", commercialUnit: "10.01", devStatus: "OP", dependencies: { required: ["01.04"] } },
      { code: "12", name: "Canais" },
      { code: "12.01", name: "Loja virtual", commercialUnit: "12.01", devStatus: "OP", dependencies: { required: ["04.01"] } },
      { code: "18", name: "Financeiro" },
      { code: "18.02", name: "Contas a receber", commercialUnit: "18.02", devStatus: "OP" },
      { code: "18.03", name: "Fluxo de caixa", commercialUnit: "18.03", devStatus: "OP" },
      { code: "21", name: "Relatórios" },
      { code: "21.02", name: "Relatórios de vendas", commercialUnit: "21.02", devStatus: "OP", dependencies: { requiredAnyOf: [["07.01", "12.01"]] } },
      { code: "30", name: "Contábil" },
      { code: "30.01", name: "Plano de contas", commercialUnit: "30.01", devStatus: "OP", companyKinds: ["accounting"] },
      { code: "36", name: "Pagamentos" },
      { code: "36.04", name: "Pagamento por PIX", devStatus: "OP", includedIn: "07.01" },
      { code: "46", name: "Integrações" },
      { code: "46.01", name: "Balanças", commercialUnit: "46.01", devStatus: "PARC", dependencies: { required: ["01.04"] } },
      { code: "46.11", name: "Consulta de preços", commercialUnit: "46.11", devStatus: "PLAN" },
      { code: "46.20", name: "Etiquetas", commercialUnit: "46.20", devStatus: "OP", dependencies: { required: ["10.01"] } },
    ],
  }),
);

const NOW = new Date("2026-12-19T15:00:00.000Z");
const on = (...codes: string[]): ErpLicenseItem[] => codes.map((code) => ({ code, state: "active" as const }));
const plan = (units: string[], items: ErpLicenseItem[] = [], extra: { addons?: string[] | null; kind?: string | null } = {}): PackagePlan =>
  planPackageApplication({ index, items, companyKind: extra.kind === undefined ? "varejo" : extra.kind, version: { units, addons: extra.addons }, now: NOW });
const codes = (list: readonly { code: string }[]) => list.map((x) => x.code);
/** Aplica o plano como a revisão faria: o rascunho passa pelo planejador do lote e vira o novo contratado. */
const apply = (p: PackagePlan, items: ErpLicenseItem[], choices?: Parameters<typeof packagePlanDraft>[1]) => planLicenseChanges(index, items, packagePlanDraft(p, choices), NOW);

describe("o que o pacote liga", () => {
  it("liga só o que o ERP vende; o que ele ainda não liberou fica aguardando, com o motivo", () => {
    const p = plan(["01.02", "01.04", "04.01", "04.02", "07.01", "07.02", "07.18", "12.01"]);
    expect(p.turnOn).toEqual([
      { code: "01.02", origin: "pacote", requiredBy: null },
      { code: "01.04", origin: "pacote", requiredBy: null },
      { code: "07.01", origin: "pacote", requiredBy: null },
      { code: "07.02", origin: "pacote", requiredBy: null },
    ]);
    expect(p.waitingErp).toEqual([
      { code: "04.01", reason: "nao_liberada", message: "Ainda não liberada no ERP." },
      { code: "04.02", reason: "nao_liberada", message: "Ainda não liberada no ERP." },
      { code: "07.18", reason: "nao_liberada", message: "Ainda não liberada no ERP." },
      { code: "12.01", reason: "dependencia_nao_liberada", message: "Depende de 04.01 Emissão de NF-e, ainda não liberada no ERP." },
    ]);
    expect([p.alreadyOn, p.manual, p.notApplicable, p.addons, p.outside]).toEqual([[], [], [], [], []]);
    // A revisão aceita o rascunho do plano sem erro e liga exatamente o prometido.
    const review = apply(p, []);
    expect(review.errors).toEqual([]);
    expect(codes(review.changes)).toEqual(codes(p.turnOn));
  });

  it("as dependências obrigatórias desligadas entram junto, marcadas com quem as exige", () => {
    const p = plan(["07.01"]);
    expect(p.turnOn).toEqual([
      { code: "01.04", origin: "dependencia", requiredBy: "07.01" },
      { code: "07.01", origin: "pacote", requiredBy: null },
      { code: "07.02", origin: "dependencia", requiredBy: "07.01" },
    ]);
    // O rascunho leva só a unidade do pacote: as dependências entram pelo planejador, na revisão.
    expect(packagePlanDraft(p)).toEqual([{ code: "07.01", state: "active" }]);
    expect(codes(apply(p, []).changes)).toEqual(["01.04", "07.01", "07.02"]);
    // Dependência já ligada não entra de novo.
    expect(plan(["07.01"], on("01.04")).turnOn).toEqual([
      { code: "07.01", origin: "pacote", requiredBy: null },
      { code: "07.02", origin: "dependencia", requiredBy: "07.01" },
    ]);
  });

  it("código que não é unidade do catálogo em uso vira aguardando o ERP (incluído em outra unidade ou inexistente)", () => {
    const p = plan(["01.04", "36.04", "99.99"]);
    expect(codes(p.turnOn)).toEqual(["01.04"]);
    expect(p.waitingErp).toEqual([
      { code: "36.04", reason: "nao_e_unidade", message: "Não é uma unidade contratável no catálogo do ERP em uso." },
      { code: "99.99", reason: "nao_e_unidade", message: "Não é uma unidade contratável no catálogo do ERP em uso." },
    ]);
  });

  it("quem contava com uma unidade que saiu do conjunto sai junto (ponto fixo), com o motivo certo", () => {
    // 12.01 está no pacote, mas trava em 04.01 (não liberada). 02.10 exige 12.01: trava pela mesma raiz. 02.09 pede
    // "basta um" entre 07.01 e 12.01 e contava com 12.01: sem ele, falta escolher uma alternativa.
    const p = plan(["02.09", "02.10", "12.01", "18.03"]);
    expect(codes(p.turnOn)).toEqual(["18.03"]);
    expect(p.waitingErp).toEqual([
      { code: "02.10", reason: "dependencia_nao_liberada", message: "Depende de 04.01 Emissão de NF-e, ainda não liberada no ERP." },
      { code: "12.01", reason: "dependencia_nao_liberada", message: "Depende de 04.01 Emissão de NF-e, ainda não liberada no ERP." },
    ]);
    expect(p.manual).toEqual([{ code: "02.09", reason: "falta_alternativa", date: null, message: "Precisa de um destes ligado: 07.01 Frente de caixa ou 12.01 Loja virtual. Ligue um deles na aba e aplique o pacote de novo." }]);
    expect(apply(p, []).errors).toEqual([]);
    // Não liberada que ninguém do pacote exige não atrapalha os outros: 07.27 liga com as dependências.
    expect(codes(plan(["07.27", "07.18"]).turnOn)).toEqual(["01.04", "07.01", "07.02", "07.27", "18.02"]);
    // 21.02 pede "basta um" entre 07.01 e 12.01: sozinho, depende da escolha; com 07.01 no pacote, liga.
    const alone = plan(["21.02"]);
    expect(alone.turnOn).toEqual([]);
    expect(alone.manual).toEqual([{ code: "21.02", reason: "falta_alternativa", date: null, message: "Precisa de um destes ligado: 07.01 Frente de caixa ou 12.01 Loja virtual. Ligue um deles na aba e aplique o pacote de novo." }]);
    expect(codes(plan(["21.02", "07.01"]).turnOn)).toEqual(["01.04", "07.01", "07.02", "21.02"]);
    // Alternativa já ligada na empresa também resolve.
    expect(codes(plan(["21.02"], on("01.04", "07.01", "07.02")).turnOn)).toEqual(["21.02"]);
  });

  it("já ligada fica como está, inclusive em teste e com desligamento agendado (a data continua valendo)", () => {
    const items: ErpLicenseItem[] = [
      { code: "01.04", state: "active" },
      { code: "07.02", state: "trial", until: "2026-12-31T23:59:59.000Z" },
      { code: "18.03", state: "suspension_scheduled", effectiveAt: "2027-01-10T03:00:00.000Z" },
    ];
    const p = plan(["01.04", "07.02", "18.03"], items);
    expect(p.turnOn).toEqual([]);
    expect(p.alreadyOn).toEqual([
      { code: "01.04", state: "active", until: null, effectiveAt: null },
      { code: "07.02", state: "trial", until: "2026-12-31T23:59:59.000Z", effectiveAt: null },
      { code: "18.03", state: "suspension_scheduled", until: null, effectiveAt: "2027-01-10T03:00:00.000Z" },
    ]);
    // Teste que já acabou e desligamento cuja data já chegou estão desligados: o pacote liga.
    const past: ErpLicenseItem[] = [
      { code: "07.02", state: "trial", until: "2026-12-01T23:59:59.000Z" },
      { code: "18.03", state: "suspension_scheduled", effectiveAt: "2026-12-10T03:00:00.000Z" },
    ];
    expect(codes(plan(["07.02", "18.03"], past).turnOn)).toEqual(["07.02", "18.03"]);
  });

  it("não desfaz o que alguém decidiu de propósito: suspenso, só leitura e ativação agendada dependem de você", () => {
    const items: ErpLicenseItem[] = [
      { code: "07.02", state: "suspended" },
      { code: "18.02", state: "read_only" },
      { code: "18.03", state: "activation_scheduled", effectiveAt: "2027-01-05T03:00:00.000Z" },
    ];
    const p = plan(["01.04", "07.01", "07.02", "18.02", "18.03"], items);
    // 07.01 exige 07.02 (suspenso): não liga, nem traz o suspenso de volta como dependência.
    expect(codes(p.turnOn)).toEqual(["01.04"]);
    expect(p.manual).toEqual([
      { code: "07.01", reason: "depende_de_retida", date: null, message: "Precisa de 07.02 Abertura de caixa, que está suspenso: o pacote não mexe nele." },
      { code: "07.02", reason: "suspensa", date: null, message: "Está suspenso: o pacote não religa sozinho." },
      { code: "18.02", reason: "somente_leitura", date: null, message: "Está em somente leitura: o pacote não religa sozinho." },
      { code: "18.03", reason: "ativacao_agendada", date: "2027-01-05T03:00:00.000Z", message: "Já tem ativação agendada: o pacote não antecipa a data." },
    ]);
    const review = apply(p, items);
    expect(review.errors).toEqual([]);
    expect(codes(review.changes)).toEqual(["01.04"]);
    // Ativação agendada cuja data já chegou está ligada.
    expect(codes(plan(["18.03"], [{ code: "18.03", state: "activation_scheduled", effectiveAt: "2026-12-01T03:00:00.000Z" }]).alreadyOn)).toEqual(["18.03"]);
  });

  it("unidade de outro tipo de empresa não se aplica (o tipo vem do ERP ou do vínculo)", () => {
    const units = ["01.02", "18.03", "30.01"];
    expect(plan(units, [], { kind: "varejo" }).notApplicable).toEqual(["30.01"]);
    expect(codes(plan(units, [], { kind: "varejo" }).turnOn)).toEqual(["01.02", "18.03"]);
    expect(plan(units, [], { kind: "retail" }).notApplicable).toEqual(["30.01"]);
    expect(plan(units, [], { kind: "escritorio_contabil" }).notApplicable).toEqual(["01.02"]);
    expect(plan(units, [], { kind: "accounting" }).notApplicable).toEqual(["01.02"]);
    // Tipo desconhecido: tudo se aplica (como a aba, que nesse caso mostra tudo).
    expect(plan(units, [], { kind: null }).notApplicable).toEqual([]);
    // De outro tipo, mas já ligada: é "já ligada".
    expect(codes(plan(units, on("30.01"), { kind: "varejo" }).alreadyOn)).toEqual(["30.01"]);
  });
});

describe("adicionais sugeridos", () => {
  it("nunca ligam sozinhos: só o marcado entra no rascunho, e só o que o plano oferece", () => {
    const p = plan(["01.04"], [], { addons: ["46.01", "46.11", "46.20", "04.01", "30.01", "99.99"] });
    expect(codes(p.turnOn)).toEqual(["01.04"]);
    expect(p.addons).toEqual([
      { code: "04.01", status: "aguardando_erp", together: [], message: "Ainda não liberada no ERP." },
      { code: "30.01", status: "nao_se_aplica", together: [], message: null },
      // 46.01 exige 01.04, que o pacote já liga: nada entra junto.
      { code: "46.01", status: "pode_ligar", together: [], message: null },
      { code: "46.11", status: "aguardando_erp", together: [], message: "Ainda não liberada no ERP." },
      // 46.20 exige 10.01, fora do pacote: liga junto se o adicional for marcado.
      { code: "46.20", status: "pode_ligar", together: ["10.01"], message: null },
      { code: "99.99", status: "aguardando_erp", together: [], message: "Não é uma unidade contratável no catálogo do ERP em uso." },
    ]);
    expect(packagePlanDraft(p)).toEqual([{ code: "01.04", state: "active" }]);
    // Marcar um que não pode ligar (ou um código qualquer) não o põe no rascunho.
    expect(packagePlanDraft(p, { addons: ["46.01", "46.11", "07.01"] })).toEqual([
      { code: "01.04", state: "active" },
      { code: "46.01", state: "active" },
    ]);
    expect(codes(apply(p, [], { addons: ["46.20"] }).changes)).toEqual(["01.04", "10.01", "46.20"]);
  });

  it("adicional já ligado, suspenso, exigido pelo pacote ou repetido nas unidades", () => {
    const items: ErpLicenseItem[] = [
      { code: "46.01", state: "active" },
      { code: "18.03", state: "suspended" },
    ];
    const p = plan(["07.01", "01.04"], items, { addons: ["46.01", "18.03", "07.02", "01.04"] });
    expect(p.addons).toEqual([
      // 01.04 está nas unidades: o que está no pacote é do pacote, não adicional.
      { code: "07.02", status: "com_o_pacote", together: [], message: "Liga junto com o pacote: 07.01 Frente de caixa exige." },
      { code: "18.03", status: "depende_de_voce", together: [], message: "Está suspenso: o pacote não religa sozinho." },
      { code: "46.01", status: "ja_ligado", together: [], message: null },
    ]);
  });

  it("versão antiga, sem o campo, vale como sem adicionais", () => {
    const old = planPackageApplication({ index, items: [], companyKind: "varejo", version: { units: ["01.04", "07.01"] }, now: NOW });
    expect(old.addons).toEqual([]);
    expect(old).toEqual(plan(["01.04", "07.01"], [], { addons: [] }));
    expect(old).toEqual(plan(["01.04", "07.01"], [], { addons: null }));
  });
});

describe("ligadas fora do pacote", () => {
  it("ficam como estão; desligar é escolha de quem aplica", () => {
    const items = on("01.04", "07.02", "18.03");
    const p = plan(["01.04", "07.01"], items, { addons: ["46.20"] });
    // 07.02 é dependência exigida pelo pacote (07.01) e 10.01 seria a do adicional: não contam como fora do pacote.
    expect(p.outside).toEqual([{ code: "18.03", cascade: [] }]);
    expect(packagePlanDraft(p)).toEqual([{ code: "07.01", state: "active" }]);
    expect(apply(p, items).items.find((i) => i.code === "18.03")).toEqual({ code: "18.03", state: "active" });
    // Marcado: desliga só o marcado; unidade que não está fora do pacote não é desligada por aqui.
    expect(packagePlanDraft(p, { turnOff: ["18.03", "07.02"] })).toEqual([
      { code: "07.01", state: "active" },
      { code: "18.03", state: "inactive" },
    ]);
    expect(apply(p, items, { turnOff: ["18.03"] }).items.find((i) => i.code === "18.03")).toMatchObject({ state: "inactive" });
  });

  it("mostra quem desligaria junto (cascata), para a pessoa decidir sabendo", () => {
    const p = plan(["18.03"], on("01.04", "10.01", "46.20"));
    expect(p.outside).toEqual([
      { code: "01.04", cascade: ["10.01", "46.20"] },
      { code: "10.01", cascade: ["46.20"] },
      { code: "46.20", cascade: [] },
    ]);
  });
});

describe("junto com o que já estava preparado na aba", () => {
  // Empresa com 07.02 e 18.03 ligadas. Pacote: 01.04, 07.01, 18.02; adicional 46.01. Fora do pacote: 18.03.
  const items = on("01.04", "07.02", "18.03");
  const p = plan(["01.04", "07.01", "18.02"], items, { addons: ["46.01"] });
  const entries = (m: ReturnType<typeof mergePackageDraft>) => [...m.changes.entries()].sort(([a], [b]) => a.localeCompare(b));

  it("sem nada preparado, é o rascunho do pacote (unidades dele, adicional marcado, desligamento marcado)", () => {
    expect(p.neededOn).toEqual(["07.02"]);
    for (const choices of [undefined, { addons: ["46.01"] }, { addons: ["46.01"], turnOff: ["18.03"] }]) {
      const merged = mergePackageDraft({ plan: p, choices, draft: [] });
      expect(entries(merged).map(([, change]) => change)).toEqual(packagePlanDraft(p, choices));
      expect(merged.applied).toEqual(packagePlanDraft(p, choices).map((c) => c.code));
      expect(merged.replaced).toEqual([]);
    }
  });

  it("o que não é do pacote continua como estava: o pacote só acrescenta", () => {
    // 21.02 (outra unidade) preparada para ligar: a junção nem a cita.
    const merged = mergePackageDraft({ plan: p, draft: [{ code: "21.02", state: "active" }] });
    expect(entries(merged)).toEqual([
      ["07.01", { code: "07.01", state: "active" }],
      ["18.02", { code: "18.02", state: "active" }],
    ]);
    expect(merged.replaced).toEqual([]);
  });

  it("nas unidades do pacote vale o pacote: teste preparado vira contratado e o desligamento preparado sai", () => {
    const draft = [
      { code: "07.01", state: "trial" as const, until: "2026-12-31T23:59:59-03:00" },
      { code: "01.04", state: "inactive" as const }, // unidade do pacote já ligada
      { code: "07.02", state: "suspension_scheduled" as const, effectiveAt: "2026-12-30T00:00:00-03:00" }, // dependência que o pacote exige
    ];
    const merged = mergePackageDraft({ plan: p, draft });
    expect(entries(merged)).toEqual([
      ["01.04", null],
      ["07.01", { code: "07.01", state: "active" }],
      ["07.02", null],
      ["18.02", { code: "18.02", state: "active" }],
    ]);
    expect(merged.replaced).toEqual(["01.04", "07.01", "07.02"]);
    expect(merged.applied).toEqual(["07.01", "18.02"]);
  });

  it("adicional já preparado para ligar e «fora do pacote» já preparado para desligar ficam como estão (sem caixa no painel)", () => {
    const draft = [
      { code: "46.01", state: "trial" as const, until: "2026-12-31T23:59:59-03:00" },
      { code: "18.03", state: "suspension_scheduled" as const, effectiveAt: "2026-12-30T00:00:00-03:00" },
    ];
    expect(packagePrepared(p, draft)).toEqual({ addons: ["46.01"], turnOff: ["18.03"] });
    expect(packagePrepared(p, [])).toEqual({ addons: [], turnOff: [] });
    // Mesmo que a escolha chegue marcada, o que estava preparado não é trocado.
    const merged = mergePackageDraft({ plan: p, choices: { addons: ["46.01"], turnOff: ["18.03"] }, draft });
    expect(entries(merged)).toEqual([
      ["07.01", { code: "07.01", state: "active" }],
      ["18.02", { code: "18.02", state: "active" }],
    ]);
    expect(merged.applied).toEqual(["07.01", "18.02"]);
  });

  it("marcar «desligar» numa unidade fora do pacote troca o que estava preparado noutro sentido", () => {
    const merged = mergePackageDraft({ plan: p, choices: { turnOff: ["18.03"] }, draft: [{ code: "18.03", state: "trial", until: "2026-12-31T23:59:59-03:00" }] });
    expect(merged.changes.get("18.03")).toEqual({ code: "18.03", state: "inactive" });
    expect(merged.applied).toEqual(["07.01", "18.02", "18.03"]);
    expect(merged.replaced).toEqual([]);
  });

  it("pacote já aplicado: nada a gravar", () => {
    const done = plan(["01.04", "07.02"], items);
    expect(mergePackageDraft({ plan: done, draft: [] })).toEqual({ changes: new Map(), applied: [], replaced: [] });
  });
});

describe("aplicar duas vezes", () => {
  it("não muda nada: na segunda vez não há o que ligar nem rascunho", () => {
    const version = { units: ["01.02", "01.04", "04.01", "07.01", "07.02", "21.02"], addons: ["46.01", "46.11"] };
    const start = on("18.03");
    const first = planPackageApplication({ index, items: start, companyKind: "retail", version, now: NOW });
    expect(codes(first.turnOn)).toEqual(["01.02", "01.04", "07.01", "07.02", "21.02"]);
    const applied = apply(first, start, { addons: ["46.01"] }).items;
    const second = planPackageApplication({ index, items: applied, companyKind: "retail", version, now: NOW });
    expect(second.turnOn).toEqual([]);
    expect(packagePlanDraft(second)).toEqual([]);
    expect(codes(second.alreadyOn)).toEqual(["01.02", "01.04", "07.01", "07.02", "21.02"]);
    // O que aguardava o ERP continua aguardando; o adicional marcado agora aparece como já ligado; o de fora, fora.
    expect(second.waitingErp).toEqual(first.waitingErp);
    expect(second.addons.map((a) => [a.code, a.status])).toEqual([
      ["46.01", "ja_ligado"],
      ["46.11", "aguardando_erp"],
    ]);
    expect(second.outside).toEqual(first.outside);
  });
});

describe("pacotes aplicáveis e segmento ↔ tipo da empresa", () => {
  it("o segmento do pacote casa com o tipo que o ERP informa ou com o do vínculo", () => {
    expect(segmentFitsCompany("varejo", "retail")).toBe(true);
    expect(segmentFitsCompany("varejo", "varejo")).toBe(true);
    expect(segmentFitsCompany("varejo", " Retail ")).toBe(true);
    expect(segmentFitsCompany("escritorio_contabil", "accounting")).toBe(true);
    expect(segmentFitsCompany("parceiro_rede", "certification")).toBe(true);
    expect(segmentFitsCompany("parceiro_rede", "parceiro_rede")).toBe(true);
    expect(segmentFitsCompany("varejo", "accounting")).toBe(false);
    expect(segmentFitsCompany("escritorio_contabil", "varejo")).toBe(false);
    expect(segmentFitsCompany("parceiro_rede", "retail")).toBe(false);
    // Tipo desconhecido (ERP sem resposta e vínculo sem o tipo): aceita todos.
    expect(segmentFitsCompany("varejo", null)).toBe(true);
    expect(segmentFitsCompany("escritorio_contabil", "")).toBe(true);
    expect(segmentFitsCompany("parceiro_rede", undefined)).toBe(true);
  });

  it("só pacote à venda, com versão valendo hoje e do segmento da empresa", () => {
    const actor = { id: "u1", name: "Ana" };
    const version = (n: number, validFrom: string, over: Partial<PackageVersion> = {}): PackageVersion => ({ version: n, units: ["01.04"], monthly: 100, setup: 0, validFrom, validTo: null, reason: "Teste", createdAt: "", createdBy: actor, ...over });
    const pkg = (id: string, over: Partial<ProductPackage>): ProductPackage => ({ id, name: id, segment: "varejo", description: null, status: "a_venda", basedOn: null, versions: [version(1, "2026-01-01")], createdAt: "", updatedAt: "", updatedBy: actor, ...over });
    const packages = [
      pkg("Varejo", { versions: [{ ...version(1, "2026-01-01"), validTo: "2026-12-31" }, version(2, "2027-01-01", { units: ["01.04", "07.01"] })] }),
      pkg("Atacado", {}),
      pkg("Em definição", { status: "rascunho" }),
      pkg("Descontinuado", { status: "descontinuado" }),
      pkg("Contábil", { segment: "escritorio_contabil" }),
      pkg("Só no futuro", { versions: [version(1, "2027-02-01")] }),
      pkg("Cancelado", { versions: [version(1, "2026-01-01", { cancelledAt: "2026-01-01T00:00:00Z" })] }),
    ];
    const names = (today: string, kind: string | null) => applicablePackages(packages, today, kind).map((a) => `${a.pkg.name} v${a.version.version}`);
    expect(names("2026-12-19", "retail")).toEqual(["Atacado v1", "Varejo v1"]);
    // A versão é a que vale no dia.
    expect(names("2027-01-01", "varejo")).toEqual(["Atacado v1", "Varejo v2"]);
    expect(names("2027-02-01", "varejo")).toEqual(["Atacado v1", "Só no futuro v1", "Varejo v2"]);
    expect(names("2026-12-19", "accounting")).toEqual(["Contábil v1"]);
    expect(names("2026-12-19", "certification")).toEqual([]);
    expect(names("2026-12-19", null)).toEqual(["Atacado v1", "Contábil v1", "Varejo v1"]);
  });
});

describe("relação com o contrato (só leitura, sem valores)", () => {
  const p = plan(["01.04", "07.01"], on("07.02"));
  const sold = (packageId: string, units: string[]) => ({ erp: { kind: "pacote" as const, packageId, packageName: "Varejo", packageVersion: 2, units, unitNames: units } });

  it("sem contrato, com este pacote no contrato e com outro pacote", () => {
    expect(codes(p.turnOn)).toEqual(["01.04", "07.01"]);
    expect(packageBilling(null, "pk1", p)).toEqual({ relation: "sem_contrato", contractVersion: null, notInContract: [] });
    expect(packageBilling([sold("pk1", ["01.04", "07.01", "07.02"])], "pk1", p)).toEqual({ relation: "no_contrato", contractVersion: 2, notInContract: [] });
    expect(packageBilling([sold("outro", ["18.03"])], "pk1", p)).toEqual({ relation: "fora_do_contrato", contractVersion: null, notInContract: ["01.04", "07.01"] });
    // Contrato sem nada do ERP também é "fora do contrato".
    expect(packageBilling([{}], "pk1", p)).toEqual({ relation: "fora_do_contrato", contractVersion: null, notInContract: ["01.04", "07.01"] });
  });

  it("aponta o que a lista vendida não cobre (pacote que mudou depois da venda) e desconta o módulo avulso já no contrato", () => {
    const separate = { erp: { kind: "modulo" as const, unit: "07.01", unitName: "Frente de caixa", priceVersion: 1, changeId: "c1" } };
    expect(packageBilling([sold("pk1", ["07.02"])], "pk1", p)).toEqual({ relation: "no_contrato", contractVersion: 2, notInContract: ["01.04", "07.01"] });
    expect(packageBilling([sold("pk1", ["07.02"]), separate], "pk1", p)).toEqual({ relation: "no_contrato", contractVersion: 2, notInContract: ["01.04"] });
  });
});

describe("pacotes prontos para a tela", () => {
  const actor = { id: "u1", name: "Ana" };
  const version = (units: string[], addons?: string[]): PackageVersion => ({ version: 1, units, ...(addons ? { addons } : {}), monthly: 199.9, setup: 300, validFrom: "2026-01-01", validTo: null, reason: "lançamento", createdAt: "2026-01-01T12:00:00.000Z", createdBy: actor });
  const pkg = (id: string, name: string, segment: ProductPackage["segment"], v: PackageVersion): ProductPackage => ({
    id,
    name,
    segment,
    description: `Pacote ${name}`,
    status: "a_venda",
    basedOn: null,
    versions: [v],
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    updatedBy: actor,
  });
  const packages = [pkg("pk_varejo", "Varejo", "varejo", version(["07.01", "01.04", "04.01"], ["46.11", "46.01", "07.01"])), pkg("pk_contabil", "Contábil", "escritorio_contabil", version(["30.01"]))];
  const base = { index, packages, today: "2026-12-19", items: on("18.03"), now: NOW };

  it("empresa de varejo: só o pacote do segmento, com o plano e sem nenhum preço", () => {
    const [option, ...rest] = packageOptions({ ...base, companyKind: "retail", billing: { contractItems: null } });
    expect(rest).toEqual([]);
    expect(option).toMatchObject({ id: "pk_varejo", name: "Varejo", description: "Pacote Varejo", segment: "varejo", version: 1, units: ["01.04", "04.01", "07.01"], addons: ["46.01", "46.11"] });
    expect(codes(option.plan.turnOn)).toEqual(["01.04", "07.01", "07.02"]);
    expect(codes(option.plan.waitingErp)).toEqual(["04.01"]);
    expect(option.plan.addons.map((a) => [a.code, a.status])).toEqual([
      ["46.01", "pode_ligar"],
      ["46.11", "aguardando_erp"],
    ]);
    expect(codes(option.plan.outside)).toEqual(["18.03"]);
    expect(option.billing).toEqual({ relation: "sem_contrato", contractVersion: null, notInContract: [] });
    // Nada de mensalidade ou implantação do pacote no que vai para a tela.
    expect(JSON.stringify(option)).not.toMatch(/monthly|setup|199|300/);
  });

  it("empresa ainda não criada (tipo desconhecido): todos os segmentos, cada plano com o tipo do próprio pacote", () => {
    const options = packageOptions({ ...base, items: [], companyKind: null, billing: { contractItems: null } });
    expect(options.map((o) => o.id)).toEqual(["pk_contabil", "pk_varejo"]);
    // 30.01 é só de escritório contábil: no plano do pacote contábil ele liga; num pacote de varejo não se aplicaria.
    expect(codes(options[0].plan.turnOn)).toEqual(["30.01"]);
    expect(options[0].plan.notApplicable).toEqual([]);
  });

  it("leva a relação com o contrato (o pacote vendido) sem valores", () => {
    const contractItems = [{ erp: { kind: "pacote" as const, packageId: "pk_varejo", packageName: "Varejo", packageVersion: 1, units: ["01.04", "07.01"], unitNames: [] } }];
    const [option] = packageOptions({ ...base, companyKind: "varejo", billing: { contractItems } });
    expect(option.billing).toEqual({ relation: "no_contrato", contractVersion: 1, notInContract: ["07.02"] });
  });

  it("quem não vê valores: o mesmo plano, e nada sobre o contrato do cliente vai para a tela", () => {
    const [seen] = packageOptions({ ...base, companyKind: "varejo", billing: { contractItems: null } });
    const [hidden, ...rest] = packageOptions({ ...base, companyKind: "varejo", billing: null });
    expect(rest).toEqual([]);
    expect(hidden.billing).toBeNull();
    // O que o pacote faz na empresa é igual para os dois: só a relação com o contrato fica de fora.
    expect({ ...hidden, billing: null }).toEqual({ ...seen, billing: null });
    expect(JSON.stringify(hidden)).not.toMatch(/sem_contrato|no_contrato|fora_do_contrato|contractVersion|notInContract|relation/);
  });
});
