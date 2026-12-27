/** Portal do Contador — "Meus clientes": leitura da base própria do escritório ativo (seção 8.1). */
import { COLLECTIONS } from "@/domain/types";
import { formatAnyDocument, type OfficeClient } from "@/domain/partners/office-clients";
import { listOwn, type PortalScope } from "./scope";

export type OfficeClientView = Pick<OfficeClient, "id" | "document" | "tradeName" | "legalName" | "taxRegime" | "contactName" | "email" | "phone" | "city" | "state" | "externalCode" | "tags" | "owners" | "status" | "referredAt"> & { documentLabel: string };

export async function listOfficeClients(scope: PortalScope): Promise<OfficeClientView[]> {
  const rows = await listOwn<OfficeClient>(COLLECTIONS.partnerOfficeClients, scope);
  return rows
    .map((c) => ({
      id: c.id,
      document: c.document,
      documentLabel: formatAnyDocument(c.document),
      tradeName: c.tradeName,
      legalName: c.legalName,
      taxRegime: c.taxRegime,
      contactName: c.contactName,
      email: c.email,
      phone: c.phone,
      city: c.city,
      state: c.state,
      externalCode: c.externalCode,
      tags: c.tags,
      owners: c.owners,
      status: c.status,
      referredAt: c.referredAt,
    }))
    .sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR"));
}
