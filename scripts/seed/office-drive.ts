/**
 * DriveInter — dados de demonstração do escritório Alfa: documentos pequenos do mês passado (falta o de um cliente, para
 * a visão "Por cliente" ter o que mostrar), os permanentes, uma pasta reservada ao responsável, um arquivo na lixeira e
 * a guia anexada à tarefa que a gerou. O conteúdo fica no banco, como no sistema sem o armazenamento de arquivos.
 */
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import PDFDocument from "pdfkit";
import { COLLECTIONS } from "../../src/domain/types";
import { addMonths, monthOf } from "../../src/domain/partners/bank-calendar";
import type { OfficeClient } from "../../src/domain/partners/office-clients";
import { changeFile, driveMimeType, searchTerms, withLog, type DriveFile, type DriveFolder } from "../../src/domain/partners/office-drive";
import type { OfficeTask } from "../../src/domain/partners/office-tasks";
import { sha256Tag } from "../../src/domain/stored-files";
import { dateKey } from "../../src/lib/format";
import { daysAgo } from "./lib";
import type { SeedContext } from "./context";

const ANA = { id: "pu_demo_ana", name: "Ana Ribeiro" };
const BRUNO = { id: "pu_demo_bruno", name: "Bruno Teixeira" };
const FOLDERS: DriveFolder[] = [
  { id: "drive_folder_contratos", name: "Contratos" },
  { id: "drive_folder_socios", name: "Sócios", restricted: true },
];

const pdf = (title: string, line: string) =>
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
  taskId?: string;
  trashed?: boolean;
}

export async function seedOfficeDrive({ store }: SeedContext, officeId: string, clients: readonly OfficeClient[]): Promise<void> {
  const month = addMonths(monthOf(dateKey(new Date())), -1);
  const mm = `${month.slice(5)}-${month.slice(0, 4)}`;
  const year = String(Number(month.slice(0, 4)) - 1);
  const das = store.all<OfficeTask>(COLLECTIONS.partnerTasks).find((t) => t.officeId === officeId && t.clientId === clients[0].id && t.competence === month && t.routineId?.endsWith("pgdas_d"));
  const files: SeedFile[] = [
    { name: `DAS ${mm}.pdf`, client: 0, folder: "fiscal", competence: month, by: BRUNO, days: 5, taskId: das?.id },
    { name: `Folha de pagamento ${mm}.pdf`, client: 0, folder: "pessoal", competence: month, by: BRUNO, days: 12 },
    { name: `Extrato ${mm}.ofx`, client: 0, folder: "contabil", competence: month, by: BRUNO, days: 9, content: "OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n<OFX></OFX>\n" },
    { name: `Balancete ${mm}.pdf`, client: 1, folder: "contabil", competence: month, days: 3 },
    { name: `Folha de pagamento ${mm}.pdf`, client: 1, folder: "pessoal", competence: month, by: BRUNO, days: 11 },
    { name: "Contrato social.pdf", client: 2, folder: "societario", days: 30 },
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
    const content = f.content ? Buffer.from(f.content) : await pdf(f.name.replace(/\.pdf$/, ""), client?.legalName ?? client?.tradeName ?? "Alfa Contabilidade");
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
    const { id, organizationId, ...data } = moved && "file" in moved ? moved.file : sent;
    void organizationId;
    store.add(COLLECTIONS.partnerFiles, id, data);
    store.add(COLLECTIONS.partnerFileParts, `${id}__00000`, { fileId: id, contentBase64: content.toString("base64"), createdAt: at });
    usedBytes += content.length;
  }
  store.add(COLLECTIONS.partnerDrives, officeId, { officeId, folders: FOLDERS, usedBytes, files: files.length, createdAt: daysAgo(34) });
}
