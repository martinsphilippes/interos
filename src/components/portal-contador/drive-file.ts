/** Guardar e abrir um arquivo do DriveInter pelo navegador. */
import { OFFICE_OWN, OFFICE_OWN_LABEL, driveExtensionFor, driveMimeType } from "@/domain/partners/office-drive";
import type { FinishedUpload } from "@/server/accountant-portal/drive";
import { normalizePickedFile, sha256OfBlob, uploadInParts } from "@/components/files/stored-file-transfer";

export const DRIVE_API = "/api/portal-contador/documentos";
export const fileHref = (id: string, download = false) => `${DRIVE_API}/${encodeURIComponent(id)}${download ? "?download=1" : ""}`;
export const OWN_OPTION = { id: OFFICE_OWN, name: OFFICE_OWN_LABEL };

export interface FilePlace {
  clientId: string | null;
  folder: string;
  competence: string | null;
  taskId?: string;
}

/** Envia um arquivo para o lugar dele. */
export async function sendDriveFile(officeId: string, file: File, place: FilePlace, options: { onProgress?: (sent: number) => void; signal?: AbortSignal } = {}): Promise<FinishedUpload> {
  const sha256 = await sha256OfBlob(file);
  return uploadInParts<FinishedUpload>(DRIVE_API, file, { officeId, name: file.name, size: file.size, sha256, ...place }, { signal: options.signal, release: true, onProgress: ({ done }) => options.onProgress?.(done) });
}

export const pickedFile = (file: File): File => normalizePickedFile(file, driveMimeType, driveExtensionFor);
