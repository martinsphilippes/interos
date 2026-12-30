/**
 * DriveInter — dados de demonstração do escritório Alfa: documentos pequenos do mês passado (falta o de um cliente, para
 * a visão "Por cliente" ter o que mostrar), os permanentes, uma pasta reservada ao responsável, um arquivo na lixeira e
 * a guia anexada à tarefa que a gerou. O conteúdo fica no banco, como no sistema sem o armazenamento de arquivos.
 */
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import PDFDocument from "pdfkit";
import { COLLECTIONS } from "../../src/domain/types";
import { addDays, addMonths, monthOf } from "../../src/domain/partners/bank-calendar";
import { ruleAskId } from "../../src/domain/partners/client-app-asks";
import type { OfficeClient } from "../../src/domain/partners/office-clients";
import { changeFile, driveMimeType, searchTerms, withLog, type DriveFile, type DriveFolder, type PaymentInfo } from "../../src/domain/partners/office-drive";
import type { OfficeTask } from "../../src/domain/partners/office-tasks";
import { sha256Tag } from "../../src/domain/stored-files";
import { dateKey } from "../../src/lib/format";
import { daysAgo } from "./lib";
import type { SeedContext } from "./context";

const ANA = { id: "pu_demo_ana", name: "Ana Ribeiro" };
const BRUNO = { id: "pu_demo_bruno", name: "Bruno Teixeira" };
/** Pessoa do cliente no app (client-app.ts). */
const JOANA = { id: "ap_demo_joana", name: "Joana Lima" };
export const SEED_EXTRACT_RULE = "partner_app_rule_alfa_extrato";
const FOLDERS: DriveFolder[] = [
  { id: "drive_folder_contratos", name: "Contratos" },
  { id: "drive_folder_socios", name: "Sócios", restricted: true },
];

export const seedPdf = (title: string, line: string) =>
  new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 60, info: { Title: title } });
    const parts: Buffer[] = [];
    doc.on("data", (part: Buffer) => parts.push(part));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
    doc.fontSize(18).text(title).moveDown().fontSize(11).text(line).moveDown().fillColor("#64748b").text("Documento de demonstração, sem valor fiscal.");
    doc.end();
  });

interface SeedFile {
  name: string;
  /** Posição em `clients`; ausente = do escritório. */
  client?: number;
  folder: string;
  competence?: string;
  by?: typeof ANA;
  days: number;
  content?: string;
  /** Texto do PDF, quando não é só o nome do cliente. */
  line?: string;
  taskId?: string;
  trashed?: boolean;
  /** Está no app do cliente (AppInter, client-app.ts). */
  app?: PaymentInfo & { seen?: string };
  /** Mandado pelo cliente, pelo app, em resposta a este pedido. */
  askId?: string;
}

/** Guia de demonstração: um código de barras válido e um vencimento daqui a três dias. */
const GUIDE = { dueDate: addDays(dateKey(new Date()), 3), amount: 40.42, payCode: "848900000002404201622015806051904292586034111220" };
const GUIDE_TEXT = `Documento de Arrecadação do Simples Nacional\nData de Vencimento: ${GUIDE.dueDate.split("-").reverse().join("/")}\nValor Total do Documento: 40,42\n84890000000-2 40420162201-5 80605190429-2 58603411122-0`;

export async function seedOfficeDrive({ store }: SeedContext, officeId: string, clients: readonly OfficeClient[]): Promise<void> {
  const month = addMonths(monthOf(dateKey(new Date())), -1);
  const mm = `${month.slice(5)}-${month.slice(0, 4)}`;
  const year = String(Number(month.slice(0, 4)) - 1);
  const das = store.all<OfficeTask>(COLLECTIONS.partnerTasks).find((t) => t.officeId === officeId && t.clientId === clients[0].id && t.competence === month && t.routineId?.endsWith("pgdas_d"));
  const files: SeedFile[] = [
    { name: `DAS ${mm}.pdf`, client: 0, folder: "fiscal", competence: month, by: BRUNO, days: 5, taskId: das?.id, line: GUIDE_TEXT, app: GUIDE },
    { name: `Folha de pagamento ${mm}.pdf`, client: 0, folder: "pessoal", competence: month, by: BRUNO, days: 12, app: { seen: "Joana Lima" } },
    { name: `Extrato ${mm}.ofx`, client: 0, folder: "contabil", competence: month, by: JOANA, days: 9, askId: ruleAskId(SEED_EXTRACT_RULE, clients[0].document, month), app: {}, content: "OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n<OFX></OFX>\n" },
    { name: `Balancete ${mm}.pdf`, client: 1, folder: "contabil", competence: month, days: 3 },
    { name: `Folha de pagamento ${mm}.pdf`, client: 1, folder: "pessoal", competence: month, by: BRUNO, days: 11, app: {} },
    { name: "Contrato social.pdf", client: 2, folder: "societario", days: 30, app: {} },
    { name: `Recibo IRPF ${year}.pdf`, client: 3, folder: "fiscal", competence: year, days: 28 },
    { name: "Modelo de contrato de honorários.pdf", folder: FOLDERS[0].id, days: 33 },
    { name: `Retirada dos sócios ${mm}.pdf`, folder: FOLDERS[1].id, competence: month, days: 4 },
    { name: `Balancete ${mm} rascunho.pdf`, client: 1, folder: "contabil", competence: month, days: 4, trashed: true },
  ];
  let usedBytes = 0;
  for (const [i, f] of files.entries()) {
    const client = f.client === undefined ? undefined : clients[f.client];
    const by = f.by ?? ANA;
    const at = daysAgo(f.days, 10, i);
    const content = f.content ? Buffer.from(f.content) : await seedPdf(f.name.replace(/\.pdf$/, ""), [client?.legalName ?? client?.tradeName ?? "Alfa Contabilidade", f.line].filter(Boolean).join("\n"));
    const hash = createHash("sha256").update(content).digest("hex");
    const competence = f.competence ?? null;
    const sent: DriveFile = {
      id: `partner_file_alfa_${String(i + 1).padStart(2, "0")}`,
      organizationId: "",
      officeId,
      clientId: client?.id ?? null,
      folder: f.folder,
      competence,
      name: f.name,
      terms: searchTerms(f.name, competence),
      mimeType: driveMimeType(f.name)!,
      size: content.length,
      sha256: sha256Tag(hash),
      crc32: crc32(content),
      storage: "banco",
      chunkSize: content.length,
      chunkCount: 1,
      parts: [hash],
      status: "ativo",
      taskId: f.taskId,
      uploadedById: by.id,
      uploadedByName: by.name,
      completedAt: at,
      sentMonth: monthOf(dateKey(new Date(at))),
      log: withLog([], { at, byName: by.name, text: "Enviou o arquivo" }),
      createdAt: at,
      updatedAt: at,
      createdBy: by.id,
    };
    const today = dateKey(new Date(daysAgo(1)));
    const moved = f.trashed ? changeFile(sent, { kind: "excluir" }, { at: daysAgo(1), today, byName: by.name, folders: FOLDERS, clientName: () => "" }) : null;
    const { seen, ...payment } = f.app ?? {};
    const shown = f.app ? changeFile(sent, { kind: "publicar", ...payment }, { at, today: dateKey(new Date(at)), byName: by.name, folders: FOLDERS, clientName: () => "" }) : null;
    if (shown && "file" in shown && seen) shown.file = { ...shown.file, app: { ...shown.file.app!, seenAt: daysAgo(f.days - 1), seenByName: seen } };
    if (shown && "file" in shown && f.askId) shown.file = { ...shown.file, log: sent.log, fromClient: true, askId: f.askId };
    const { id, organizationId, ...data } = moved && "file" in moved ? moved.file : shown && "file" in shown ? shown.file : sent;
    void organizationId;
    store.add(COLLECTIONS.partnerFiles, id, data);
    store.add(COLLECTIONS.partnerFileParts, `${id}__00000`, { fileId: id, contentBase64: content.toString("base64"), createdAt: at });
    usedBytes += content.length;
  }
  store.add(COLLECTIONS.partnerDrives, officeId, { officeId, folders: FOLDERS, usedBytes, files: files.length, createdAt: daysAgo(34) });
}
