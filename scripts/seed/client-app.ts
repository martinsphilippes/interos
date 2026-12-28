/**
 * AppInter — dados de demonstração do escritório Alfa: o app com a marca dele, três pessoas dos clientes (a dona de duas
 * empresas, o RH que só vê a pasta de funcionários e uma convidada que ainda não entrou), os pedidos do mês e duas
 * solicitações. Os documentos que estão no app vêm de office-drive.ts. Usa as mesmas regras do sistema.
 */
import { COLLECTIONS } from "../../src/domain/types";
import { addDays } from "../../src/domain/partners/bank-calendar";
import { ASK_STARTERS, changeAsk, planAsks, ruleFromStarter, type AppAsk, type AskChange, type AskRule } from "../../src/domain/partners/client-app-asks";
import { INVITE_DAYS, type AppPerson } from "../../src/domain/partners/client-app";
import { TICKET_KIND_DEFS, withMessage, type AppTicket, type TicketMessage } from "../../src/domain/partners/client-app-tickets";
import type { OfficeClient } from "../../src/domain/partners/office-clients";
import { reservedFolders, type DriveFile, type OfficeDrive } from "../../src/domain/partners/office-drive";
import { sha256Tag } from "../../src/domain/stored-files";
import { dateKey } from "../../src/lib/format";
import { daysAgo, daysFromNow } from "./lib";
import { SEED_EXTRACT_RULE } from "./office-drive";
import type { SeedContext } from "./context";

const ANA = { id: "pu_demo_ana", name: "Ana Ribeiro" };
const JOANA = "Joana Lima";
const SLUG = "alfa-contabilidade";
const RULES = ["extrato", "notas_entrada", "folha"];

export function seedClientApp({ store }: SeedContext, officeId: string, clients: readonly OfficeClient[]): void {
  const [market, clinic, studio] = clients;
  const base = { organizationId: "", officeId, createdAt: daysAgo(20), updatedAt: daysAgo(20) };
  store.add(COLLECTIONS.partnerApps, SLUG, { officeId, name: "Alfa Contabilidade", color: "#0f766e", whatsapp: "(88) 99999-0000", invitedAt: daysAgo(18), createdAt: daysAgo(20), createdBy: ANA.id });

  const people: AppPerson[] = [
    { ...base, id: "ap_demo_joana", name: JOANA, phone: "88999991111", email: "joana@boapraca.example", clientIds: [market.id, studio.id], status: "ativo", firstAccessAt: daysAgo(17), lastAccessAt: daysAgo(1) },
    { ...base, id: "ap_demo_rita", name: "Rita Souza", email: "rh@clinicavida.example", clientIds: [clinic.id], folders: ["pessoal"], status: "ativo", firstAccessAt: daysAgo(10), lastAccessAt: daysAgo(4) },
    // O convite é só o hash: este não abre em lugar nenhum. Para testar, convide de novo pela tela.
    { ...base, id: "ap_demo_paulo", name: "Paulo Reis", email: "paulo@clinicavida.example", clientIds: [clinic.id], status: "ativo", invite: { hash: sha256Tag("0".repeat(64)), at: daysAgo(2), expiresAt: daysFromNow(INVITE_DAYS - 2), byName: ANA.name } },
  ];
  for (const { id, organizationId, ...person } of people) {
    void organizationId;
    store.add(COLLECTIONS.partnerAppPeople, id, person);
  }

  const rules: AskRule[] = ASK_STARTERS.filter((s) => RULES.includes(s.key)).map((s) => ({ ...base, ...ruleFromStarter(s), id: `partner_app_rule_alfa_${s.key}`, active: true, starterKey: s.key }));
  for (const { id, organizationId, ...rule } of rules) {
    void organizationId;
    store.add(COLLECTIONS.partnerAppAskRules, id, rule);
  }
  const today = dateKey(new Date());
  const reserved = reservedFolders(store.all<OfficeDrive>(COLLECTIONS.partnerDrives).find((d) => d.id === officeId)?.folders ?? []);
  // O escritório começou há 35 dias: os pedidos nasceram um dia de cada vez, e os que venceram já têm resposta.
  let asks: AppAsk[] = [];
  for (let day = addDays(today, -35); day <= today; day = addDays(day, 1)) {
    const at = `${day}T10:00:00.000Z`;
    asks.push(...planAsks({ today: day, at, officeId, rules, clients, people, reserved, asks }).create.map((a): AppAsk => ({ ...a, organizationId: "", createdAt: at, updatedAt: at })));
  }
  const files = store.all<DriveFile>(COLLECTIONS.partnerFiles);
  const reply = (ask: AppAsk): { by: string; change: AskChange } | null => {
    const sent = files.filter((f) => f.askId === ask.id);
    if (sent.length) return { by: JOANA, change: { kind: "receber", fileIds: sent.map((f) => f.id) } };
    if (ask.dueDate >= today) return null;
    if (ask.folder === "pessoal") return { by: ask.clientId === clinic.id ? "Rita Souza" : JOANA, change: { kind: "escrever", text: "Ninguém faltou. A Carla fez 6 horas extras no dia 14." } };
    if (ask.clientId === market.id) return { by: ANA.name, change: { kind: "receber_fora" } };
    // O Studio Norte não teve movimento no banco e ainda deve as notas.
    return ask.clientId === studio.id && ask.ruleId === SEED_EXTRACT_RULE ? { by: JOANA, change: { kind: "nao_tenho", reason: "Conta sem movimento" } } : null;
  };
  asks = asks.map((ask) => {
    const answer = reply(ask);
    const day = answer?.change.kind === "receber" ? dateKey(new Date(files.find((f) => f.askId === ask.id)!.completedAt!)) : ask.dueDate;
    const done = answer ? changeAsk(ask, answer.change, { at: `${day}T15:00:00.000Z`, today: day, byName: answer.by }) : null;
    return done && "ask" in done ? done.ask : ask;
  });
  const at = daysAgo(3);
  // Um pedido avulso, já devolvido uma vez: o caso em que o cliente precisa mandar de novo.
  const contract: AppAsk = { ...base, id: "partner_app_ask_alfa_contrato", clientId: market.id, title: "Contrato do aluguel", note: "O contrato assinado, com todas as páginas.", folder: "societario", competence: null, dueDate: today, month: today.slice(0, 7), status: "aberto", fileIds: [], log: [{ at, byName: ANA.name, text: "Pediu ao cliente" }] };
  const answered = changeAsk(contract, { kind: "escrever", text: "O contrato está com a imobiliária, mando depois." }, { at: daysAgo(2), today: dateKey(new Date(daysAgo(2))), byName: JOANA });
  const returned = "ask" in answered ? changeAsk(answered.ask, { kind: "devolver", reason: "Precisamos dele para o balanço. Consegue pedir uma cópia à imobiliária?" }, { at: daysAgo(1), today: dateKey(new Date(daysAgo(1))), byName: ANA.name }) : answered;
  for (const { id, organizationId, ...ask } of [...asks, "ask" in returned ? returned.ask : contract]) {
    void organizationId;
    store.add(COLLECTIONS.partnerAppAsks, id, ask);
  }

  const joana = { side: "cliente" as const, byId: people[0].id, byName: people[0].name };
  const ana = { side: "escritorio" as const, byId: ANA.id, byName: ANA.name };
  const tickets: [id: string, kind: AppTicket["kind"], subject: string, messages: Omit<TicketMessage, "id">[]][] = [
    ["partner_app_ticket_alfa_1", "certidao", "Certidão negativa federal para um financiamento", [
      { ...joana, at: daysAgo(3), text: "Certidão negativa federal para um financiamento. O banco pediu até sexta." },
      { ...ana, at: daysAgo(2), text: "Oi, Joana! A certidão já está sendo emitida. O banco também pediu a do FGTS?" },
    ]],
    ["partner_app_ticket_alfa_2", "funcionario", "Admissão da Carla Nunes no dia 5", [{ ...joana, at: daysAgo(1), text: "Admissão da Carla Nunes no dia 5. Vai ser caixa, com o piso da categoria. Mando os documentos dela amanhã." }]],
  ];
  for (const [id, kind, subject, messages] of tickets) {
    let ticket: AppTicket = { ...base, id, clientId: market.id, kind, department: TICKET_KIND_DEFS[kind].department, subject, status: "aberta", waiting: "escritorio", personId: people[0].id, openedByName: people[0].name, messages: [], unread: { cliente: false, escritorio: false }, lastMessageAt: messages[0].at, createdAt: messages[0].at };
    messages.forEach((m, i) => {
      const r = withMessage(ticket, { ...m, id: `m${i + 1}` });
      if ("ticket" in r) ticket = r.ticket;
    });
    const { id: ticketId, organizationId, ...data } = ticket;
    void organizationId;
    store.add(COLLECTIONS.partnerAppTickets, ticketId, data);
  }
}
