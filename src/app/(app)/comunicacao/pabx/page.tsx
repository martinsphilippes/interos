import type { Metadata } from "next";
import { headers } from "next/headers";
import { can, requireScreen } from "@/server/auth/session";
import { getPabx, pabxHistory } from "@/server/telephony/service";
import { pabxQuality, recordingAccessLog } from "@/server/telephony/queries";
import { listQueues } from "@/server/conversations/queues";
import { getIntegration, isConnected } from "@/server/integrations/status";
import { list } from "@/server/db";
import { COLLECTIONS, type User } from "@/domain/types";
import { DEPARTMENT_LABELS } from "@/domain/constants";
import { PageContainer } from "@/components/layout/page-container";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { ChangesView, ExtensionsAdmin, PabxConfigAdmin, ProviderStatus, QualityView, RecordingAccessView } from "@/components/telephony/pabx-view";
import { PABX_TABS, type PabxTab } from "@/components/telephony/model";
import { LinkTabs } from "@/components/conversations/link-tabs";

export const metadata: Metadata = { title: "PABX" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const LABEL: Record<PabxTab, string> = { ramais: "Ramais", numeros: "Números", horarios: "Horários e correio de voz", provedor: "Provedor", qualidade: "Qualidade", mudancas: "Histórico de mudanças", gravacoes: "Acessos às gravações" };

/** PABX (catálogo comunicacao.pabx): uma aba por seção; edição com comunicacao.pabx.editar. */
export default async function PabxPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("comunicacao.pabx");
  const sp = await searchParams;
  const visible = PABX_TABS.filter((t) => can(user, `comunicacao.pabx.${t}.ver`));
  const asked = Array.isArray(sp.aba) ? sp.aba[0] : sp.aba;
  const tab = visible.find((t) => t === asked) ?? visible[0];
  const canEdit = can(user, "comunicacao.pabx.editar");

  let content: React.ReactNode = null;
  if (tab === "ramais") {
    const [users, queues] = await Promise.all([list<User>(COLLECTIONS.users), listQueues()]);
    content = (
      <ExtensionsAdmin
        canEdit={canEdit}
        rows={users
          .filter((u) => u.active !== false)
          .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
          .map((u) => ({ userId: u.id, name: u.name, department: DEPARTMENT_LABELS[u.departmentId] ?? u.departmentId, extension: u.central?.extension ?? "", queues: queues.filter((q) => q.memberIds.includes(u.id)).map((q) => q.name), online: u.presence === "online" }))}
      />
    );
  } else if (tab === "numeros" || tab === "horarios") {
    const [{ stored, ...config }, queues] = await Promise.all([getPabx(), listQueues()]);
    void stored;
    content = <PabxConfigAdmin key={tab} part={tab} config={config} canEdit={canEdit} queues={queues.filter((q) => q.active).map((q) => ({ id: q.id, name: q.name }))} />;
  } else if (tab === "provedor") {
    const h = await headers();
    const base = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "<dominio>"}`;
    const voip = getIntegration("voip");
    const { stored, ...config } = await getPabx();
    void stored;
    content = (
      <div className="flex flex-col gap-6">
        <ProviderStatus base={base} connected={isConnected("voip")} vars={voip.envVars.filter((v) => v.name.startsWith("TWILIO_")).map((v) => ({ name: v.name, present: v.present, description: v.description ?? "" }))} />
        <PabxConfigAdmin part="tarifas" config={config} canEdit={canEdit} queues={[]} />
      </div>
    );
  } else if (tab === "qualidade") {
    content = <QualityView q={await pabxQuality()} />;
  } else if (tab === "mudancas") {
    content = <ChangesView events={(await pabxHistory()).map((e) => ({ id: e.id, at: e.occurredAt, title: e.title, description: e.description }))} />;
  } else if (tab === "gravacoes") {
    const daysRaw = Number(Array.isArray(sp.dias) ? sp.dias[0] : sp.dias);
    const days = [7, 30, 90, 365].includes(daysRaw) ? daysRaw : 90;
    const pessoa = Array.isArray(sp.pessoa) ? sp.pessoa[0] : sp.pessoa;
    const { rows, users } = await recordingAccessLog({ days, userId: pessoa || undefined });
    content = <RecordingAccessView rows={rows} users={users} days={days} />;
  }

  return (
    <PageContainer>
      <PageHeader title="PABX" description="Ramais, números, horário e correio de voz, provedor e tarifas, qualidade e acessos às gravações." breadcrumbs={[{ label: "Central de Atendimento", href: "/comunicacao" }, { label: "PABX" }]} />
      {!tab ? (
        <EmptyState title="Sem acesso às seções" description="Seu perfil não inclui as seções do PABX." />
      ) : (
        // A aba tocada fica marcada na hora, com "Carregando…" sobre a seção anterior até a nova chegar do servidor.
        <LinkTabs label="Seções" active={tab} tabs={visible.map((t) => ({ key: t, label: LABEL[t], href: `/comunicacao/pabx?aba=${t}` }))}>
          {content}
        </LinkTabs>
      )}
    </PageContainer>
  );
}
