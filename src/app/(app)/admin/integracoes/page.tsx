import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, CircleDashed, PlugZap, TriangleAlert } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { getIntegrationStatus } from "@/server/integrations/status";
import { INTEGRATION_STATE_LABELS, type IntegrationState } from "@/server/integrations/types";
import { formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Card, CardContent } from "@/components/ui/card";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { FileStorageTest } from "@/components/integrations/file-storage-test";
import { IntegrationCard } from "@/components/integrations/integration-card";
import { ErpAdminPanel } from "@/components/erp/erp-admin-panel";
import { BradescoPanel } from "@/components/integrations/bradesco-panel";

export const metadata: Metadata = { title: "Integrações" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const BASE_PATH = "/admin/integracoes";
const STATES: readonly IntegrationState[] = ["conectado", "verificar", "nao_conectado"];
const isState = (value: string | undefined): value is IntegrationState => STATES.includes(value as IntegrationState);

/**
 * Integrações externas: estado REAL de cada provedor (derivado das variáveis de ambiente do servidor e dos
 * adaptadores implementados), o que cada uma habilita, variáveis necessárias (só nomes), fallback em uso e
 * onde configurar. Nenhuma integração aparece como conectada sem credencial e adaptador.
 */
export default async function IntegrationsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("admin.integracoes");
  const sp = await searchParams;
  const integrations = await getIntegrationStatus();
  const count = (state: IntegrationState) => integrations.filter((i) => i.state === state).length;
  // Recorte aberto pelos cartões (?situacao=conectado|verificar|nao_conectado): a lista soma o número do cartão.
  const requested = Array.isArray(sp.situacao) ? sp.situacao[0] : sp.situacao;
  const situation = isState(requested) ? requested : undefined;
  const shown = situation ? integrations.filter((i) => i.state === situation) : integrations;
  const toCheck = count("verificar");

  return (
    <PageContainer>
      <PageHeader
        title="Integrações"
        description="Provedores externos do INTEROS e o que acontece quando cada um não está conectado."
        breadcrumbs={[{ label: "Administração", href: "/admin" }, { label: "Integrações" }]}
      />

      <KpiStrip columns={4} mobileColumns={2}>
        <StatCard label="Integrações" value={formatNumber(integrations.length)} icon={<PlugZap />} tone="info" hint="Provedores externos que o INTEROS usa" href={BASE_PATH} compact />
        <StatCard
          label="Conectadas"
          value={formatNumber(count("conectado"))}
          icon={<CheckCircle2 />}
          tone={count("conectado") > 0 ? "success" : "neutral"}
          hint="Com credenciais e adaptador, funcionando agora"
          href={`${BASE_PATH}?situacao=conectado`}
          compact
        />
        <StatCard
          label={INTEGRATION_STATE_LABELS.verificar}
          value={formatNumber(toCheck)}
          icon={<TriangleAlert />}
          tone={toCheck > 0 ? "warning" : "success"}
          hint={toCheck > 0 ? "Estado não detectável ou configuração incompleta" : "Nenhuma integração a conferir"}
          href={`${BASE_PATH}?situacao=verificar`}
          compact
        />
        <StatCard
          label="Não conectadas"
          value={formatNumber(count("nao_conectado"))}
          icon={<CircleDashed />}
          tone="neutral"
          hint="Sem credenciais: as telas usam o modo manual"
          href={`${BASE_PATH}?situacao=nao_conectado`}
          compact
        />
      </KpiStrip>

      <Card className="mb-5">
        <CardContent className="flex flex-col gap-1 p-4 text-sm text-muted">
          <p>
            <strong className="text-foreground">Como configurar:</strong> cadastre as variáveis na Vercel (projeto INTEROS → Settings → Environment Variables, para Production e Preview) e faça um novo deploy. Em
            desenvolvimento, use o arquivo <code className="font-mono text-foreground">.env.local</code> (modelo em <code className="font-mono text-foreground">.env.example</code>). Os valores nunca são exibidos aqui.
          </p>
          <p>
            <strong className="text-foreground">Conectado</strong> = credenciais presentes e adaptador implementado no INTEROS. Sem isso, as telas usam a alternativa manual (wa.me, tel:, mailto:, mapa sem chave, assinatura e
            pagamentos registrados manualmente) e registram a interação como &quot;registro manual&quot;.
          </p>
        </CardContent>
      </Card>

      {situation ? (
        <p role="status" className="mb-3 text-sm text-muted">
          Mostrando só as integrações &quot;{INTEGRATION_STATE_LABELS[situation]}&quot;: {plural(shown.length, "integração", "integrações")}.{" "}
          <Link href={BASE_PATH} className="font-medium text-brand-fg hover:underline">
            Ver todas
          </Link>
        </p>
      ) : null}
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((i) => (
          <li key={i.key}>
            <IntegrationCard integration={i}>{i.key === "arquivos" && i.state === "conectado" && can(user, "admin.integracoes.arquivos-testar") ? <FileStorageTest /> : null}</IntegrationCard>
          </li>
        ))}
      </ul>

      <BradescoPanel user={user} />

      <ErpAdminPanel user={user} />
    </PageContainer>
  );
}
