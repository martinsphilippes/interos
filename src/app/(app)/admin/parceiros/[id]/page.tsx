import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { History } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { getPartnerOfficeDetail, listClientOptionsForPortfolio, listSalesRepOptions } from "@/server/partners/admin-queries";
import { assistantComments, assistantUsage } from "@/server/partners/assistant";
import { chatUsage } from "@/server/partners/chat/channels";
import { appUsage } from "@/server/partners/client-app";
import { driveUsage } from "@/server/partners/drive";
import { xmlUsage } from "@/server/partners/xml";
import { resolvePortalBaseUrl } from "@/server/portal/service";
import { chatOn } from "@/server/integrations/chat-app";
import {
  changePartnerMemberRoleAction,
  endPartnerMembershipAction,
  invitePartnerMemberAction,
  resendPartnerInviteAction,
  setPartnerMemberPasswordAction,
} from "@/server/partners/admin-actions";
import { PARTNER_EXTRAS, PARTNER_MEMBERSHIP_STATUS_LABELS, PARTNER_OFFICE_STATUS_LABELS, PARTNER_ROLE_LABELS } from "@/domain/partners/types";
import { appPath } from "@/domain/partners/client-app";
import { costLabel } from "@/domain/partners/office-assistant";
import { effectiveSubmodules } from "@/domain/partners/submodules";
import { licenseWindowOf } from "@/domain/partners/licenses";
import { formatBytes } from "@/domain/stored-files";
import { formatDate, formatDateTime, formatDocument, formatNumber, formatPhone } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataList } from "@/components/ui/data-list";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TeamManager } from "@/components/portal-contador/team-manager";
import { AssistantComments } from "@/components/partners-admin/assistant-comments";
import { PartnerOfficeDialog } from "@/components/partners-admin/partner-office-dialog";
import { OfficeStatusControl } from "@/components/partners-admin/office-status-control";
import { SubmodulesEditor } from "@/components/partners-admin/submodules-editor";
import { PortfolioManager } from "@/components/partners-admin/portfolio-manager";
import { RequestsReviewer } from "@/components/partners-admin/requests-reviewer";

type Params = Promise<{ id: string }>;

const STATUS_VARIANT = { ativo: "success", implantacao: "info", suspenso: "warning", encerrado: "muted" } as const;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  await requireScreen("admin.parceiros");
  const { id } = await params;
  const detail = await getPartnerOfficeDetail(id);
  return { title: detail ? `${detail.office.name} · Parceiros` : "Parceiro não encontrado" };
}

/** Ficha do escritório parceiro: equipe, carteira, submódulos, dados e histórico (cada mudança registrada). */
export default async function PartnerOfficePage({ params }: { params: Params }) {
  const user = await requireScreen("admin.parceiros");
  const { id } = await params;
  const detail = await getPartnerOfficeDetail(id);
  if (!detail) notFound();
  const { office } = detail;
  const submodules = effectiveSubmodules(office.submodules);
  const perm = {
    edit: can(user, "admin.parceiros.editar"),
    submodules: can(user, "admin.parceiros.submodulos.editar"),
    invite: can(user, "admin.parceiros.equipe.convidar"),
    role: can(user, "admin.parceiros.equipe.editar"),
    end: can(user, "admin.parceiros.equipe.desligar"),
    password: can(user, "admin.parceiros.equipe.senha"),
    portfolio: can(user, "admin.parceiros.carteira.editar"),
    decide: can(user, "admin.parceiros.solicitacoes.decidir"),
  };
  const pendingRequests = detail.requests.filter((r) => r.status === "pendente").length;
  const [reps, clients, portalBase, drive, app, assistant, xml, chat, comments] = await Promise.all([
    perm.edit ? listSalesRepOptions() : Promise.resolve([]),
    perm.portfolio ? listClientOptionsForPortfolio() : Promise.resolve([]),
    perm.password ? resolvePortalBaseUrl() : Promise.resolve(null),
    submodules.has("documentos") ? driveUsage(office) : Promise.resolve(null),
    submodules.has("app-cliente") ? appUsage(office.id) : Promise.resolve(null),
    submodules.has("assistente") ? assistantUsage(office) : Promise.resolve(null),
    submodules.has("xml") ? xmlUsage(office) : Promise.resolve(null),
    submodules.has("conversas") ? chatUsage(office) : Promise.resolve(null),
    assistantComments(office.id),
  ]);
  const hasResponsible = detail.team.some((m) => m.role === "responsavel");
  const activeLinks = detail.links.filter((l) => l.status === "ativo").length;
  // Telefone com 10 ou 11 dígitos sai formatado e não quebra no meio; texto livre (dois números, ramal) quebra normalmente.
  const phoneDigits = office.phone?.replace(/\D/g, "").length ?? 0;
  const phoneFormatted = phoneDigits === 10 || phoneDigits === 11;

  return (
    <PageContainer size="full">
      <PageHeader
        title={office.name}
        description={`${formatDocument(office.document)}${office.legalName ? ` · ${office.legalName}` : ""}`}
        badge={<Badge variant={STATUS_VARIANT[office.status]}>{PARTNER_OFFICE_STATUS_LABELS[office.status]}</Badge>}
        breadcrumbs={[{ label: "Administração", href: "/admin" }, { label: "Parceiros", href: "/admin/parceiros" }, { label: office.name }]}
        actions={
          perm.edit ? (
            <div className="flex flex-wrap gap-2">
              <OfficeStatusControl officeId={office.id} status={office.status} />
              <PartnerOfficeDialog
                officeId={office.id}
                reps={reps}
                initial={{
                  name: office.name,
                  legalName: office.legalName ?? "",
                  document: office.document,
                  email: office.email ?? "",
                  phone: office.phone ?? "",
                  salesRepId: office.salesRepId ?? "",
                  licenseWindowDays: office.licenseWindowDays ? String(office.licenseWindowDays) : "",
                  driveQuotaGb: office.driveQuotaGb ? String(office.driveQuotaGb) : "",
                  assistantQuestions: office.assistantQuestions ? String(office.assistantQuestions) : "",
                  xmlNotes: office.xmlNotes ? String(office.xmlNotes) : "",
                  chatNumbers: office.chatNumbers ? String(office.chatNumbers) : "",
                }}
              />
            </div>
          ) : null
        }
      />
      {office.status !== "ativo" ? (
        <p className="mb-4 rounded-lg border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning-fg">
          {office.status === "implantacao"
            ? hasResponsible
              ? "Em implantação: ninguém do escritório entra no portal ainda. Quando estiver pronto, mude a situação para Ativo."
              : "Em implantação: convide o responsável do escritório e depois ative o escritório."
            : `${PARTNER_OFFICE_STATUS_LABELS[office.status]}: o acesso de todas as pessoas do escritório está fechado.${office.statusReason ? ` Motivo: ${office.statusReason}` : ""}`}
        </p>
      ) : null}
      <Tabs defaultValue={pendingRequests ? "solicitacoes" : "equipe"}>
        <TabsList className="mb-4">
          <TabsTrigger value="equipe">Equipe ({detail.team.length})</TabsTrigger>
          <TabsTrigger value="carteira">Carteira ({activeLinks})</TabsTrigger>
          <TabsTrigger value="solicitacoes">Solicitações{pendingRequests ? ` (${pendingRequests})` : ""}</TabsTrigger>
          <TabsTrigger value="submodulos">Submódulos</TabsTrigger>
          <TabsTrigger value="dados">Dados</TabsTrigger>
          <TabsTrigger value="historico">Histórico</TabsTrigger>
        </TabsList>
        <TabsContent value="equipe" className="flex flex-col gap-4">
          <TeamManager
            officeId={office.id}
            members={detail.team}
            can={{ invite: perm.invite && office.status !== "encerrado", edit: perm.role, end: perm.end, password: perm.password && office.status !== "encerrado" }}
            extras={PARTNER_EXTRAS}
            audience="interno"
            defaultRole={hasResponsible ? "operador" : "responsavel"}
            actions={{
              invite: invitePartnerMemberAction,
              resend: resendPartnerInviteAction,
              changeRole: changePartnerMemberRoleAction,
              end: endPartnerMembershipAction,
              setPassword: setPartnerMemberPasswordAction,
            }}
            passwordContext={perm.password ? { loginUrl: portalBase ? `${portalBase}/login` : null, officeActive: office.status === "ativo" } : undefined}
          />
          {detail.formerTeam.length ? (
            <Card>
              <CardContent>
                <h2 className="mb-2 text-sm font-semibold text-foreground">Pessoas desligadas</h2>
                <ul className="flex flex-col gap-1 text-sm text-muted">
                  {detail.formerTeam.map((m) => (
                    <li key={m.partnerUserId}>
                      {m.name} · {m.email} · {PARTNER_ROLE_LABELS[m.role]} · {PARTNER_MEMBERSHIP_STATUS_LABELS[m.status]}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </TabsContent>
        <TabsContent value="carteira">
          <PortfolioManager officeId={office.id} links={detail.links} clients={clients} canEdit={perm.portfolio && office.status !== "encerrado"} />
        </TabsContent>
        <TabsContent value="solicitacoes">
          <RequestsReviewer officeId={office.id} requests={detail.requests} canDecide={perm.decide} />
        </TabsContent>
        <TabsContent value="submodulos">
          <SubmodulesEditor officeId={office.id} current={[...submodules]} canEdit={perm.submodules} />
        </TabsContent>
        <TabsContent value="dados">
          <Card>
            <CardContent>
              <DataList
                items={[
                  { label: "Nome", value: office.name },
                  { label: "Razão social", value: office.legalName },
                  { label: "CNPJ", value: formatDocument(office.document) },
                  { label: "E-mail", value: office.email },
                  { label: "Telefone", value: office.phone ? <span className={phoneFormatted ? "whitespace-nowrap" : undefined}>{formatPhone(office.phone)}</span> : null },
                  { label: "Vendedor", value: detail.salesRepName },
                  { label: "Licenças a vencer", value: `${licenseWindowOf(office.licenseWindowDays)} dias antes do fim da vigência` },
                  {
                    label: "Espaço no DriveInter",
                    value: drive ? `${formatBytes(drive.usedBytes)} de ${formatBytes(drive.quota)} em ${drive.files} arquivo(s)${drive.storage === "banco" ? ". Espaço de teste: ligue o armazenamento em Administração › Integrações" : ""}` : null,
                  },
                  {
                    label: "App dos clientes",
                    value: app ? (app.slug ? `${appPath(app.slug)} · ${app.using} de ${app.people} ${app.people === 1 ? "pessoa convidada já entrou" : "pessoas convidadas já entraram"}` : "Ainda não criado pelo escritório") : null,
                  },
                  {
                    label: "Assistente de IA",
                    value: assistant
                      ? [
                          `${formatNumber(assistant.quota.used)} de ${formatNumber(assistant.quota.limit)} perguntas neste mês`,
                          assistant.usage && `custo estimado ${costLabel(assistant.usage.costMicros)}`,
                          assistant.usage && (assistant.usage.helpful || assistant.usage.unhelpful) ? `respostas avaliadas: ${formatNumber(assistant.usage.helpful)} ajudaram, ${formatNumber(assistant.usage.unhelpful)} não` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : null,
                  },
                  {
                    label: "XMLInter",
                    value: xml
                      ? [
                          `${formatNumber(xml.notes)} de ${formatNumber(xml.limit)} notas guardadas (${formatBytes(xml.bytes)} de ${formatBytes(xml.maxBytes)})`,
                          // O espaço é um só para todos: avisa antes de as importações começarem a ser recusadas.
                          xml.shared >= 0.8 && `os escritórios juntos já usam ${formatNumber(Math.floor(xml.shared * 100))}% do espaço do XMLInter`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : null,
                  },
                  {
                    label: "ConnectInter",
                    value: chat
                      ? [
                          !chatOn() && "Não aparece para o escritório: falta o aplicativo da Meta em Administração › Integrações",
                          `${chat.on} de ${chat.limit} ${chat.limit === 1 ? "número ligado" : "números ligados"}`,
                          chat.down > 0 && (chat.down === 1 ? "um número caiu" : `${chat.down} números caíram`),
                          chat.received + chat.sent > 0 && `${formatNumber(chat.received)} mensagens recebidas e ${formatNumber(chat.sent)} mandadas neste mês`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : null,
                  },
                  { label: "Situação", value: `${PARTNER_OFFICE_STATUS_LABELS[office.status]}${office.statusChangedAt ? ` desde ${formatDate(office.statusChangedAt)}` : ""}` },
                  { label: "Cadastrado em", value: formatDateTime(office.createdAt) },
                ]}
              />
            </CardContent>
          </Card>
          {comments.length ? (
            <Card className="mt-4">
              <CardHeader>
                <CardTitle>O que faltou nas respostas do Assistente de IA</CardTitle>
                <CardDescription>Só o que as pessoas do escritório escolheram enviar à Intercert.</CardDescription>
              </CardHeader>
              <CardContent>
                <AssistantComments comments={comments} />
              </CardContent>
            </Card>
          ) : null}
        </TabsContent>
        <TabsContent value="historico">
          <Card>
            <CardContent>
              {detail.history.length === 0 ? (
                <EmptyState size="sm" icon={<History />} title="Sem histórico ainda" />
              ) : (
                <ol className="flex flex-col divide-y divide-border">
                  {detail.history.map((h) => (
                    <li key={h.id} className="py-2.5">
                      <p className="text-sm font-medium text-foreground">{h.title}</p>
                      {h.description ? <p className="text-sm text-muted">{h.description}</p> : null}
                      <p className="text-xs text-muted">
                        {formatDateTime(h.occurredAt)} · {h.actorName}
                        {h.actorKind === "parceiro" ? " (pelo portal)" : ""}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </PageContainer>
  );
}
