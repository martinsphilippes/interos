/**
 * Sugestões de dados do cliente no banco (npm run test:db): o que foi digitado na criação da empresa no ERP vira
 * contato e completa o cadastro (sem sobrescrever, sem duplicar), e o contrato lê as sugestões do pedido gravado.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { create, getById, list } from "@/server/db";
import { COLLECTIONS, type Client, type Contact } from "@/domain/types";
import { getClientDataSuggestions, syncErpProvisioningToClient } from "@/server/clients/data-suggestions";

const RUN = `cs${Date.now().toString(36)}`;
const CLIENT = `${RUN}_c`;
const CLIENT2 = `${RUN}_c2`;
const ACTOR = { id: `${RUN}_u`, name: "Teste" };
const BODY = {
  empresa: { email: null, telefone: "(71) 3000-1000", endereco: { logradouro: "Rua Jardim Federação", numero: "439", bairro: "Federação", municipio: "Salvador", uf: "BA", cep: "40231-060" } },
  administrador: { nome: "Philippe Silva Martins", email: "Grupoquantso@gmail.com", telefone: "71991485421" },
};

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  const base = { legalName: "Quantso Teste Ltda", tradeName: "Quantso Teste", document: "35176948000187", status: "prospect", mrr: 0, tags: [] };
  await create<Client>(COLLECTIONS.clients, { ...base, address: {} } as never, CLIENT);
  await create<Client>(COLLECTIONS.clients, { ...base, address: {} } as never, CLIENT2);
  // Pedido de criação gravado (só o que as sugestões leem).
  await create(COLLECTIONS.erpChangeRequests, { clientId: CLIENT2, kind: "provisionamento", environment: "teste", requestBody: BODY } as never, `${RUN}_chg`);
});

afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.contacts where data->>'clientId' = any(${[CLIENT, CLIENT2]})`;
  await sql`delete from interos.events where data->>'clientId' = any(${[CLIENT, CLIENT2]})`;
  await sql`delete from interos.erp_change_requests where id = ${`${RUN}_chg`}`;
  await sql`delete from interos.clients where id = any(${[CLIENT, CLIENT2]})`;
});

describe("dados da criação da empresa no ERP", () => {
  it("viram contato e completam o cadastro, sem duplicar na segunda vez", async () => {
    const client = (await getById<Client>(COLLECTIONS.clients, CLIENT))!;
    const first = await syncErpProvisioningToClient(client, BODY, ACTOR);
    expect(first.contactCreated).toBe(true);
    expect(first.filled).toEqual(["telefone", "endereço"]);
    const after = (await getById<Client>(COLLECTIONS.clients, CLIENT))!;
    expect(after.address).toMatchObject({ street: "Rua Jardim Federação", city: "Salvador", state: "BA", zip: "40231060" });
    const contacts = await list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", CLIENT]] });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ name: "Philippe Silva Martins", email: "grupoquantso@gmail.com", isPrimary: true, role: "Administrador do ERP" });

    const again = await syncErpProvisioningToClient(after, BODY, ACTOR);
    expect(again).toEqual({ filled: [], contactCreated: false });
    expect(await list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", CLIENT]] })).toHaveLength(1);
  });

  it("o contrato lê as sugestões do pedido gravado (cliente sem contato nem endereço)", async () => {
    const client = (await getById<Client>(COLLECTIONS.clients, CLIENT2))!;
    const s = await getClientDataSuggestions(client, { signers: [] });
    expect(s.contact?.value.name).toBe("Philippe Silva Martins");
    expect(s.billingEmail?.value).toBe("grupoquantso@gmail.com");
    expect(s.address?.value).toMatchObject({ street: "Rua Jardim Federação", zip: "40231060" });
  });
});
