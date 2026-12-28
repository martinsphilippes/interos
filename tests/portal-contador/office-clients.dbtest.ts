/**
 * Portal do Contador no banco — clientes próprios do escritório (seção 8.1): isolamento entre escritórios, importação
 * (idempotente, sem apagar dado com célula vazia), auditoria sem dado do cliente e indicação à Intercert.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { create, getById, list } from "@/server/db";
import { closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS, type DomainEvent } from "@/domain/types";
import { officeClientId, type OfficeClient } from "@/domain/partners/office-clients";
import type { PartnerOffice, PartnerRequest } from "@/domain/partners/types";
import { listOfficeClients } from "@/server/accountant-portal/office-clients";
import { createOfficeClient, importOfficeClients, referOfficeClient, setOfficeClientStatus, updateOfficeClient } from "@/server/partners/office-clients";

const RUN = `oc${Date.now().toString(36)}`;
const A = `${RUN}_a`;
const B = `${RUN}_b`;
const CNPJ = "11222333000181";
const CPF = "52998224725";
const ACTOR = { kind: "parceiro" as const, id: `pu_${RUN}`, name: "Ana" };
const scope = (officeId: string) => ({ officeId, partnerUserId: ACTOR.id, role: "responsavel" as const, submodules: new Set(["escritorio", "meus-clientes"] as const) });

beforeAll(async () => {
  for (const id of [A, B]) await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name: id, document: "45678912000155", kind: "contabil", status: "ativo", submodules: ["meus-clientes"] }, id);
});
afterAll(async () => {
  const sql = docdb.sql();
  await sql`delete from interos.partner_office_clients where data->>'officeId' like ${RUN + "%"}`;
  await sql`delete from interos.partner_requests where data->>'officeId' like ${RUN + "%"}`;
  await sql`delete from interos.events where data->'payload'->>'officeId' like ${RUN + "%"}`;
  await sql`delete from interos.partner_offices where id like ${RUN + "%"}`;
  await closeDocdb();
});

describe("clientes próprios do escritório", () => {
  it("o mesmo documento existe em dois escritórios sem um ver ou alterar o do outro", async () => {
    const a = await createOfficeClient(A, { document: CNPJ, tradeName: "Padaria A", contactName: "Rita", phone: "88 1" }, ACTOR);
    await createOfficeClient(B, { document: CNPJ, tradeName: "Padaria B" }, ACTOR);
    await expect(createOfficeClient(A, { document: CNPJ, tradeName: "Outra" }, ACTOR)).rejects.toThrow(/já está cadastrado/);
    expect((await listOfficeClients(scope(A))).map((c) => c.tradeName)).toEqual(["Padaria A"]);
    await expect(updateOfficeClient(B, a.id, { tradeName: "Invasão" }, ACTOR)).rejects.toThrow(/não encontrado/);
    await expect(setOfficeClientStatus(B, a.id, "inativo", ACTOR)).rejects.toThrow(/não encontrado/);
    await expect(referOfficeClient(B, a.id, undefined, ACTOR)).rejects.toThrow(/não encontrado/);
  });

  it("editar apaga o campo esvaziado e nunca troca o documento", async () => {
    const id = officeClientId(B, CNPJ);
    await updateOfficeClient(B, id, { tradeName: "Padaria B", city: "Crato", state: "CE" }, ACTOR);
    await updateOfficeClient(B, id, { tradeName: "Padaria B2", city: "", document: CPF }, ACTOR);
    const doc = await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, id);
    expect(doc).toMatchObject({ tradeName: "Padaria B2", document: CNPJ });
    expect(doc).not.toHaveProperty("city");
  });

  it("importa, repete sem duplicar e atualiza só quando pedido, sem apagar com célula vazia", async () => {
    const rows = [{ document: CNPJ, tradeName: "Padaria Nova" }, { document: CPF, tradeName: "Zé", taxRegime: "PF" }, { document: CPF, tradeName: "Zé" }, { document: "1", tradeName: "Ruim" }];
    expect(await importOfficeClients(A, rows, { updateExisting: false }, ACTOR)).toEqual({ created: 1, updated: 0, unchanged: 0, skipped: 2, failed: 1 });
    expect(await importOfficeClients(A, rows, { updateExisting: true }, ACTOR)).toEqual({ created: 0, updated: 1, unchanged: 1, skipped: 1, failed: 1 });
    expect(await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, officeClientId(A, CNPJ))).toMatchObject({ tradeName: "Padaria Nova", contactName: "Rita", status: "ativo", source: "manual" });
    expect(await listOfficeClients(scope(A))).toHaveLength(2);
    expect(await listOfficeClients(scope(B))).toHaveLength(1);
  });

  it("nada vira lead nem pedido até indicar; a indicação leva os dados e marca o cliente", async () => {
    const requests = () => list<PartnerRequest>(COLLECTIONS.partnerRequests, { where: [["officeId", "==", A]] });
    expect(await requests()).toHaveLength(0);
    await expect(referOfficeClient(A, officeClientId(A, CPF), undefined, ACTOR)).rejects.toThrow(/contato/);
    await referOfficeClient(A, officeClientId(A, CNPJ), "Quer emitir nota", ACTOR);
    expect((await requests())[0]).toMatchObject({ kind: "cadastro", status: "pendente", registration: { document: CNPJ, contactName: "Rita" } });
    expect((await listOfficeClients(scope(A))).find((c) => c.document === CNPJ)?.referredAt).toBeTruthy();
  });

  it("a auditoria que a Intercert lê não traz nome nem documento de cliente", async () => {
    const events = (await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "partner.office_clients_changed"]] })).filter((e) => String(e.payload.officeId).startsWith(RUN));
    expect(events.length).toBeGreaterThan(4);
    expect(JSON.stringify(events)).not.toMatch(/Padaria|Zé|11222333|52998224|Rita/);
  });
});
