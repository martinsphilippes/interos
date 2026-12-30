import type { Metadata } from "next";
import Link from "next/link";
import { Activity, AlertTriangle, Plus, Timer, Zap } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { getAutomationsOverview } from "@/server/automations/queries";
import { dateKey, formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { buttonVariants } from "@/components/ui/button-variants";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { SectionTitle } from "@/components/ui/section-title";
import { StatCard } from "@/components/ui/stat-card";
import { RulesList } from "@/components/automations/rules-list";
import { RunSweepsButton, SweepsPanel } from "@/components/automations/sweeps-panel";
import { AgentSuggestions } from "@/components/automations/agent-suggestions";

export const metadata: Metadata = { title: "Automações" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const BASE_PATH = "/admin/automacoes";

/** Recortes abertos pelos cartões (?situacao=): cada lista soma o número do seu cartão. */
const SITUATIONS = {
  ativas: "as regras ativas",
  "com-erro": "as regras com erro nos últimos 7 dias",
  "varreduras-com-erro": "as varreduras com erro na última rodada",
} as const;
type Situation = keyof typeof SITUATIONS;

const isSituation = (value: string | undefined): value is Situation => Boolean(value) && Object.hasOwn(SITUATIONS, value as string);

/** Regras TRIGGER → CONDIÇÃO → AÇÃO, varreduras agendadas e demonstração do assistente (blocos e botões por permissão). */
export default async function AdminAutomacoesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("admin.automacoes");
  const sp = await searchParams;
  const requested = Array.isArray(sp.situacao) ? sp.situacao[0] : sp.situacao;
  const situation = isSituation(requested) ? requested : undefined;
  const canCreate = can(user, "admin.automacoes.criar");
  const showSweeps = can(user, "admin.automacoes.varreduras.ver");
  const canRunSweeps = showSweeps && can(user, "admin.automacoes.executar-varredura");
  const showExecutive = can(user, "gestao.cockpit.sugestoes.ver");
  const showCommercial = can(user, "vendas.central.sugestoes.ver");
  const { rules, sweeps: allSweeps, stats } = await getAutomationsOverview();
  // Seção negada: os dados das varreduras não chegam ao cliente.
  const sweeps = showSweeps ? allSweeps : [];
  const sweepErrors = sweeps.filter((s) => s.lastStatus === "erro").length;
  const period = dateKey(new Date()).slice(0, 7);
  const shownRules = situation === "ativas" ? rules.filter((r) => r.active) : situation === "com-erro" ? rules.filter((r) => r.recentErrors > 0) : rules;
  const shownSweeps = situation === "varreduras-com-erro" ? sweeps.filter((s) => s.lastStatus === "erro") : sweeps;
  const filterNote = (scope: "regras" | "varreduras") =>
    situation && (scope === "varreduras") === (situation === "varreduras-com-erro") ? (
      <p role="status" className="mb-3 text-sm text-muted">
        Mostrando só {SITUATIONS[situation]}.{" "}
        <Link href={BASE_PATH} className="font-medium text-brand-fg hover:underline">
          Ver todas
        </Link>
      </p>
    ) : null;

  return (
    <PageContainer>
      <PageHeader
        title="Automações"
        description="Regras que reagem a eventos (gatilho → condições → ações) e varreduras agendadas que mantêm a operação em dia."
        breadcrumbs={[{ label: "Administração", href: "/admin" }, { label: "Automações" }]}
        actions={
          canRunSweeps || canCreate ? (
            <>
              {canRunSweeps ? <RunSweepsButton /> : null}
              {canCreate ? (
                <Link href="/admin/automacoes/nova" className={buttonVariants({ className: "min-h-[44px] md:min-h-0" })}>
                  <Plus /> Nova automação
                </Link>
              ) : null}
            </>
          ) : null
        }
      />

      <KpiStrip columns={showSweeps ? 4 : 3} className="mb-6">
        <StatCard
          label="Regras ativas"
          value={formatNumber(stats.active)}
          icon={<Zap />}
          tone={stats.active > 0 ? "info" : "neutral"}
          hint={stats.total > 0 ? `Ligadas agora · de ${plural(stats.total, "regra cadastrada", "regras cadastradas")}` : "Nenhuma regra cadastrada"}
          href={`${BASE_PATH}?situacao=ativas#regras`}
          compact
        />
        {/* Sem link: o número é de execuções, e a lista desta tela é de regras (o histórico fica em cada regra). */}
        <StatCard label="Execuções nos últimos 7 dias" value={formatNumber(stats.runs7d)} icon={<Activity />} tone="neutral" hint="Com sucesso ou com erro, sem as ignoradas" compact />
        <StatCard
          label="Erros nos últimos 7 dias"
          value={formatNumber(stats.errors7d)}
          icon={<AlertTriangle />}
          tone={stats.errors7d > 0 ? "danger" : "success"}
          hint={stats.errors7d > 0 ? "Execuções que falharam; veja cada regra na lista" : "Nenhuma execução com erro"}
          href={`${BASE_PATH}?situacao=com-erro#regras`}
          compact
        />
        {showSweeps ? (
          <StatCard
            label="Varreduras com erro"
            value={formatNumber(sweepErrors)}
            icon={<Timer />}
            tone={sweepErrors > 0 ? "danger" : "success"}
            hint={sweepErrors > 0 ? `Na última rodada, de ${plural(sweeps.length, "varredura")} do sistema` : `Nenhuma, de ${plural(sweeps.length, "varredura")} do sistema`}
            href={`${BASE_PATH}?situacao=varreduras-com-erro#varreduras`}
            compact
          />
        ) : null}
      </KpiStrip>

      <section id="regras" className="mb-8 scroll-mt-20">
        <SectionTitle title="Regras" count={shownRules.length} description="Ative ou desative direto na lista; clique para editar, testar e ver o histórico." />
        {filterNote("regras")}
        {shownRules.length === 0 && rules.length > 0 ? (
          <p className="rounded-lg border border-border bg-surface px-4 py-6 text-center text-sm text-muted">Nenhuma regra nesta situação.</p>
        ) : (
          <RulesList rules={shownRules} canToggle={can(user, "admin.automacoes.ativar")} canCreate={canCreate} />
        )}
      </section>

      {showSweeps ? (
      <section id="varreduras" className="mb-8 scroll-mt-20">
        <SectionTitle
          title="Varreduras agendadas"
          description="Rodam pelo cron diário (/api/cron/sweep) — as do banco, de hora em hora no horário comercial (/api/cron/banco) —, pelo botão acima e, de forma preguiçosa, quando as telas dos módulos são abertas. Cada uma respeita a própria frequência."
        />
        {filterNote("varreduras")}
        {shownSweeps.length === 0 && sweeps.length > 0 ? (
          <p className="rounded-lg border border-border bg-surface px-4 py-6 text-center text-sm text-muted">Nenhuma varredura com erro na última rodada.</p>
        ) : (
          <SweepsPanel sweeps={shownSweeps} />
        )}
      </section>
      ) : null}

      {showExecutive || showCommercial ? (
      <section>
        <SectionTitle title="Assistente" description="Sugestões tiradas das regras. Com a chave da IA configurada, um botão pede sugestões a mais, e só então a IA é chamada." />
        <div className="grid gap-3 lg:grid-cols-2">
          {showExecutive ? <AgentSuggestions kind="executivo" subjectId={period} title="Sugestões para a diretoria" /> : null}
          {showCommercial ? <AgentSuggestions kind="comercial" subjectId={user.id} title="Sua carteira comercial" /> : null}
        </div>
      </section>
      ) : null}
    </PageContainer>
  );
}
