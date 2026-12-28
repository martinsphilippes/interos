/**
 * DriveInter no banco (seção 8.4): o envio só publica o que chegou inteiro, o espaço nunca é furado (nem ao mesmo
 * tempo), um escritório não alcança os arquivos do outro, a pasta reservada é só do responsável, o link mostra só o que
 * foi compartilhado e a limpeza diária devolve o espaço. Vale para os dois lugares onde o conteúdo pode ficar: o banco e
 * o armazenamento de arquivos.
 */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { create, getById, list, update } from "@/server/db";
import { closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS, type DomainEvent } from "@/domain/types";
import { addDays } from "@/domain/partners/bank-calendar";
import { officeClientId, type OfficeClient } from "@/domain/partners/office-clients";
import { DRIVE_TRIAL_OFFICE_BYTES, DRIVE_TRIAL_TOTAL_BYTES, OFFICE_OWN, SHARE_ALL_FILES, SHARE_MAX_OPENS, type DriveFile, type DrivePlace, type DriveShare, type OfficeDrive } from "@/domain/partners/office-drive";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import type { PartnerOffice, PartnerRole } from "@/domain/partners/types";
import { STORED_FILE_PENDING_TTL_MS } from "@/domain/stored-files";
import { dateKey } from "@/lib/format";
import { driveMonth, getDriveHome, listDriveFiles, listDriveShares, listDriveTrash, openableFiles, taskFiles } from "@/server/accountant-portal/drive";
import { SWEEPS } from "@/server/automations/sweeps";
import { cancelUpload, changeFiles, completeUpload, driveUsage, purgeTrash, putPart, removeFolder, saveFolder, startUpload, sweepDrives } from "@/server/partners/drive";
import { createShare, openSharedFile, revokeShare, sharedFiles } from "@/server/partners/drive-shares";
import { hashPortalToken } from "@/server/portal/token";

const RUN = `dv${Date.now().toString(36)}`;
const [A, B, S3] = ["a", "b", "s3"].map((x) => `${RUN}_${x}`);
const ANA = { kind: "parceiro" as const, id: `pu_${RUN}_ana`, name: "Ana" };
const BRUNO = { kind: "parceiro" as const, id: `pu_${RUN}_bruno`, name: "Bruno" };
/** Responsável vê as pastas reservadas; os outros, não. */
const FULL = { restricted: true };
const TEAM = { restricted: false };
const [CNPJ, CNPJ2] = ["11222333000181", "11444777000161"];
const PADARIA = officeClientId(A, CNPJ);
const OFICINA = officeClientId(A, CNPJ2);
const OF_B = officeClientId(B, CNPJ);
const NOW = new Date();
const TODAY = dateKey(NOW);
const MB = 1024 * 1024;

const scope = (officeId: string, role: PartnerRole = "responsavel") => ({ officeId, partnerUserId: ANA.id, role, submodules: new Set(["escritorio", "meus-clientes", "tarefas", "documentos"] as const) });
const homeOf = (officeId: string, role?: PartnerRole) => getDriveHome(scope(officeId, role), {});
const names = (rows: readonly { name: string }[]) => rows.map((r) => r.name).sort();
const fileOf = (id: string) => getById<DriveFile>(COLLECTIONS.partnerFiles, id);
const spaceOf = async (officeId: string) => {
  const drive = await getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId);
  return { usedBytes: drive?.usedBytes ?? 0, files: drive?.files ?? 0 };
};
const eventsOf = (officeId: string) => list<DomainEvent>(COLLECTIONS.events, { where: [["entityType", "==", "partner_office"], ["entityId", "==", officeId]] });
const tagOf = (bytes: Uint8Array) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
/** Conteúdo que não se repete por acaso: o nome entra nele. */
const bytesOf = (text: string, size?: number) => (size ? Buffer.alloc(size, `${RUN}${text}`) : Buffer.from(`${RUN}${text}`));

interface Sent {
  office?: string;
  actor?: typeof ANA;
  content?: Uint8Array;
  taskId?: string;
  now?: Date;
}
const start = (name: string, place: Partial<DrivePlace> = {}, o: Sent = {}) => {
  const content = o.content ?? bytesOf(name);
  return startUpload(o.office ?? A, { name, size: content.length, sha256: tagOf(content), clientId: null, folder: "fiscal", competence: null, taskId: o.taskId, ...place }, o.actor ?? ANA, FULL, o.now ?? NOW);
};
/** Envio completo, como o navegador faz. */
async function send(name: string, place: Partial<DrivePlace> = {}, o: Sent = {}): Promise<string> {
  const content = o.content ?? bytesOf(name);
  const { id, chunkCount, chunkSize } = await start(name, place, { ...o, content });
  for (let i = 0; i < chunkCount; i++) await putPart(o.office ?? A, id, i, content.subarray(i * chunkSize, (i + 1) * chunkSize), o.actor ?? ANA);
  if (chunkCount) await completeUpload(o.office ?? A, id, o.actor ?? ANA, FULL, o.now ?? NOW);
  return id;
}
const contentOf = async (response: Response | null) => Buffer.from(await response!.arrayBuffer());
const partsOf = async (id: string) => (await docdb.sql()`select count(*)::int as n from interos.partner_file_parts where data->>'fileId' = ${id}`)[0].n as number;

/** Armazenamento de arquivos em memória, no lugar do provedor. */
const objects = new Map<string, Buffer>();
let refuseRemoval = false;
function useObjectStorage() {
  for (const [name, value] of Object.entries({ ENDPOINT: "https://arquivos.test/s3", REGION: "sa-east-1", BUCKET: "drive", ACCESS_KEY_ID: "id", SECRET_ACCESS_KEY: "chave" })) vi.stubEnv(`FILES_S3_${name}`, value);
  vi.stubGlobal("fetch", async (input: string, init: { method: string; body?: Uint8Array }) => {
    const url = new URL(input);
    const key = decodeURIComponent(url.pathname.replace(/^\/s3\/drive\/?/, ""));
    if (init.method === "PUT") {
      objects.set(key, Buffer.from(init.body!));
      return new Response(null, { status: 200 });
    }
    if (init.method === "DELETE") {
      if (refuseRemoval) return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    if (key) return objects.has(key) ? new Response(new Uint8Array(objects.get(key)!)) : new Response(null, { status: 404 });
    const found = [...objects.keys()].filter((k) => k.startsWith(url.searchParams.get("prefix")!));
    return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${found.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`);
  });
}

beforeAll(async () => {
  for (const id of [A, B, S3]) await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name: `Escritório ${id}`, document: "45678912000155", kind: "contabil", status: "ativo", submodules: ["meus-clientes", "tarefas", "documentos"] }, id);
  for (const [office, document, tradeName] of [[A, CNPJ, "Padaria Central"], [A, CNPJ2, "Oficina Boa Vista"], [B, CNPJ, "Padaria do B"]]) {
    await create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId: office, document, tradeName, status: "ativo", source: "manual" }, officeClientId(office, document));
  }
  for (const office of [A, B]) await create(COLLECTIONS.partnerTasks, { officeId: office, title: "Entregar DAS" } as Partial<OfficeTask> as never, `${office}_tarefa`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  refuseRemoval = false;
});
afterAll(async () => {
  const sql = docdb.sql();
  const like = `${RUN}%`;
  await sql`delete from interos.partner_file_parts where data->>'fileId' in (select id from interos.partner_files where data->>'officeId' like ${like})`;
  for (const table of ["partner_files", "partner_shares", "partner_office_clients", "partner_tasks"]) await sql`delete from ${sql(`interos.${table}`)} where data->>'officeId' like ${like}`;
  await sql`delete from interos.partner_drives where id like ${like}`;
  await sql`delete from interos.partner_offices where id like ${like}`;
  await sql`delete from interos.events where data->>'entityId' like ${like}`;
  await closeDocdb();
});

describe("envio", () => {
  it("em partes: só aparece depois de conferido, e volta igual", async () => {
    const content = bytesOf("balancete", 2 * MB + 5);
    const upload = await start("Balancete.pdf", { clientId: PADARIA, folder: "contabil", competence: "2026-11" }, { content });
    expect(upload).toMatchObject({ chunkSize: 2 * MB, chunkCount: 2 });
    // O espaço é reservado na abertura: ninguém o ocupa enquanto o arquivo sobe.
    expect(await spaceOf(A)).toEqual({ usedBytes: content.length, files: 1 });
    await expect(putPart(A, upload.id, 0, content.subarray(0, 100), ANA)).rejects.toThrow("A parte 1 de 2 chegou incompleta");
    await expect(putPart(A, upload.id, 2, content.subarray(0, 5), ANA)).rejects.toThrow("Parte do arquivo inválida");
    await putPart(A, upload.id, 1, content.subarray(2 * MB), ANA);
    await expect(completeUpload(A, upload.id, ANA, FULL)).rejects.toThrow("Falta a parte 1 de 2");
    await putPart(A, upload.id, 0, content.subarray(0, 2 * MB), ANA);
    // A resposta se perdeu e o navegador mandou de novo: não duplica.
    await putPart(A, upload.id, 0, content.subarray(0, 2 * MB), ANA);
    expect(await partsOf(upload.id)).toBe(2);
    expect(await listDriveFiles(scope(A), await homeOf(A), { page: 1 })).toMatchObject({ total: 0 });
    expect(await openableFiles(scope(A), [upload.id], { trash: true })).toEqual([]);

    expect(await completeUpload(A, upload.id, ANA, FULL)).toEqual({ id: upload.id, name: "Balancete.pdf", repeated: false });
    expect(await completeUpload(A, upload.id, ANA, FULL)).toMatchObject({ repeated: true });
    const { rows } = await listDriveFiles(scope(A), await homeOf(A), { page: 1 });
    expect(rows).toMatchObject([{ name: "Balancete.pdf", place: "Padaria Central · Contábil · 11/2026", sentBy: "Ana", log: [{ byName: "Ana", text: "Enviou o arquivo" }] }]);
    const { token } = await createShare(A, { fileIds: [upload.id], days: 7 }, ANA, FULL);
    expect((await contentOf(await openSharedFile(token, upload.id, true))).equals(content)).toBe(true);
  });

  it("o que chega diferente do original é descartado e o espaço volta", async () => {
    const before = await spaceOf(A);
    const [content, other] = [bytesOf("certo"), bytesOf("trocado").subarray(0, bytesOf("certo").length)];
    const { id } = await start("Trocado.pdf", {}, { content });
    await putPart(A, id, 0, other, ANA);
    await expect(completeUpload(A, id, ANA, FULL)).rejects.toThrow("chegou diferente do original");
    expect(await fileOf(id)).toBeNull();
    expect(await partsOf(id)).toBe(0);
    expect(await spaceOf(A)).toEqual(before);
  });

  it("só quem abriu o envio manda as partes, conclui ou cancela", async () => {
    const before = await spaceOf(A);
    const { id } = await start("Meu.pdf");
    for (const [office, actor] of [[A, BRUNO], [B, ANA]] as const) {
      await expect(putPart(office, id, 0, bytesOf("Meu.pdf"), actor)).rejects.toThrow("Arquivo não encontrado");
      await expect(completeUpload(office, id, actor, FULL)).rejects.toThrow("Arquivo não encontrado");
      await expect(cancelUpload(office, id, actor)).rejects.toThrow("Arquivo não encontrado");
    }
    await cancelUpload(A, id, ANA);
    expect(await spaceOf(A)).toEqual(before);
    await expect(putPart(A, id, 0, bytesOf("Meu.pdf"), ANA)).rejects.toThrow("Arquivo não encontrado");
  });

  it("cliente, tarefa, pasta e mês precisam ser do escritório; programa e certificado não entram", async () => {
    await expect(start("x.pdf", { clientId: OF_B })).rejects.toThrow("Cliente não encontrado");
    await expect(start("x.pdf", {}, { taskId: `${B}_tarefa` })).rejects.toThrow("Tarefa não encontrada");
    await expect(start("x.pdf", { folder: "nao-existe" })).rejects.toThrow("Pasta não encontrada");
    await expect(start("x.pdf", { competence: "2026-13" })).rejects.toThrow("Mês inválido");
    await expect(start("x.exe")).rejects.toThrow("não são aceitos");
    await expect(start("cliente.pfx")).rejects.toThrow("Certificado digital não é guardado aqui");
    await expect(startUpload(A, { name: "x.pdf", size: 10, sha256: "abc", clientId: null, folder: "fiscal", competence: null }, ANA, FULL)).rejects.toThrow("não conseguiu ler o arquivo");
  });

  it("o mesmo arquivo no mesmo lugar não sobe de novo; em outro lugar, sobe", async () => {
    const content = bytesOf("guia repetida");
    const place = { clientId: PADARIA, competence: "2026-11" };
    const id = await send("Guia.pdf", place, { content });
    expect(await start("Guia de novo.pdf", place, { content })).toMatchObject({ id, chunkCount: 0 });
    // Anexar à tarefa um arquivo que já estava guardado só faz a ligação.
    expect(await start("Guia.pdf", place, { content, taskId: `${A}_tarefa` })).toMatchObject({ id, chunkCount: 0 });
    expect((await taskFiles(scope(A), `${A}_tarefa`)).map((f) => f.id)).toEqual([id]);
    expect(await taskFiles(scope(B), `${A}_tarefa`)).toEqual([]);
    expect((await start("Guia.pdf", { ...place, competence: "2026-10" }, { content })).id).not.toBe(id);
  });

  it("nomes repetidos ao mesmo tempo ganham número, sem trocar um pelo outro", async () => {
    const ids = await Promise.all([1, 2, 3].map((n) => send("DAS.pdf", { clientId: OFICINA }, { content: bytesOf(`das ${n}`), actor: n === 2 ? BRUNO : ANA })));
    expect(names((await Promise.all(ids.map(fileOf))) as DriveFile[])).toEqual(["DAS (2).pdf", "DAS (3).pdf", "DAS.pdf"]);
  });

  it("envios ao mesmo tempo nunca passam do espaço, e o de teste é de todos os escritórios", async () => {
    const free = 100;
    await update<OfficeDrive>(COLLECTIONS.partnerDrives, A, { usedBytes: DRIVE_TRIAL_OFFICE_BYTES - free });
    const results = await Promise.allSettled([1, 2, 3].map((n) => start(`Cheio ${n}.pdf`, {}, { content: bytesOf(`cheio ${n}`, 60) })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toContain("O espaço do escritório acabou");
    expect((await spaceOf(A)).usedBytes).toBe(DRIVE_TRIAL_OFFICE_BYTES - free + 60);
    const opened = results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ id: string }>;
    await cancelUpload(A, opened.value.id, ANA);

    await update<OfficeDrive>(COLLECTIONS.partnerDrives, A, { usedBytes: DRIVE_TRIAL_TOTAL_BYTES });
    await expect(start("Do B.pdf", {}, { office: B })).rejects.toThrow("O espaço de teste do DriveInter acabou");
    const real = (await list<DriveFile>(COLLECTIONS.partnerFiles, { where: [["officeId", "==", A]] })).reduce((sum, f) => sum + f.size, 0);
    await update<OfficeDrive>(COLLECTIONS.partnerDrives, A, { usedBytes: real });
  });
});

describe("pastas e organização", () => {
  let reserved = "";
  let secret = "";

  it("a pasta reservada só existe para o responsável", async () => {
    await saveFolder(A, { name: "Sócios", restricted: true }, ANA);
    await expect(saveFolder(A, { name: "socios", restricted: false }, ANA)).rejects.toThrow("Já existe a pasta");
    await expect(saveFolder(A, { name: "Fiscal", restricted: false }, ANA)).rejects.toThrow("Já existe a pasta");
    const boss = await homeOf(A);
    reserved = boss.own[0].id;
    secret = await send("Retirada dos sócios.pdf", { clientId: PADARIA, folder: reserved, competence: "2026-11" });
    const team = await homeOf(A, "operador");
    expect(boss.folders.map((f) => f.label)).toContain("Sócios");
    expect(team.folders.map((f) => f.label)).not.toContain("Sócios");
    expect(team.own).toEqual([]);

    for (const [role, sees] of [["responsavel", true], ["operador", false], ["consulta", false]] as const) {
      const home = await homeOf(A, role);
      const found = async (q: Parameters<typeof listDriveFiles>[2]) => names((await listDriveFiles(scope(A, role), home, q)).rows).includes("Retirada dos sócios.pdf");
      expect(await found({ page: 1 })).toBe(sees);
      expect(await found({ page: 1, q: "retirada" })).toBe(sees);
      expect(await found({ page: 1, clientId: PADARIA })).toBe(sees);
      expect(await found({ page: 1, folder: reserved })).toBe(sees);
      expect(await openableFiles(scope(A, role), [secret], { trash: true })).toHaveLength(sees ? 1 : 0);
      const month = (await driveMonth(scope(A, role), home, "2026-11")).find((r) => r.id === PADARIA)!;
      expect(month.counts[reserved]).toBe(sees ? 1 : undefined);
    }
    await expect(startUpload(A, { name: "x.pdf", size: 5, sha256: tagOf(bytesOf("x")), clientId: null, folder: reserved, competence: null }, BRUNO, TEAM)).rejects.toThrow("Pasta não encontrada");
    await expect(changeFiles(A, [secret], { kind: "mover", folder: "fiscal" }, BRUNO, TEAM)).rejects.toThrow("Arquivo não encontrado");
    await expect(createShare(A, { fileIds: [secret], days: 7 }, BRUNO, TEAM)).rejects.toThrow("não está mais disponível");
  });

  it("mover, renomear e excluir em lote; o de outro escritório fica de fora", async () => {
    const [one, two] = [await send("Extrato.pdf", {}, { content: bytesOf("e1") }), await send("Recibo.pdf", {}, { content: bytesOf("r1") })];
    const ofB = await send("Do outro.pdf", {}, { office: B });
    const outcome = await changeFiles(A, [one, two, ofB], { kind: "mover", clientId: OFICINA, folder: "contabil", competence: "2026-10" }, BRUNO, TEAM);
    expect(outcome).toEqual({ changed: 2, refused: [{ name: "Arquivo", reason: "Arquivo não encontrado. Recarregue a página." }] });
    expect(await fileOf(one)).toMatchObject({ clientId: OFICINA, folder: "contabil", competence: "2026-10", log: [{}, { byName: "Bruno", text: "Moveu para Oficina Boa Vista · Contábil · 10/2026" }] });
    expect(await fileOf(ofB)).toMatchObject({ clientId: null, folder: "fiscal", status: "ativo" });
    await expect(changeFiles(A, [ofB], { kind: "excluir" }, ANA, FULL)).rejects.toThrow("Arquivo não encontrado");
    await expect(changeFiles(A, [one], { kind: "mover", clientId: OF_B }, ANA, FULL)).rejects.toThrow("Cliente não encontrado");

    // Quem renomeia escolheu o nome: avisa. Quem move para onde já existe ganha número.
    await expect(changeFiles(A, [one], { kind: "renomear", name: "recibo" }, ANA, FULL)).rejects.toThrow('Já existe "recibo.pdf" neste lugar');
    await changeFiles(A, [one], { kind: "renomear", name: "Extrato Itaú" }, ANA, FULL);
    expect(await fileOf(one)).toMatchObject({ name: "Extrato Itaú.pdf" });
    const twin = await send("Extrato Itaú.pdf", {}, { content: bytesOf("e2") });
    await changeFiles(A, [twin], { kind: "mover", clientId: OFICINA, folder: "contabil", competence: "2026-10" }, ANA, FULL);
    expect(await fileOf(twin)).toMatchObject({ name: "Extrato Itaú (2).pdf" });
    expect(names((await listDriveFiles(scope(A), await homeOf(A), { page: 1, q: "itau outubro" })).rows)).toEqual(["Extrato Itaú (2).pdf", "Extrato Itaú.pdf"]);
    expect(names((await listDriveFiles(scope(A), await homeOf(A), { page: 1, q: "oficina itau" })).rows)).toHaveLength(2);
  });

  it("lixeira: some das telas, continua ocupando espaço, volta e só então pode ser apagado de vez", async () => {
    const before = await spaceOf(A);
    const content = bytesOf("lixo");
    const id = await send("Lixo.pdf", { clientId: PADARIA }, { content });
    await expect(purgeTrash(A, [id], ANA)).rejects.toThrow("Só arquivos da lixeira");
    await changeFiles(A, [id], { kind: "excluir" }, BRUNO, TEAM, NOW);
    expect(await fileOf(id)).toMatchObject({ status: "lixeira", trashedByName: "Bruno", purgeOn: addDays(TODAY, 30) });
    expect((await listDriveFiles(scope(A), await homeOf(A), { page: 1, clientId: PADARIA })).rows.map((r) => r.id)).not.toContain(id);
    expect((await listDriveTrash(scope(A), await homeOf(A), 1)).rows.map((r) => r.id)).toEqual([id]);
    expect(await openableFiles(scope(A), [id], { trash: false })).toEqual([]);
    expect(await openableFiles(scope(A), [id], { trash: true })).toHaveLength(1);
    expect(await spaceOf(A)).toEqual({ usedBytes: before.usedBytes + content.length, files: before.files + 1 });

    // Enquanto ele estava fora, outro tomou o nome: volta com número.
    await send("Lixo.pdf", { clientId: PADARIA }, { content: bytesOf("lixo novo") });
    await changeFiles(A, [id], { kind: "restaurar" }, ANA, FULL);
    expect(await fileOf(id)).toMatchObject({ status: "ativo", name: "Lixo (2).pdf" });
    expect((await fileOf(id))?.purgeOn).toBeUndefined();

    await changeFiles(A, [id], { kind: "excluir" }, ANA, FULL, NOW);
    await expect(purgeTrash(B, [id], ANA)).rejects.toThrow("Só arquivos da lixeira");
    expect(await purgeTrash(A, "tudo", ANA)).toEqual({ purged: 1, more: false });
    expect(await fileOf(id)).toBeNull();
    expect(await partsOf(id)).toBe(0);
    await expect(purgeTrash(A, "tudo", ANA)).rejects.toThrow("A lixeira já está vazia");
  });

  it("pasta com arquivo não é excluída, e a reservada também não com arquivo na lixeira", async () => {
    await expect(removeFolder(A, reserved, ANA)).rejects.toThrow("A pasta tem 1 arquivo(s)");
    await changeFiles(A, [secret], { kind: "excluir" }, ANA, FULL, NOW);
    expect((await listDriveTrash(scope(A, "operador"), await homeOf(A, "operador"), 1)).rows).toEqual([]);
    await expect(removeFolder(A, reserved, ANA)).rejects.toThrow("A pasta reservada ainda tem 1 arquivo(s) na lixeira");
    await purgeTrash(A, [secret], ANA);
    await removeFolder(A, reserved, ANA);
    await expect(removeFolder(A, reserved, ANA)).rejects.toThrow("Pasta não encontrada");

    // Pasta comum: o que ficou na lixeira volta em "Geral".
    await saveFolder(A, { name: "Contratos", restricted: false }, ANA);
    const folder = (await homeOf(A)).own[0].id;
    const id = await send("Contrato antigo.pdf", { folder });
    await changeFiles(A, [id], { kind: "excluir" }, ANA, FULL, NOW);
    await removeFolder(A, folder, ANA);
    await changeFiles(A, [id], { kind: "restaurar" }, ANA, FULL);
    expect(await fileOf(id)).toMatchObject({ folder: "outro", status: "ativo" });
  });

  it("sem filtro a lista mostra os últimos meses; com cliente ou busca, tudo", async () => {
    const old = await send("Antigo.pdf", { clientId: PADARIA }, { now: new Date(NOW.getTime() - 200 * 86_400_000) });
    const home = await homeOf(A);
    const recent = await listDriveFiles(scope(A), home, { page: 1 });
    expect(recent.recent).toBe(true);
    expect(recent.rows.map((r) => r.id)).not.toContain(old);
    for (const q of [{ clientId: PADARIA }, { q: "antigo" }]) expect((await listDriveFiles(scope(A), home, { page: 1, ...q })).rows.map((r) => r.id)).toContain(old);
    const own = await listDriveFiles(scope(A), home, { page: 1, clientId: OFFICE_OWN });
    expect(own.total).toBeGreaterThan(0);
    expect(own.rows.every((r) => r.clientId === null)).toBe(true);
    // Página além do fim mostra a última.
    expect((await listDriveFiles(scope(A), home, { page: 99 })).page).toBe(1);
  });
});

describe("link para o cliente", () => {
  it("abre só o que foi escolhido, até a data, e deixa de valer ao ser cancelado", async () => {
    const [guide, note, other] = [await send("Guia nov.pdf", { clientId: PADARIA }), await send("Nota.xml", { clientId: PADARIA }), await send("Interno.pdf", { clientId: PADARIA })];
    const share = await createShare(A, { fileIds: [guide, note], days: 7 }, ANA, FULL, NOW);
    expect(share).toMatchObject({ names: ["Guia nov.pdf", "Nota.xml"], clientId: PADARIA, expiresOn: addDays(TODAY, 7) });
    // O banco guarda só o resumo do endereço.
    const stored = await getById<DriveShare>(COLLECTIONS.partnerShares, hashPortalToken(share.token));
    expect(JSON.stringify(stored)).not.toContain(share.token);

    expect((await sharedFiles(share.token, NOW))?.files.map((f) => f.name)).toEqual(["Guia nov.pdf", "Nota.xml"]);
    expect(await openSharedFile(share.token, other, false, NOW)).toBeNull();
    const opened = await openSharedFile(share.token, guide, false, NOW);
    expect(opened?.headers.get("content-disposition")).toMatch(/^inline/);
    expect((await openSharedFile(share.token, note, false, NOW))?.headers.get("content-disposition")).toMatch(/^attachment/);
    const zip = await openSharedFile(share.token, SHARE_ALL_FILES, false, NOW);
    expect((await contentOf(zip)).length).toBe(Number(zip!.headers.get("content-length")));
    const row = (await listDriveShares(scope(A), await homeOf(A))).find((s) => s.id === hashPortalToken(share.token))!;
    expect(row).toMatchObject({ title: "Guia nov.pdf e mais 1", clientName: "Padaria Central", files: 2, opens: 3, state: "ativo" });

    // O arquivo excluído some do link; a data passada e o cancelamento encerram.
    await changeFiles(A, [note], { kind: "excluir" }, ANA, FULL, NOW);
    expect((await sharedFiles(share.token, NOW))?.files.map((f) => f.id)).toEqual([guide]);
    expect(await openSharedFile(share.token, note, false, NOW)).toBeNull();
    expect(await sharedFiles(share.token, new Date(NOW.getTime() + 7 * 86_400_000))).not.toBeNull();
    expect(await sharedFiles(share.token, new Date(NOW.getTime() + 8 * 86_400_000))).toBeNull();
    await expect(revokeShare(B, row.id, ANA, FULL)).rejects.toThrow("Link não encontrado");
    await revokeShare(A, row.id, ANA, FULL);
    expect(await sharedFiles(share.token, NOW)).toBeNull();
    expect(await openSharedFile(share.token, guide, false, NOW)).toBeNull();
  });

  it("não vale com o módulo desligado, o escritório suspenso, aberturas demais ou endereço inventado", async () => {
    const id = await send("Aberto.pdf");
    const { token } = await createShare(A, { fileIds: [id], days: 30 }, ANA, FULL, NOW);
    const works = async () => (await sharedFiles(token, NOW)) !== null;
    expect(await works()).toBe(true);
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, A, { submodules: ["meus-clientes"] });
    expect(await works()).toBe(false);
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, A, { submodules: ["meus-clientes", "tarefas", "documentos"], status: "suspenso" });
    expect(await works()).toBe(false);
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, A, { status: "ativo" });
    await update<DriveShare>(COLLECTIONS.partnerShares, hashPortalToken(token), { opens: SHARE_MAX_OPENS });
    expect(await works()).toBe(false);
    for (const invented of ["", "x", "a".repeat(43), hashPortalToken(token)]) expect(await sharedFiles(invented, NOW)).toBeNull();
    await expect(createShare(A, { fileIds: [id], days: 365 }, ANA, FULL)).rejects.toThrow("até quando o link vale");
    await expect(createShare(B, { fileIds: [id], days: 7 }, ANA, FULL)).rejects.toThrow("não está mais disponível");
  });

  it("link com arquivo de pasta reservada não aparece para a equipe nem pode ser cancelado por ela", async () => {
    await saveFolder(A, { name: "Diretoria", restricted: true }, ANA);
    const folder = (await homeOf(A)).own.find((f) => f.name === "Diretoria")!.id;
    const { token } = await createShare(A, { fileIds: [await send("Reservado.pdf", { folder })], days: 7 }, ANA, FULL);
    const id = hashPortalToken(token);
    expect((await listDriveShares(scope(A), await homeOf(A))).map((s) => s.id)).toContain(id);
    expect((await listDriveShares(scope(A, "operador"), await homeOf(A, "operador"))).map((s) => s.id)).not.toContain(id);
    await expect(revokeShare(A, id, BRUNO, TEAM)).rejects.toThrow("Link não encontrado");
    // Também quando o arquivo só foi para a pasta reservada depois de mandado.
    const later = await send("Vira reservado.pdf");
    const link = hashPortalToken((await createShare(A, { fileIds: [later], days: 7 }, BRUNO, TEAM)).token);
    const seen = async () => (await listDriveShares(scope(A, "operador"), await homeOf(A, "operador"))).some((s) => s.id === link);
    expect(await seen()).toBe(true);
    await changeFiles(A, [later], { kind: "mover", folder }, ANA, FULL);
    expect(await seen()).toBe(false);
  });
});

describe("armazenamento de arquivos e limpeza diária", () => {
  it("no armazenamento, cada escritório tem a sua pasta, e apagar leva todas as partes", async () => {
    useObjectStorage();
    const content = bytesOf("grande", 4 * MB + 3);
    const id = await send("Grande.pdf", {}, { office: S3, content });
    expect(await fileOf(id)).toMatchObject({ storage: "objetos", chunkCount: 2 });
    expect([...objects.keys()].map((k) => k.split("/").slice(1, 3))).toEqual([[S3, id], [S3, id]]);
    expect(await partsOf(id)).toBe(0);
    const { token } = await createShare(S3, { fileIds: [id], days: 7 }, ANA, FULL);
    expect((await contentOf(await openSharedFile(token, id, true))).equals(content)).toBe(true);
    // Armazenamento desligado com arquivos lá: o motivo aparece antes de começar o download, e a abertura não conta.
    vi.stubEnv("FILES_S3_BUCKET", "");
    for (const which of [id, SHARE_ALL_FILES]) await expect(openSharedFile(token, which, true)).rejects.toThrow("está desligado");
    vi.stubEnv("FILES_S3_BUCKET", "drive");
    expect(await getById<DriveShare>(COLLECTIONS.partnerShares, hashPortalToken(token))).toMatchObject({ opens: 1 });
    expect(await driveUsage({ id: S3, driveQuotaGb: 5 })).toEqual({ usedBytes: content.length, files: 1, quota: 5 * 1024 ** 3, storage: "objetos" });
    // O que já estava no banco continua abrindo depois de ligar o armazenamento.
    const [old] = (await listDriveFiles(scope(A), await homeOf(A), { page: 1, q: "balancete" })).rows;
    const link = await createShare(A, { fileIds: [old.id], days: 7 }, ANA, FULL);
    expect((await contentOf(await openSharedFile(link.token, old.id, true))).length).toBe(2 * MB + 5);

    await changeFiles(S3, [id], { kind: "excluir" }, ANA, FULL);
    await purgeTrash(S3, "tudo", ANA);
    expect(objects.size).toBe(0);
    expect(await spaceOf(S3)).toEqual({ usedBytes: 0, files: 0 });
  });

  it("a limpeza descarta envio largado e lixeira vencida; o que o provedor recusar sai no dia seguinte", async () => {
    useObjectStorage();
    const kept = await send("Fica.pdf", {}, { office: S3 });
    const recent = await start("Subindo.pdf", {}, { office: S3 });
    const abandoned = await start("Largado.pdf", {}, { office: S3, now: new Date(NOW.getTime() - STORED_FILE_PENDING_TTL_MS - 1000), actor: BRUNO });
    const [due, waiting] = [await send("Vencido.pdf", {}, { office: S3 }), await send("Esperando.pdf", {}, { office: S3 })];
    await changeFiles(S3, [due], { kind: "excluir" }, ANA, FULL, new Date(NOW.getTime() - 31 * 86_400_000));
    await changeFiles(S3, [waiting], { kind: "excluir" }, ANA, FULL, NOW);
    const oldShare = await createShare(S3, { fileIds: [kept], days: 7 }, ANA, FULL, new Date(NOW.getTime() - 120 * 86_400_000));

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    refuseRemoval = true;
    const first = await sweepDrives(NOW);
    expect(first).toMatchObject({ purged: 1, failed: 1, pending: false });
    expect(first.shares).toBeGreaterThanOrEqual(1);
    // Some das telas e devolve o espaço mesmo com o provedor recusando; o registro fica para tentar de novo.
    expect(await fileOf(due)).toMatchObject({ status: "apagando" });
    expect(await spaceOf(S3)).toMatchObject({ files: 3 });
    expect(await getById(COLLECTIONS.partnerShares, hashPortalToken(oldShare.token))).toBeNull();
    // O envio largado saiu quando alguém do escritório abriu outro ou, no máximo, na limpeza.
    expect(await fileOf(abandoned.id)).toBeNull();

    refuseRemoval = false;
    expect(await sweepDrives(NOW)).toMatchObject({ purged: 0, failed: 0 });
    expect(await fileOf(due)).toBeNull();
    for (const id of [kept, recent.id, waiting]) expect(await fileOf(id)).not.toBeNull();
    expect((await SWEEPS.documentos_escritorios(NOW)).summary).toContain("0 arquivo(s) saiu(ram) da lixeira");
  });
});

it("a auditoria conta o que foi feito, sem nome de arquivo nem de cliente", async () => {
  const events = (await eventsOf(A)).filter((e) => e.type === "partner.documents_changed");
  expect(new Set(events.map((e) => e.payload?.action))).toEqual(new Set(["compartilhar", "cancelar_link", "pasta_criar", "pasta_excluir", "excluir", "apagar"]));
  const text = JSON.stringify(events);
  for (const word of ["Balancete", "Guia nov", "Retirada", "Padaria", "Sócios"]) expect(text).not.toContain(word);
});
