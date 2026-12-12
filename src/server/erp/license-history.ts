import "server-only";
/**
 * Histórico de licença da empresa no ERP, conferido com o que o INTEROS enviou (regra em
 * src/domain/erp/license-history.ts). Lido sob demanda na aba Módulos ERP › Histórico; nada é gravado. A leitura do
 * histórico também aplica no ERP o que já venceu, como abrir a aba.
 */
import { COLLECTIONS } from "@/domain/types";
import { checkLicenseHistory, licenseHistoryText, type ErpHistoryCheckRow, type ErpHistoryCheckSummary, type ErpHistoryEntry } from "@/domain/erp/license-history";
import { list } from "@/server/db";
import { getLicenseHistory } from "./api-licencas";
import { listClientChanges } from "./changes";
import { getErpConfig } from "./config";
import { ErpError, erpErrorSummary } from "./errors";
import type { ErpInboundRecord } from "./inbound";
import { getErpLink } from "./links";

export interface ErpLicenseHistoryView {
  state: "ok" | "sem_integracao" | "sem_vinculo" | "erro";
  readAt: string;
  erpCompanyId: string | null;
  rows: ErpHistoryCheckRow[];
  summary: ErpHistoryCheckSummary | null;
  /** A mesma lista em texto, para mandar ao ERP. */
  text: string | null;
  error: string | null;
}

/** Alterações do INTEROS consideradas (o ERP guarda no máximo 100 versões; aqui sobra margem). */
const CHANGES_LIMIT = 500;

export async function getErpLicenseHistoryCheck(clientId: string, now = new Date()): Promise<ErpLicenseHistoryView> {
  const readAt = now.toISOString();
  const empty = { readAt, erpCompanyId: null, rows: [], summary: null, text: null, error: null };
  const config = getErpConfig();
  if (!config?.licenseToken) return { ...empty, state: "sem_integracao" };
  const link = await getErpLink(clientId, config.environment);
  if (!link) return { ...empty, state: "sem_vinculo" };

  let history: ErpHistoryEntry[];
  try {
    history = await getLicenseHistory(link.erpCompanyId);
  } catch (error) {
    const message = error instanceof ErpError ? erpErrorSummary(error) : "Não foi possível ler o histórico de licença no ERP.";
    return { ...empty, state: "erro", erpCompanyId: link.erpCompanyId, error: message };
  }

  const [changes, events] = await Promise.all([
    listClientChanges(clientId, CHANGES_LIMIT),
    list<ErpInboundRecord>(COLLECTIONS.erpEvents, { where: [["erpCompanyId", "==", link.erpCompanyId], ["environment", "==", config.environment], ["type", "==", "license.transition"]] }),
  ]);
  const received = events.map((e) => ({ id: e.id, at: e.at, receivedAt: e.receivedAt, licenseVersion: typeof e.data?.licenseVersion === "number" ? e.data.licenseVersion : null }));
  const { rows, summary } = checkLicenseHistory(
    history,
    changes.filter((c) => c.erpCompanyId === link.erpCompanyId),
    received,
  );
  const text = licenseHistoryText({ companyName: link.erpCompanyName ?? link.erpCompanyId, erpCompanyId: link.erpCompanyId, readAt, rows, summary });
  return { state: "ok", readAt, erpCompanyId: link.erpCompanyId, rows, summary, text, error: null };
}
