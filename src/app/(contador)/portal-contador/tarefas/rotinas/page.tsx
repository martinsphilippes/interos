import type { Metadata } from "next";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { getRoutineSettings } from "@/server/accountant-portal/tasks";
import { addStarterRoutinesAction, removeRoutineAction, saveRoutineAction, setClientOwnersAction, setRoutineActiveAction } from "@/server/accountant-portal/task-actions";
import { tagOfficeClientsAction } from "@/server/accountant-portal/office-client-actions";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { RoutinesView } from "@/components/portal-contador/routines";

export const metadata: Metadata = { title: "Rotinas" };

/** Rotinas do escritório (seção 8.2): o que se repete vira tarefa sozinho, com prazo e responsável. */
export default async function PortalContadorRotinas() {
  const ctx = await requirePortalScreen("contador.tarefas.rotinas.ver");
  const data = await getRoutineSettings(scopeOf(ctx));
  return (
    <PageContainer>
      <PageHeader title="Rotinas" description="O que se repete no escritório. Cada rotina cria sozinha as tarefas dos clientes, com o prazo e o responsável." breadcrumbs={[{ label: "Tarefas", href: "/portal-contador/tarefas" }, { label: "Rotinas" }]} />
      <RoutinesView
        key={ctx.office.id}
        officeId={ctx.office.id}
        data={data}
        actions={{
          save: saveRoutineAction,
          setActive: setRoutineActiveAction,
          remove: removeRoutineAction,
          addStarters: addStarterRoutinesAction,
          setOwners: setClientOwnersAction,
          tagClients: canPortal(ctx, "contador.meus-clientes.gerir") ? tagOfficeClientsAction : undefined,
        }}
      />
    </PageContainer>
  );
}
