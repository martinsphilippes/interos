import type { Metadata } from "next";
import Link from "next/link";
import { requireScreen } from "@/server/auth/session";
import { listTrainings } from "@/server/implementation/queries";
import { implementationCapabilities } from "@/server/implementation/access";
import { shortPeriodLabel, monthPeriod } from "@/server/kpis/period";
import { dateKey, formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { TrainingsTab } from "@/components/implementation/trainings-tab";
import { CalendarClock, CheckCircle2, GraduationCap } from "lucide-react";

export const metadata: Metadata = { title: "Treinamentos" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const BASE_PATH = "/implantacao/treinamentos";

/** Recortes da lista abertos pelos cartões (?situacao=): cada um soma o número do seu cartão. */
const SITUATIONS = {
  agendados: "agendados de agora em diante",
  "sem-registro": "agendados cuja data já passou, sem registro",
  "realizados-mes": "realizados neste mês",
} as const;
type Situation = keyof typeof SITUATIONS;

const isSituation = (value: string | undefined): value is Situation => Boolean(value) && Object.hasOwn(SITUATIONS, value as string);

/** Agenda e registro de treinamentos dos projetos de implantação do escopo (instrutor ou donos do projeto). */
export default async function TrainingsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("implantacao.treinamentos");
  const sp = await searchParams;
  const { rows, projects, users, products } = await listTrainings(user);
  const caps = implementationCapabilities(user);
  const now = new Date().toISOString();
  const month = dateKey(now).slice(0, 7);
  const monthLabel = shortPeriodLabel(monthPeriod(month));
  const upcoming = rows.filter((r) => r.status === "agendado" && r.scheduledAt >= now).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const late = rows.filter((r) => r.status === "agendado" && r.scheduledAt < now);
  const doneMonth = rows.filter((r) => r.status === "realizado" && dateKey(r.completedAt ?? r.scheduledAt).slice(0, 7) === month);
  // Agendados primeiro (mais próximos no topo), depois o histórico.
  const ordered = [...upcoming, ...late, ...rows.filter((r) => r.status !== "agendado")];
  const requested = Array.isArray(sp.situacao) ? sp.situacao[0] : sp.situacao;
  const situation = isSituation(requested) ? requested : undefined;
  const items = situation === "agendados" ? upcoming : situation === "sem-registro" ? late : situation === "realizados-mes" ? doneMonth : ordered;

  return (
    <PageContainer>
      <PageHeader
        title="Treinamentos"
        description="Treinamentos de implantação: agende, registre presença e evidência. O go-live exige pelo menos um realizado."
        breadcrumbs={[{ label: "Implantação", href: "/implantacao" }, { label: "Treinamentos" }]}
      />
      <KpiStrip columns={3}>
        <StatCard
          label="Próximos agendados"
          value={formatNumber(upcoming.length)}
          icon={<CalendarClock />}
          tone={upcoming.length > 0 ? "info" : "neutral"}
          href={`${BASE_PATH}?situacao=agendados`}
          hint={upcoming.length > 0 ? "De agora em diante, sem limite de data" : "Nenhum treinamento agendado daqui para a frente"}
          compact
        />
        <StatCard
          label="Data passou sem registro"
          value={formatNumber(late.length)}
          icon={<GraduationCap />}
          tone={late.length > 0 ? "warning" : "success"}
          href={`${BASE_PATH}?situacao=sem-registro`}
          hint={late.length > 0 ? "Agendados que já passaram: conclua ou cancele" : "Nenhum treinamento esperando registro"}
          compact
        />
        <StatCard
          label="Realizados neste mês"
          value={formatNumber(doneMonth.length)}
          icon={<CheckCircle2 />}
          tone={doneMonth.length > 0 ? "success" : "neutral"}
          href={`${BASE_PATH}?situacao=realizados-mes`}
          hint={doneMonth.length > 0 ? `Concluídos em ${monthLabel}` : `Nenhum realizado em ${monthLabel}`}
          compact
        />
      </KpiStrip>
      {situation ? (
        <p role="status" className="mb-3 text-sm text-muted">
          Mostrando só os {SITUATIONS[situation]}: {plural(items.length, "treinamento")}.{" "}
          <Link href={BASE_PATH} className="font-medium text-brand-fg hover:underline">
            Ver todos
          </Link>
        </p>
      ) : null}
      <TrainingsTab
        items={items}
        projects={projects}
        products={products}
        users={users.map((u) => ({ id: u.id, name: u.name }))}
        defaultInstructorId={user.id}
        permissions={{ schedule: caps.scheduleTraining, complete: caps.completeTraining, cancel: caps.cancelTraining }}
        showProject
        allowNew={projects.length > 0}
      />
    </PageContainer>
  );
}
