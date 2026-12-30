/**
 * ConnectInter (seção 8.9) no banco: os arquivos das conversas no espaço do escritório. O que chega e o que sai contam
 * no DriveInter, ficam fora das pastas até alguém guardá-los e devolvem o espaço quando a conversa acaba.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));
import { getById, update } from "@/server/db";
import { docdb } from "@/server/docdb";
import { COLLECTIONS } from "@/domain/types";
import { DRIVE_TRIAL_OFFICE_BYTES, GENERAL_FOLDER, type DriveFile, type OfficeDrive } from "@/domain/partners/office-drive";
import { STORED_FILE_PENDING_TTL_MS } from "@/domain/stored-files";
import { cancelUpload, discardChatFiles, keepChatFile, putPart, saveFolder, startChatUpload, storeChatFile, sweepDrives } from "@/server/partners/drive";
import { deleteChat } from "@/server/partners/chat/organize";
import { sendMessage } from "@/server/partners/chat/send";
import { stableId } from "@/server/partners/chat/store";
import { FULL, NOW, TEAM, minutes, removeWorlds, restoreOutside, world, type World } from "./client-app-world";
import { ana, background, chatWorld, fakeMeta, hashOf, makeChat, messagesOf } from "./chat-world";

beforeEach(fakeMeta);
afterEach(restoreOutside);
afterAll(removeWorlds);

const JOANA = { kind: "cliente" as const, id: "conversa1", name: "Joana" };
const NOWHERE = { clientId: null, folder: GENERAL_FOLDER, competence: null };
const bytes = (size: number) => new Uint8Array(size).map((_, i) => (i * 7) % 253);
const file = (id: string) => getById<DriveFile>(COLLECTIONS.partnerFiles, id);
const space = async (w: World) => {
  const drive = await getById<OfficeDrive>(COLLECTIONS.partnerDrives, w.id);
  return [drive?.usedBytes ?? 0, drive?.files ?? 0];
};
const partsOf = async (id: string) => (await docdb.sql()`select count(*)::int as n from interos.partner_file_parts where data->>'fileId' = ${id}`)[0].n as number;

let received = 0;
const arrive = (w: World, data: Partial<Parameters<typeof storeChatFile>[1]> = {}) => storeChatFile(w.id, { id: stableId("teste", w.id, String(++received)), name: "comprovante.pdf", mimeType: "application/pdf", bytes: bytes(900), ...data }, JOANA);
const attach = (w: World, name: string, size: number, now?: Date) => startChatUpload(w.id, { name, size, sha256: hashOf(bytes(size)) }, w.bruno, now);

describe("anexo do computador", () => {
  it("ocupa o espaço ao começar, e o que passa do limite é recusado antes de subir", async () => {
    const w = await world({ app: false });
    const { id } = await attach(w, "guia.pdf", 3000);
    expect([await space(w), (await file(id))!.status]).toEqual([[3000, 1], "enviando"]);
    await update(COLLECTIONS.partnerDrives, w.id, { usedBytes: DRIVE_TRIAL_OFFICE_BYTES - 2999 } as never);
    await expect(attach(w, "outra.pdf", 3000)).rejects.toThrow("espaço");
    expect(await space(w)).toEqual([DRIVE_TRIAL_OFFICE_BYTES - 2999, 1]);
  });

  it("programa, arquivo vazio e grande demais não começam", async () => {
    const w = await world({ app: false });
    for (const [name, size] of [["virus.exe", 10], ["vazio.pdf", 0], ["filme.mp4", 60 * 1024 * 1024]] as const) await expect(startChatUpload(w.id, { name, size, sha256: hashOf(bytes(1)) }, w.bruno)).rejects.toThrow();
    expect(await space(w)).toEqual([0, 0]);
  });

  it("o largado no meio sai quando alguém manda outro, ou na limpeza do dia", async () => {
    const w = await world({ app: false });
    const now = new Date();
    const later = minutes(1, new Date(now.getTime() + STORED_FILE_PENDING_TTL_MS));
    const first = await attach(w, "um.pdf", 3000, minutes(-1, new Date(now.getTime() - STORED_FILE_PENDING_TTL_MS)));
    await putPart(w.id, first.id, 0, bytes(3000), w.bruno);
    const second = await attach(w, "dois.pdf", 1000, now);
    expect([await file(first.id), await partsOf(first.id), await space(w)]).toEqual([null, 0, [1000, 1]]);
    await sweepDrives(later);
    expect([await file(second.id), await space(w)]).toEqual([null, [0, 0]]);
  });

  it("depois de ir com a mensagem, cancelar o envio não apaga nada", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const { id } = await attach(w, "guia.pdf", 3000);
    await putPart(w.id, id, 0, bytes(3000), w.bruno);
    await sendMessage(w.id, { chatId: chat.id, requestId: "cliqueunico", uploadId: id }, { actor: w.bruno, responsible: false, access: TEAM });
    await cancelUpload(w.id, id, w.bruno);
    expect([(await file(id))!.status, (await messagesOf(chat))[0].file]).toEqual(["conversa", expect.objectContaining({ id, state: "pronto" })]);
    expect(await space(w)).toEqual([3000, 1]);
  });
});

describe("arquivo que chega", () => {
  it("guardar de novo, ou os dois juntos, dá um só", async () => {
    const w = await world({ app: false });
    const id = stableId("teste", w.id, "repetido");
    const [one, two] = await Promise.all([arrive(w, { id }), arrive(w, { id }).catch(() => null)]);
    const again = await arrive(w, { id });
    expect([one.id, two?.id ?? id, again.id]).toEqual([id, id, id]);
    expect([await space(w), await partsOf(id), (await file(id))!.status]).toEqual([[900, 1], 1, "conversa"]);
  });

  it("a tentativa que parou no meio é aproveitada, sem contar o espaço duas vezes", async () => {
    const w = await world({ app: false });
    const id = stableId("teste", w.id, "interrompido");
    await arrive(w, { id });
    await update(COLLECTIONS.partnerFiles, id, { status: "enviando" } as never);
    await arrive(w, { id, bytes: bytes(1200) });
    expect(await space(w)).toEqual([1200, 1]);
    expect(await file(id)).toMatchObject({ status: "conversa", size: 1200, sha256: hashOf(bytes(1200)) });
  });

  it("o que está sendo apagado não volta", async () => {
    const w = await world({ app: false });
    const { id } = await arrive(w);
    await update(COLLECTIONS.partnerFiles, id, { status: "apagando" } as never);
    await expect(arrive(w, { id })).rejects.toThrow("encerrado");
  });
});

describe("guardar no DriveInter", () => {
  const keep = (w: World, id: string, data: Partial<Parameters<typeof keepChatFile>[2]> = {}, access = FULL) => keepChatFile(w.id, id, { ...NOWHERE, name: "", fromClient: true, ...data }, w.bruno, access);

  it("vai para a pasta e o mês escolhidos, com a extensão certa e sem ocupar mais espaço", async () => {
    const w = await world({ app: false });
    const { id } = await arrive(w, { name: "documento", mimeType: "application/pdf" });
    const kept = await keep(w, id, { name: "Contrato social", clientId: w.padaria, folder: "fiscal", competence: "2026-11" });
    expect(kept).toMatchObject({ status: "ativo", name: "Contrato social.pdf", mimeType: "application/pdf", clientId: w.padaria, folder: "fiscal", competence: "2026-11", fromClient: true });
    expect(kept.log.at(-1)).toMatchObject({ byName: "Bruno", text: "Guardou da conversa do WhatsApp" });
    expect(await space(w)).toEqual([900, 1]);
    await expect(keep(w, id)).rejects.toThrow("já está no DriveInter");
  });

  it("dois com o mesmo nome no mesmo lugar ganham número", async () => {
    const w = await world({ app: false });
    const [a, b] = [await arrive(w), await arrive(w)];
    expect([(await keep(w, a.id)).name, (await keep(w, b.id)).name]).toEqual(["comprovante.pdf", "comprovante (2).pdf"]);
  });

  it("pasta reservada, cliente de outro escritório, mês torto e tipo que o DriveInter não guarda são recusados", async () => {
    const [w, other] = [await world({ app: false }), await world({ app: false })];
    await saveFolder(w.id, { name: "Sócios", restricted: true }, w.ana);
    const folder = (await getById<OfficeDrive>(COLLECTIONS.partnerDrives, w.id))!.folders[0].id;
    const { id } = await arrive(w);
    await expect(keep(w, id, { folder }, TEAM)).rejects.toThrow("Pasta não encontrada");
    await expect(keep(w, id, { clientId: other.padaria })).rejects.toThrow("Cliente não encontrado");
    await expect(keep(w, id, { competence: "2026-13" })).rejects.toThrow("Mês inválido");
    await expect(keepChatFile(other.id, id, { ...NOWHERE, name: "", fromClient: true }, other.bruno, FULL)).rejects.toThrow("não encontrado");
    const sticker = await arrive(w, { name: "figurinha.bin", mimeType: "application/octet-stream" });
    await expect(keep(w, sticker.id)).rejects.toThrow("fica só na conversa");
    expect((await file(id))!.status).toBe("conversa");
    expect(await keep(w, id, { folder })).toMatchObject({ folder });
  });
});

describe("fim da conversa", () => {
  it("devolve o espaço e apaga o conteúdo, menos o que foi guardado e o de outro escritório", async () => {
    const [w, other] = [await world({ app: false }), await world({ app: false })];
    const [gone, kept, theirs] = [await arrive(w), await arrive(w), await arrive(other)];
    await keepChatFile(w.id, kept.id, { ...NOWHERE, name: "", fromClient: true }, w.bruno, FULL);
    await discardChatFiles(w.id, [gone.id, kept.id, theirs.id, "nao-existe"]);
    expect([await file(gone.id), await partsOf(gone.id)]).toEqual([null, 0]);
    expect([(await file(kept.id))!.status, (await file(theirs.id))!.status]).toEqual(["ativo", "conversa"]);
    expect([await space(w), await space(other)]).toEqual([[900, 1], [900, 1]]);
  });

  it("no armazenamento próprio, o que o provedor não apaga na hora sai na limpeza do dia, sem voltar à tela", async () => {
    const objects = new Set<string>();
    let refuse = false;
    for (const [name, value] of Object.entries({ ENDPOINT: "https://arquivos.test/s3", REGION: "sa-east-1", BUCKET: "drive", ACCESS_KEY_ID: "id", SECRET_ACCESS_KEY: "chave" })) vi.stubEnv(`FILES_S3_${name}`, value);
    vi.stubGlobal("fetch", async (input: string, init: { method: string }) => {
      const url = new URL(input);
      const key = decodeURIComponent(url.pathname.replace(/^\/s3\/drive\/?/, ""));
      if (init.method === "PUT") return objects.add(key), new Response(null, { status: 200 });
      if (init.method === "DELETE") return refuse ? new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 }) : (objects.delete(key), new Response(null, { status: 204 }));
      const found = [...objects].filter((k) => k.startsWith(url.searchParams.get("prefix")!));
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${found.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`);
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const w = await world({ app: false });
    // Duas partes: um vídeo passa do que cabe num pedido.
    const { id } = await arrive(w, { name: "video.mp4", mimeType: "video/mp4", bytes: bytes(4 * 1024 * 1024 + 5) });
    expect([objects.size, await file(id)]).toEqual([2, expect.objectContaining({ storage: "objetos", chunkCount: 2, status: "conversa" })]);
    refuse = true;
    await discardChatFiles(w.id, [id]);
    expect([(await file(id))!.status, await space(w)]).toEqual(["apagando", [0, 0]]);
    refuse = false;
    await sweepDrives(NOW);
    expect([await file(id), objects.size]).toEqual([null, 0]);
  });
});

it("excluir a conversa leva os arquivos dela, no mesmo instante", async () => {
  const w = await chatWorld();
  const chat = await makeChat(w);
  const { id } = await attach(w, "guia.pdf", 3000);
  await putPart(w.id, id, 0, bytes(3000), w.bruno);
  await sendMessage(w.id, { chatId: chat.id, requestId: "outroclique", uploadId: id }, { actor: w.bruno, responsible: false, access: TEAM });
  await deleteChat(w.id, chat.id, ana(w));
  await Promise.all(background.splice(0));
  expect([await file(id), await partsOf(id), await space(w)]).toEqual([null, 0, [0, 0]]);
});
