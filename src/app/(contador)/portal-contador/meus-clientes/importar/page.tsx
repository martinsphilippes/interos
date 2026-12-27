import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { importOfficeClientsAction, readOfficeClientsFileAction } from "@/server/accountant-portal/office-client-actions";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { ImportOfficeClients } from "@/components/portal-contador/import-office-clients";

export const metadata: Metadata = { title: "Importar clientes" };

/** Importação de clientes por planilha, com revisão antes de gravar (seção 8.1). */
export default async function ImportarClientes() {
  const ctx = await requirePortalScreen("contador.meus-clientes");
  if (!canPortal(ctx, "contador.meus-clientes.importar")) redirect("/portal-contador/meus-clientes");
  return (
    <PageContainer>
      <PageHeader title="Importar clientes" description="Traga a sua carteira de uma planilha. Nada é gravado antes de você revisar." breadcrumbs={[{ label: "Meus clientes", href: "/portal-contador/meus-clientes" }, { label: "Importar" }]} />
      <ImportOfficeClients key={ctx.office.id} officeId={ctx.office.id} read={readOfficeClientsFileAction} save={importOfficeClientsAction} />
    </PageContainer>
  );
}
