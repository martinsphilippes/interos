import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireScreen } from "@/server/auth/session";
import { listPontoCompanies } from "@/server/ponto/source";
import { formatCnpj } from "@/domain/ponto/types";
import { PageContainer } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SimulationNotice } from "@/components/ponto/ponto-views";

export const metadata: Metadata = { title: "Configuração do ponto" };

/** Configuração da integração de ponto (seção cs.ponto.configuracao): conexão, frequência e empresas sem cliente. */
export default async function PontoConfigPage() {
  await requireScreen("cs.ponto.configuracao.ver");
  const { rows, status } = await listPontoCompanies();
  const orphans = rows.filter((r) => !r.clientId);

  return (
    <PageContainer>
      <Link href="/cs/ponto" className="mb-2 inline-flex min-h-10 items-center gap-1 text-sm text-brand-fg hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Todas as empresas
      </Link>
      <PageHeader
        title="Configuração da integração"
        description="Sistema de ponto (PontoGO, que roda o Intercert Ponto)"
        breadcrumbs={[{ label: "Customer Success" }, { label: "Ponto eletrônico", href: "/cs/ponto" }, { label: "Configuração" }]}
      />
      {status.mode === "simulacao" ? <SimulationNotice /> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Conexão</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">Situação</dt>
              <dd>
                <Badge variant="info">Simulação</Badge>
              </dd>
              <dt className="text-muted">Chave do parceiro</dt>
              <dd>{status.keyPresent ? "Definida no servidor (PONTOGO_PARTNER_KEY); o conector ainda não está ligado" : "Ainda não definida (PONTOGO_PARTNER_KEY)"}</dd>
              <dt className="text-muted">Modo</dt>
              <dd>Somente leitura</dd>
              <dt className="text-muted">Frequência</dt>
              <dd>{status.frequencyLabel}</dd>
            </dl>
            <p className="mt-3 text-xs text-muted">A chave é pedida ao PontoGO e cadastrada na Vercel pela equipe técnica; o valor nunca aparece nas telas.</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Empresas sem cliente no INTEROS</CardTitle>
          </CardHeader>
          <CardContent>
            {orphans.length === 0 ? (
              <p className="text-sm text-muted">Todas as empresas do ponto estão ligadas a um cliente.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Empresa no ponto</TableHead>
                    <TableHead>CNPJ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orphans.map((o) => (
                    <TableRow key={o.id}>
                      <TableCell>{o.name}</TableCell>
                      <TableCell className="tabular-nums">{formatCnpj(o.cnpj)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="mt-3 text-xs text-muted">Com o conector ligado, a ligação é automática quando o CNPJ bate com um cliente; as demais podem ser ligadas aqui.</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">O que é trazido</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <p>Empresa e plano · colaboradores · marcações · solicitações · ocorrências · fechamentos · horas e banco · arquivos sob demanda.</p>
            <p className="mt-2 text-muted">Nunca: foto, biometria, localização exata, senhas.</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Portal do Contador</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <p>O escritório vê o ponto dos clientes da carteira que autorizaram “Folha” (aceite do próprio cliente). A área “Ponto e folha” do portal chega na fase 2.</p>
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
