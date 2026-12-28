"use server";
/** Administração › Integrações: teste do armazenamento de arquivos. */
import type { ActionResult } from "@/domain/types";
import { failAction, requirePermission } from "@/server/auth/session";
import { checkObjectStorage, objectStorageConfig, type StorageCheck } from "./object-storage";

export async function testFileStorageAction(): Promise<ActionResult<StorageCheck>> {
  try {
    await requirePermission("admin.integracoes.arquivos-testar");
    const config = objectStorageConfig();
    return { ok: true, data: config ? await checkObjectStorage(config) : { ok: false, message: "Faltam variáveis FILES_S3_* no servidor." } };
  } catch (error) {
    return failAction(error, "Não foi possível testar o armazenamento de arquivos", "arquivos");
  }
}
