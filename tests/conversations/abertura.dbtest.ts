/**
 * Abertura de atendimento no banco (npm run test:db): duas mensagens quase juntas de um número novo abrem UM só. O
 * encontro é forçado, não sorteado: logo depois da primeira leitura de uma mensagem, a outra passa inteira.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const gate = vi.hoisted(() => ({ run: undefined as (() => Promise<void>) | undefined }));
vi.mock("@/server/db", async (original) => {
  const real = await original<typeof import("@/server/db")>();
  return {
    ...real,
    list: async (...args: Parameters<typeof real.list>) => {
      const rows = await real.list(...args);
      const run = args[0] === "conversations" ? gate.run : undefined;
      gate.run = undefined; // só uma vez, e fora da mensagem que passa no meio
      await run?.();
      return rows;
    },
  };
});

import { closeDocdb, docdb } from "@/server/docdb";
import { list, update } from "@/server/db";
import { COLLECTIONS, type Conversation } from "@/domain/types";
import { contactKeyOf } from "@/domain/phone";
import { isOpenConversation } from "@/domain/conversations";
import { findOrOpenConversation } from "@/server/conversations/service";

let phone = "";
let n = 0;
const phones: string[] = [];
const open = () => findOrOpenConversation({ channel: "whatsapp", address: phone, identity: { identity: "desconhecido" } });
const close = (id: string) => update<Conversation>(COLLECTIONS.conversations, id, { status: "encerrada", closedAt: new Date().toISOString() });
const all = async () => list<Conversation>(COLLECTIONS.conversations, { where: [["contactKey", "==", contactKeyOf("whatsapp", phone)]] });

beforeEach(() => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  phone = `5584${String(Date.now() + n++).slice(-8)}`;
  phones.push(phone);
});

afterAll(async () => {
  const keys = phones.map((p) => contactKeyOf("whatsapp", p));
  await docdb.sql()`delete from interos.conversations where data->>'contactKey' = any(${keys})`;
  await closeDocdb();
});

describe("duas mensagens quase juntas do mesmo número", () => {
  it("número novo: as duas ficam no mesmo atendimento, e só uma o abre", async () => {
    let other: Awaited<ReturnType<typeof open>> | undefined;
    gate.run = async () => void (other = await open());
    const mine = await open();
    expect(other).toMatchObject({ created: true });
    expect(mine).toMatchObject({ created: false, conversation: { id: other!.conversation.id, number: other!.conversation.number } });
    expect(await all()).toHaveLength(1);
  });

  it("com atendimentos encerrados antes, também", async () => {
    for (let i = 0; i < 2; i++) await close((await open()).conversation.id);
    let other: Awaited<ReturnType<typeof open>> | undefined;
    gate.run = async () => void (other = await open());
    const mine = await open();
    expect(mine.conversation.id).toBe(other!.conversation.id);
    expect((await all()).filter(isOpenConversation)).toHaveLength(1);
    expect(await all()).toHaveLength(3);
  });

  it("a outra abriu e já foi encerrada: esta abre a sua, sem cair num atendimento encerrado", async () => {
    let other = "";
    gate.run = async () => {
      other = (await open()).conversation.id;
      await close(other);
    };
    const mine = await open();
    expect(mine.created).toBe(true);
    expect(mine.conversation.id).not.toBe(other);
    expect((await all()).filter(isOpenConversation).map((c) => c.id)).toEqual([mine.conversation.id]);
  });
});
