/**
 * Portal do Contador — dados de demonstração: dois escritórios contábeis parceiros, pessoas nas três funções (uma delas
 * em dois escritórios, para o seletor de escritório; outra só convidada) e a carteira de cada escritório, com vínculos
 * ativos, suspenso e encerrado.
 *
 * Sem login no Supabase Auth para estas pessoas: fora de produção elas entram pelo acesso rápido; em produção nenhuma
 * entra (a sessão de parceiro em produção exige login verificado, e só o convite da Intercert cria esse login).
 */
import { COLLECTIONS, type Billing, type Client } from "../../src/domain/types";
import { addDays } from "../../src/domain/partners/bank-calendar";
import { nextSendDay, reportPeriod, reportSubscriptionId, type ReportKind } from "../../src/domain/partners/office-reports";
import { clientLinkId, membershipId, type PartnerLinkCategory, type PartnerRole } from "../../src/domain/partners/types";
import { officeClientId, type OfficeClient, type OfficeClientData } from "../../src/domain/partners/office-clients";
import { ERP_PACKAGES, packageUnits } from "../../src/domain/erp/packages";
import { referenceCatalogIndex } from "../../src/server/products/catalog";
import { dateKey } from "../../src/lib/format";
import { PRODUCT_IDS } from "./catalog";
import { seedClientApp } from "./client-app";
import { daysAgo } from "./lib";
import { seedOfficeChat } from "./office-chat";
import { seedOfficeDrive } from "./office-drive";
import { seedOfficeAssistant } from "./office-assistant";
import { seedOfficeFinance } from "./office-finance";
import { seedOfficeTasks } from "./office-tasks";
import { seedOfficeXml } from "./office-xml";
import type { SeedContext } from "./context";

export const SEED_PARTNER_OFFICES = { alfa: "partner_office_alfa", beta: "partner_office_beta" } as const;

const PEOPLE = [
  { id: "pu_demo_ana", name: "Ana Ribeiro", email: "ana@alfacontabil.example", lastOfficeId: SEED_PARTNER_OFFICES.alfa },
  { id: "pu_demo_bruno", name: "Bruno Teixeira", email: "bruno@alfacontabil.example" },
  { id: "pu_demo_carla", name: "Carla Mendes", email: "carla@alfacontabil.example" },
  { id: "pu_demo_daniel", name: "Daniel Freitas", email: "daniel@betacontabil.example" },
  { id: "pu_demo_elisa", name: "Elisa Moura", email: "elisa@alfacontabil.example" },
] as const;

const MEMBERSHIPS: { office: keyof typeof SEED_PARTNER_OFFICES; person: (typeof PEOPLE)[number]["id"]; role: PartnerRole; status: "ativo" | "convidado"; since: number }[] = [
  { office: "alfa", person: "pu_demo_ana", role: "responsavel", status: "ativo", since: 40 },
  { office: "alfa", person: "pu_demo_bruno", role: "operador", status: "ativo", since: 30 },
  { office: "alfa", person: "pu_demo_carla", role: "consulta", status: "ativo", since: 20 },
  { office: "alfa", person: "pu_demo_elisa", role: "operador", status: "convidado", since: 2 },
  { office: "beta", person: "pu_demo_daniel", role: "responsavel", status: "ativo", since: 25 },
  // Ana também atende o Beta (seletor de escritório).
  { office: "beta", person: "pu_demo_ana", role: "operador", status: "ativo", since: 10 },
];

export async function seedPartners(ctx: SeedContext): Promise<void> {
  const { store } = ctx;
  const admin = ctx.users.hercules ?? Object.values(ctx.users).find((u) => u.role === "admin");
  const adminId = admin?.id ?? "system";
  const rep = Object.values(ctx.users).find((u) => u.departmentId === "vendas" && u.active);

  store.add(COLLECTIONS.partnerOffices, SEED_PARTNER_OFFICES.alfa, {
    name: "Alfa Contabilidade",
    legalName: "Alfa Serviços Contábeis Ltda",
    document: "11222333000181",
    kind: "contabil",
    status: "ativo",
    statusChangedAt: daysAgo(40),
    statusChangedBy: adminId,
    submodules: ["escritorio", "meus-clientes", "tarefas", "documentos", "xml", "conversas", "app-cliente", "financeiro-escritorio", "assistente", "carteira", "licencas", "comissoes", "certificados", "vendas"],
    salesRepId: rep?.id,
    email: "contato@alfacontabil.example",
    phone: "(88) 3521-0000",
    createdAt: daysAgo(45),
    createdBy: adminId,
    updatedBy: adminId,
  });
  store.add(COLLECTIONS.partnerOffices, SEED_PARTNER_OFFICES.beta, {
    name: "Beta Assessoria Contábil",
    legalName: "Beta Assessoria Contábil Eireli",
    document: "45678912000155",
    kind: "contabil",
    status: "ativo",
    statusChangedAt: daysAgo(25),
    statusChangedBy: adminId,
    submodules: ["escritorio", "carteira"],
    salesRepId: rep?.id,
    email: "contato@betacontabil.example",
    createdAt: daysAgo(30),
    createdBy: adminId,
    updatedBy: adminId,
  });

  for (const p of PEOPLE) {
    const invitedOnly = MEMBERSHIPS.filter((m) => m.person === p.id).every((m) => m.status === "convidado");
    store.add(COLLECTIONS.partnerUsers, p.id, {
      name: p.name,
      email: p.email,
      active: true,
      ...("lastOfficeId" in p ? { lastOfficeId: p.lastOfficeId } : {}),
      ...(invitedOnly ? {} : { lastLoginAt: daysAgo(1, 8, 30) }),
      createdAt: daysAgo(40),
      createdBy: adminId,
    });
  }

  for (const m of MEMBERSHIPS) {
    const officeId = SEED_PARTNER_OFFICES[m.office];
    const invitedByPartner = m.office === "alfa" && m.person !== "pu_demo_ana";
    store.add(COLLECTIONS.partnerMemberships, membershipId(officeId, m.person), {
      officeId,
      partnerUserId: m.person,
      role: m.role,
      status: m.status,
      invitedAt: daysAgo(m.since),
      invitedBy: invitedByPartner ? "pu_demo_ana" : adminId,
      invitedByKind: invitedByPartner ? "parceiro" : "interno",
      ...(m.status === "ativo" ? { activatedAt: daysAgo(m.since - 1) } : {}),
      createdAt: daysAgo(m.since),
    });
  }

  // Carteiras: clientes ativos do seed, com categorias autorizadas pela Intercert (evidência descrita).
  const clients = ctx.clients.filter((c) => c.doc.status === "ativo").map((c) => c.doc);
  const grants = (categories: PartnerLinkCategory[], days: number) =>
    categories.map((category) => ({ category, authorizedBy: "Intercert (autorização do cliente por e-mail)", authorizedByKind: "intercert" as const, authorizedAt: daysAgo(days) }));
  const links: { office: keyof typeof SEED_PARTNER_OFFICES; client: (typeof clients)[number] | undefined; status: "ativo" | "suspenso" | "encerrado"; categories: PartnerLinkCategory[]; days: number }[] = [
    { office: "alfa", client: clients[0], status: "ativo", categories: ["cadastro", "licencas", "certificados"], days: 35 },
    { office: "alfa", client: clients[1], status: "ativo", categories: ["cadastro", "licencas"], days: 30 },
    { office: "alfa", client: clients[2], status: "ativo", categories: ["cadastro"], days: 15 },
    { office: "alfa", client: clients[3], status: "suspenso", categories: ["cadastro", "licencas"], days: 20 },
    { office: "beta", client: clients[4], status: "ativo", categories: ["cadastro", "licencas", "certificados"], days: 20 },
    { office: "beta", client: clients[5], status: "encerrado", categories: ["cadastro"], days: 22 },
  ];
  // Licenças (seção 7.3): para a demonstração ter "a vencer" e "suspensa", o escritório Alfa recebe também um cliente
  // ativo com contrato liberado terminando nos próximos 30 dias e um cliente inativo (produtos suspensos).
  const used = new Set(links.map((l) => l.client?.id));
  const in30Days = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const nowIso = new Date().toISOString();
  const endingSoon = ctx.contracts.find((k) => k.status === "liberado" && k.endDate && k.endDate > nowIso && k.endDate <= in30Days && clients.some((c) => c.id === k.clientId && !used.has(c.id)));
  const ending = endingSoon ? clients.find((c) => c.id === endingSoon.clientId) : undefined;
  const inactive = ctx.clients.find((c) => c.doc.status === "inativo" && c.products.some((p) => p.status === "suspenso"))?.doc;
  links.push(
    { office: "alfa", client: ending, status: "ativo", categories: ["cadastro", "licencas"], days: 12 },
    { office: "alfa", client: inactive, status: "ativo", categories: ["licencas"], days: 40 },
  );
  for (const l of links) {
    if (!l.client) continue;
    const officeId = SEED_PARTNER_OFFICES[l.office];
    store.add(COLLECTIONS.partnerClientLinks, clientLinkId(officeId, l.client.id), {
      officeId,
      clientId: l.client.id,
      status: l.status,
      origin: "cadastro_intercert",
      grants: grants(l.categories, l.days),
      startedAt: daysAgo(l.days),
      ...(l.status === "encerrado" ? { endedAt: daysAgo(3), endedBy: adminId, endReason: "Cliente trocou de contador" } : {}),
      createdAt: daysAgo(l.days),
      createdBy: adminId,
    });
  }

  // Clientes próprios do escritório Alfa (seção 8.1): a base de trabalho, fora do cadastro da Intercert.
  const own: (OfficeClientData & Pick<OfficeClient, "owners">)[] = [
    { document: "11444777000161", tradeName: "Mercadinho Boa Praça", legalName: "Boa Praça Alimentos Ltda", taxRegime: "simples", contactName: "Joana Lima", phone: "88999991111", city: "Crato", state: "CE", externalCode: "101", tags: ["Tem folha", "Comércio"], owners: { fiscal: "pu_demo_bruno", pessoal: "pu_demo_bruno", contabil: "pu_demo_ana" } },
    { document: "19131243000197", tradeName: "Clínica Vida", legalName: "Clínica Vida Serviços Médicos Ltda", taxRegime: "presumido", contactName: "Dr. Paulo Reis", email: "paulo@clinicavida.example", city: "Juazeiro do Norte", state: "CE", externalCode: "102", tags: ["Tem folha", "Tem retenções", "Presta serviço"], owners: { fiscal: "pu_demo_ana", contabil: "pu_demo_ana" } },
    { document: "12ABC34501DE35", tradeName: "Studio Norte", taxRegime: "simples", contactName: "Bia Rocha", email: "bia@studionorte.example", city: "Barbalha", state: "CE", externalCode: "103", tags: ["Presta serviço"] },
    { document: "52998224725", tradeName: "José Almeida", taxRegime: "pessoa_fisica", phone: "88988882222", externalCode: "104" },
  ];
  const ownClients = own.map((c, i) => {
    const id = officeClientId(SEED_PARTNER_OFFICES.alfa, c.document);
    const doc = { ...c, officeId: SEED_PARTNER_OFFICES.alfa, status: "ativo" as const, source: "importacao" as const, createdAt: daysAgo(40 - i), createdBy: "pu_demo_ana" };
    store.add(COLLECTIONS.partnerOfficeClients, id, doc);
    return { ...doc, id, organizationId: "", updatedAt: doc.createdAt };
  });
  seedOfficeTasks(ctx, SEED_PARTNER_OFFICES.alfa, ownClients);
  await seedOfficeDrive(ctx, SEED_PARTNER_OFFICES.alfa, ownClients);
  seedClientApp(ctx, SEED_PARTNER_OFFICES.alfa, ownClients);
  seedOfficeFinance(ctx, SEED_PARTNER_OFFICES.alfa, ownClients);
  seedOfficeAssistant(ctx, SEED_PARTNER_OFFICES.alfa, ownClients);
  seedOfficeXml(ctx, SEED_PARTNER_OFFICES.alfa, ownClients);
  await seedOfficeChat(ctx, SEED_PARTNER_OFFICES.alfa, "Alfa Contabilidade", ownClients);

  // Relatórios por e-mail (seção 8.3): Ana recebe o da semana e o do mês; Bruno, o do dia; Carla ainda não ligou nenhum.
  const reports: [person: string, kind: ReportKind][] = [["pu_demo_ana", "semana"], ["pu_demo_ana", "mes"], ["pu_demo_bruno", "dia"]];
  for (const [partnerUserId, kind] of reports) {
    // O último envio antes de hoje: a data em que o período teria saído.
    const today = dateKey(new Date());
    let sentOn = "";
    for (let day = nextSendDay(kind, [], addDays(today, -62)); day < today; day = nextSendDay(kind, [{ kind, sends: [{ period: reportPeriod(kind, day).key, at: day, status: "enviado", attempts: 1 }] }], day)) sentOn = day;
    store.add(COLLECTIONS.partnerReportSubscriptions, reportSubscriptionId(SEED_PARTNER_OFFICES.alfa, partnerUserId, kind), {
      officeId: SEED_PARTNER_OFFICES.alfa,
      partnerUserId,
      kind,
      active: true,
      sends: [{ period: reportPeriod(kind, sentOn).key, at: `${sentOn}T09:01:00.000Z`, status: "enviado", attempts: 1 }],
      createdAt: daysAgo(35),
      updatedBy: partnerUserId,
    });
  }

  // Pedidos à Intercert: um cadastro de cliente aguardando decisão e uma correção já aprovada.
  store.add(COLLECTIONS.partnerRequests, "partner_request_alfa_cadastro", {
    officeId: SEED_PARTNER_OFFICES.alfa,
    kind: "cadastro",
    status: "pendente",
    requestedBy: "pu_demo_bruno",
    requestedByName: "Bruno Teixeira",
    registration: { tradeName: "Ótica Visão Clara", legalName: "Visão Clara Comércio de Óculos Ltda", document: "99887766000105", contactName: "Marina Alves", email: "marina@visaoclara.example", phone: "88999990000", city: "Crato", state: "CE" },
    note: "Cliente novo do escritório; quer emitir nota fiscal pelo sistema.",
    createdAt: daysAgo(2),
  });
  const corrected = clients[1];
  if (corrected) {
    store.add(COLLECTIONS.partnerRequests, "partner_request_alfa_correcao", {
      officeId: SEED_PARTNER_OFFICES.alfa,
      kind: "correcao",
      status: "aprovada",
      requestedBy: "pu_demo_ana",
      requestedByName: "Ana Ribeiro",
      clientId: corrected.id,
      clientName: corrected.tradeName,
      correction: { email: corrected.email ?? "financeiro@cliente.example" },
      reviewedBy: adminId,
      reviewedByName: admin?.name ?? "Intercert",
      reviewedAt: daysAgo(5),
      decisionNote: "Conferido com o cliente.",
      createdAt: daysAgo(6),
    });
  }

  // Comissões (seção 7.4, D4): regra de todos os escritórios e duas vendas indicadas pelo escritório Alfa (cadastros
  // aprovados que viraram venda). O motor do seed (seedCommissionEngine) calcula as do escritório junto com as dos
  // vendedores. Gatilho "no recebimento": o seed não tem ERP ligado para o gatilho "licença aplicada pelo ERP".
  store.add(COLLECTIONS.commissionRules, "comm_rule_parceiros_mensalidade", {
    name: "Escritórios parceiros — 10% da mensalidade",
    scope: "parceiro",
    revenueType: "recorrencia",
    mode: "percentual",
    value: 10,
    releaseCondition: "parcela",
    trigger: "pagamento",
    baseSource: "recebido",
    minTenureDays: 0,
    recurringCompetences: 12,
    releaseInstallment: 1,
    overridesDefault: true,
    active: true,
    createdBy: adminId,
    createdAt: daysAgo(400),
    updatedAt: daysAgo(400),
  });
  // Venda de sistemas pelo portal (seção 7.9): um pacote da Gestão de Produtos à venda e liberado para o escritório, com
  // as unidades do pacote de partida "Varejo essencial" no catálogo de referência; o produto do contrato é o ERP do
  // catálogo do seed. A comissão do escritório vem da regra "Escritórios parceiros — 10% da mensalidade" acima.
  const starter = ERP_PACKAGES.find((p) => p.key === "varejo_essencial")!;
  const { units } = packageUnits(referenceCatalogIndex(), starter);
  const packageAuthor = { id: adminId, name: admin?.name ?? "Administrador" };
  store.add(COLLECTIONS.productPackages, "pkg_demo_varejo_essencial", {
    name: "Varejo Essencial",
    segment: "varejo",
    description: "Frente de caixa, estoque, financeiro e notas fiscais para o varejo.",
    status: "a_venda",
    basedOn: starter.key,
    versions: [{ version: 1, validFrom: dateKey(new Date(daysAgo(60))), validTo: null, reason: "Preço de lançamento", createdAt: daysAgo(60), createdBy: packageAuthor, units, monthly: 349, setup: 990 }],
    partnerSale: { enabled: true, contractProductId: PRODUCT_IDS.erpIntersys, maxDiscountPct: 10 },
    createdAt: daysAgo(60),
    updatedAt: daysAgo(60),
    updatedBy: packageAuthor,
  });

  // Certificados vendidos pelo escritório no portal (seção 7.7): regra de demonstração da família do escritório, só para
  // a categoria certificado, sobre a adesão recebida.
  store.add(COLLECTIONS.commissionRules, "comm_rule_parceiros_certificado", {
    name: "Escritórios parceiros — 15% do certificado digital",
    scope: "parceiro",
    productCategory: "certificado",
    revenueType: "setup",
    mode: "percentual",
    value: 15,
    releaseCondition: "pagamento",
    trigger: "pagamento",
    baseSource: "recebido",
    minTenureDays: 0,
    overridesDefault: true,
    active: true,
    createdBy: adminId,
    createdAt: daysAgo(30),
    updatedAt: daysAgo(30),
  });
  const billings = store.all<Billing>(COLLECTIONS.billing);
  const paidMonthly = (contractId: string) => billings.filter((b) => b.contractId === contractId && b.type === "mensalidade" && b.status === "paga").length;
  const inCarteira = new Set(links.map((l) => l.client?.id));
  // As vendas do seed não vêm de leads: para duas delas (contrato liberado, de vendedor, com mensalidades pagas e cliente
  // fora das carteiras), o seed cria o caminho real — cadastro aprovado do escritório → lead com a indicação →
  // cliente ligado ao lead —, e o motor acha a indicação pelo lead do cliente.
  const referred = ctx.contracts
    .filter((c) => c.status === "liberado" && Boolean(c.sellerId) && !inCarteira.has(c.clientId) && paidMonthly(c.id) >= 2)
    .filter((c) => !ctx.clients.find((x) => x.doc.id === c.clientId)?.doc.leadId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .slice(0, 2);
  referred.forEach((contract, i) => {
    const seeded = ctx.clients.find((c) => c.doc.id === contract.clientId);
    const client = seeded ? store.get<Client>(COLLECTIONS.clients, seeded.doc.id) : undefined;
    if (!seeded || !client) return;
    const contact = seeded.contacts.find((c) => c.isPrimary) ?? seeded.contacts[0];
    const requestId = `partner_request_alfa_indicacao_${i + 1}`;
    const leadId = `lead_indicacao_alfa_${i + 1}`;
    const leadAt = new Date(Date.parse(contract.createdAt) - 20 * 86_400_000).toISOString();
    const sentAt = new Date(Date.parse(leadAt) - 86_400_000).toISOString();
    store.add(COLLECTIONS.leads, leadId, {
      name: contact?.name ?? "Contato do cliente",
      company: client.tradeName,
      phone: contact?.phone,
      email: contact?.email,
      city: client.address?.city,
      state: client.address?.state,
      origin: "contador",
      productInterestIds: [],
      ownerId: contract.sellerId,
      score: 70,
      temperature: "quente",
      status: "convertido",
      consent: false,
      clientId: client.id,
      notes: `Cadastrado pelo escritório parceiro Alfa Contabilidade (Bruno Teixeira) no Portal do Contador.`,
      partnerReferral: { officeId: SEED_PARTNER_OFFICES.alfa, requestId },
      createdAt: leadAt,
      updatedAt: leadAt,
    });
    client.leadId = leadId;
    store.add(COLLECTIONS.partnerRequests, requestId, {
      officeId: SEED_PARTNER_OFFICES.alfa,
      kind: "cadastro",
      status: "aprovada",
      requestedBy: "pu_demo_bruno",
      requestedByName: "Bruno Teixeira",
      registration: { tradeName: client.tradeName, legalName: client.legalName, document: client.document ?? "", contactName: contact?.name ?? "Contato do cliente", email: contact?.email, phone: contact?.phone, city: client.address?.city, state: client.address?.state },
      leadId,
      reviewedBy: adminId,
      reviewedByName: admin?.name ?? "Intercert",
      reviewedAt: leadAt,
      decisionNote: "Indicação conferida: segue para o comercial.",
      createdAt: sentAt,
    });
  });
}
