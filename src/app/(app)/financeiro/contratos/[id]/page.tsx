import { signerWarnings } from "@/domain/contract-signers";
import { hasLockedValues, isBillingBeforeSignature, isSignatureLate, isSignedOutside } from "@/domain/contract-billing-early";
import { isPriorContract, validityLabel } from "@/domain/contract-term";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BadgeCheck, Building2, FileText, GitBranch, History } from "lucide-react";
import { ACCESS_DENIED_REDIRECT, can, getCurrentUser, requireScreen } from "@/server/auth/session";
import { list } from "@/server/db";
import { canSeeClient } from "@/server/clients/access";
import { getClientDataSuggestions } from "@/server/clients/data-suggestions";
import { COLLECTIONS, type Contact, type User } from "@/domain/types";
import { getContract, redactContractDetail } from "@/server/finance/queries";
import { FINANCIAL_STATUS_LABELS, FINANCIAL_STATUS_VARIANT } from "@/server/finance/schemas";
import { contractAccessById, financeCapabilities } from "@/server/finance/access";
import { stripBoleto } from "@/server/finance/redact";
import { signatureDocumentInfo } from "@/server/finance/contract-templates";
import { documentReadiness } from "@/server/finance/contract-document";
import { getIntegrationFlags } from "@/server/integrations/status";
import { dateKey, formatDate, formatRelative } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { ScreenLink } from "@/components/auth/access-provider";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { SlaBadge } from "@/components/ui/sla-badge";
import { UserChip } from "@/components/ui/user-chip";
import { Timeline } from "@/components/timeline/timeline";
import { CONTRACT_STATUS_LABELS, CONTRACT_STATUS_VARIANT } from "@/components/clients/labels";
import { BillingDataCard } from "@/components/finance/billing-data-card";
import { CancelContractCard } from "@/components/finance/cancel-contract-button";
import { ContractAmendmentsCard } from "@/components/finance/contract-amendments-card";
import { contractSignedFilePath } from "@/components/finance/contract-links";
import { EarlyBillingBadge, SignatureSituationCard } from "@/components/finance/signature-situation-card";
import { ContractBillingCard } from "@/components/finance/contract-billing-card";
import { ContractConditionsCard } from "@/components/finance/contract-conditions-card";
import { ContractReadjustmentCard } from "@/components/finance/contract-readjustment-card";
import { buildFlow, ContractFlow } from "@/components/finance/contract-flow";
import { ContractItemsCard } from "@/components/finance/contract-items-card";
import { ContractSummaryCard } from "@/components/finance/contract-summary-card";
import { DocumentsCard } from "@/components/finance/documents-card";
import { PendencyCard } from "@/components/finance/pendency-card";
import { PriorContractNote } from "@/components/finance/prior-contract-note";
import { ReleaseCard } from "@/components/finance/release-card";
import { SignatureCard } from "@/components/finance/signature-card";
import { FinanceAccessProvider } from "@/components/finance/finance-access";
import { money, RESTRICTED_HINT } from "@/components/finance/values";
import { PortalLinksCard } from "@/components/portal/portal-links-card";
import { listPortalLinks } from "@/server/portal/service";
import { listReadjustmentIndexOptions } from "@/server/finance-registry/indices";
import { getContractReadjustmentView } from "@/server/finance/readjustments";
import { listContractReservations } from "@/server/stock/queries";
import { ContractStockCard } from "@/components/stock/contract-stock-card";

type Params = Promise<{ id: string }>;

/** Título com número e cliente só para quem abre o contrato (tela + escopo, A30); os demais veem "Contrato". */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const [{ id }, user] = await Promise.all([params, getCurrentUser()]);
  if (!user || (await contractAccessById(user, id)) !== "ok") return { title: "Contrato" };
  const detail = await getContract(id);
  return { title: detail ? `Contrato ${detail.contract.number} — ${detail.client.tradeName}` : "Contrato" };
}

/**
 * Página do contrato: cabeçalho, fluxo visual, dados herdados da venda, itens, condições, signatários e
 * assinatura, cobrança, pendências, documentos, gate de liberação e histórico. No contrato anterior ao INTEROS
 * (`origin` "anterior"), uma nota fica no lugar do fluxo, da assinatura e da liberação, e nada leva ao documento do
 * modelo, que não é o assinado.
 * Acesso (catálogo): tela financeiro.contratos + escopo do contrato (fora do escopo → aviso de acesso negado);
 * seções Assinatura, Aditivos, Pendências, Documentos, Portal do cliente e Histórico (seção negada não é renderizada nem
 * enviada);
 * valores sob financeiro.valores.ver ∧ financeiro.contratos.valores.ver (sem eles, "Restrito" e números zerados);
 * cada botão pela chave da ação (financeCapabilities; as actions revalidam).
 */
export default async function ContractPage({ params }: { params: Params }) {
  const user = await requireScreen("financeiro.contratos");
  const { id } = await params;
  // Escopo antes de carregar o detalhe: contrato de outro dono fora do escopo → aviso de acesso negado.
  const access = await contractAccessById(user, id);
  if (access === "missing") notFound();
  if (access === "denied") redirect(ACCESS_DENIED_REDIRECT);
  const raw = await getContract(id);
  if (!raw) notFound();
  const caps = financeCapabilities(user);
  const hidden = !caps.contractValues;
  const valued = hidden ? redactContractDetail(raw) : raw;
  const detail = caps.billings.boletoView ? valued : { ...valued, billings: valued.billings.map(stripBoleto) };

  const { contract, client, billings, gate, users, step, project } = detail;
  const sections = caps.contracts;
  const closed = contract.status === "liberado" || contract.status === "cancelado";
  const sent = Boolean(contract.signatureEnvelopeId);
  const signedByAll = sent && contract.signers.length > 0 && contract.signers.every((s) => s.status === "assinado");
  const prior = isPriorContract(contract);
  // Contrato já valendo: itens e condições mudam por aditivo (o anterior ao INTEROS chega liberado).
  const amendable = prior ? contract.status !== "cancelado" : signedByAll && !closed;
  const hasBillings = hasLockedValues(billings);
  // Cobrado antes da assinatura: com cobrança gerada, os itens travam para o contrato bater com o boleto.
  const early = isBillingBeforeSignature(contract);
  const late = isSignatureLate(contract, dateKey(new Date()));
  const signedOutside = isSignedOutside(contract);
  const paymentCheck = gate.checks.find((c) => c.key === "pagamento");
  const owner = contract.ownerId ? users[contract.ownerId] : undefined;
  // Portal do cliente (D31): seção própria; links lidos só para quem a vê.
  const portal = sections.portalView ? await listPortalLinks(client.id) : null;
  // Modelo do documento, autenticação e download do PDF/Word (o arquivo vai ao cliente: exige ver os valores).
  const documentInfo = sections.signatureView && !prior && !signedOutside ? await signatureDocumentInfo(raw.contract, sections.documentsView && !hidden) : undefined;
  // Variáveis do modelo que ainda não têm dado, como o PRÓXIMO envio vai gerar (modelo atual + signatário da
  // Intercert): a tela lista o que falta e o botão de gerar/reenviar fica bloqueado até completar.
  const readiness = sections.signatureView && !closed && detail.editable ? ((await documentReadiness(raw.contract)) ?? undefined) : undefined;
  // Quem pode ser escolhido como signatário: contatos do cliente e equipe ativa (só para quem edita signatários).
  const signerOptions = sections.signatureView && sections.signersEdit && !closed ? await loadSignerOptions(client.id) : undefined;
  // O que o INTEROS já sabe do cliente (contatos, signatários, criação da empresa no ERP): sugerido, não pedido de novo.
  const suggestions = sections.edit && !closed ? await getClientDataSuggestions(client, raw.contract) : undefined;
  // A opção "cadastrar novo contato" só aparece quando a action vai aceitar: chave de contatos E cliente no escopo.
  const canCreateContact = signerOptions ? can(user, "operacao.clientes.contatos.editar") && (await canSeeClient(user, client)) : false;
  // Avisos sobre quem assina (nome de teste, equipe assinando pelo cliente): calculados aqui para quem edita E para
  // quem só envia — a confirmação antes do envio vale para os dois.
  const warningOptions = sections.signatureView && !closed && (sections.signersEdit || sections.signatureSend) ? (signerOptions ?? (await loadSignerOptions(client.id))) : undefined;
  const signersWarnings = warningOptions
    ? signerWarnings(
        raw.contract.signers,
        warningOptions.users.map((u) => u.email),
        warningOptions.contacts.flatMap((c) => (c.email ? [c.email] : [])),
      )
    : [];
  // Reajuste anual: índices do cadastro (campos de condições) e a situação/prévia do próximo reajuste.
  // Equipamentos do contrato no estoque: só para quem vê a tela Estoque.
  const [indexOptions, readjustmentView, stockRows] = await Promise.all([
    listReadjustmentIndexOptions(),
    sections.readjustView ? getContractReadjustmentView(raw.contract, raw.amendments, { hideValues: hidden }) : Promise.resolve(null),
    can(user, "operacao.estoque.ver") ? listContractReservations(contract.id) : Promise.resolve([]),
  ]);

  return (
    <FinanceAccessProvider value={caps}>
      <PageContainer>
        <PageHeader
          // O número não quebra no hífen ("CT-2026-" / "0032"): sem espaço ao lado dos botões, desce inteiro.
          title={
            <>
              Contrato <span className="whitespace-nowrap">{contract.number}</span>
            </>
          }
          badge={
            <>
              <Badge variant={CONTRACT_STATUS_VARIANT[contract.status]}>
                {CONTRACT_STATUS_LABELS[contract.status]}
              </Badge>
              {detail.expired ? (
                <Badge variant="danger" title={`Vigência terminou em ${formatDate(contract.endDate)} sem renovação`}>
                  Vencido
                </Badge>
              ) : null}
              {early ? <EarlyBillingBadge signBy={contract.billingBeforeSignature!.signBy} late={late} /> : null}
            </>
          }
          description={
            <>
              <ScreenLink href={`/clientes/${client.id}?aba=financeiro`} className="font-medium text-foreground hover:text-brand" fallback={<span className="font-medium text-foreground">{client.tradeName}</span>}>
                {client.tradeName}
              </ScreenLink>{" "}
              · versão {contract.version}
              {!prior && sections.historyView && sections.documentsView && (contract.previousVersions?.length ?? 0) > 0 ? (
                <>
                  {" "}
                  (<Link href={`/financeiro/contratos/${contract.id}/documento?versao=${contract.previousVersions![contract.previousVersions!.length - 1].version}`} className="hover:text-brand">
                    {contract.previousVersions!.length} anterior(es)
                  </Link>)
                </>
              ) : null}{" "}
              · {prior ? "anterior ao INTEROS" : `criado ${formatRelative(contract.createdAt)}`}
            </>
          }
          breadcrumbs={[{ label: "Financeiro", href: "/financeiro" }, { label: "Contratos", href: "/financeiro/contratos" }, { label: contract.number }]}
          actions={
            <>
              {sections.documentsView && signedOutside ? (
                <Button asChild variant="outline" className="h-11 md:h-9">
                  <a href={contractSignedFilePath(contract.id)} target="_blank" rel="noreferrer">
                    <FileText /> Ver contrato assinado
                  </a>
                </Button>
              ) : sections.documentsView && !prior ? (
                <Button asChild variant="outline" className="h-11 md:h-9">
                  <Link href={`/financeiro/contratos/${contract.id}/documento`}>
                    <FileText /> Ver contrato
                  </Link>
                </Button>
              ) : null}
              <ScreenLink href={`/clientes/${client.id}?aba=financeiro`} className={buttonVariants({ variant: "outline", className: "h-11 md:h-9" })}>
                <Building2 /> Ficha do cliente
              </ScreenLink>
              {step ? (
                <ScreenLink href={`/workflow?etapa=${step.id}`} className={buttonVariants({ variant: "outline", className: "h-11 md:h-9" })}>
                  <GitBranch /> Etapa Financeiro
                </ScreenLink>
              ) : null}
            </>
          }
        />

        {contract.status === "cancelado" ? (
          <p className="mb-4 rounded-lg border border-danger/35 bg-danger-soft px-4 py-3 text-sm text-danger-fg">
            Contrato cancelado{contract.cancelledAt ? ` em ${formatDate(contract.cancelledAt)}` : ""}
            {contract.cancelledBy && users[contract.cancelledBy] ? ` por ${users[contract.cancelledBy].name}` : ""}
            {contract.cancelReason ? ` · Motivo: ${contract.cancelReason}` : ""}
          </p>
        ) : null}

        {/* Resumo: 6 colunas só com o cartão largo (no iPad em pé os valores encostavam uns nos outros); 3 ou 2 antes. */}
        <Card className="mb-4 @container">
          <CardContent className="grid grid-cols-2 gap-4 py-4 @xl:grid-cols-3 @3xl:grid-cols-6">
            <div>
              <p className="label-caps">Mensal</p>
              <p className="text-lg font-semibold tabular-nums" title={hidden ? RESTRICTED_HINT : undefined}>{money(contract.monthlyTotal, hidden)}</p>
            </div>
            <div>
              <p className="label-caps">Adesão</p>
              <p className="text-lg font-semibold tabular-nums" title={hidden ? RESTRICTED_HINT : undefined}>{money(contract.setupTotal, hidden)}</p>
            </div>
            <div>
              <p className="label-caps">Hardware</p>
              <p className="text-lg font-semibold tabular-nums" title={hidden ? RESTRICTED_HINT : undefined}>{money(contract.hardwareTotal, hidden)}</p>
            </div>
            <div>
              <p className="label-caps">Situação financeira</p>
              <Badge variant={FINANCIAL_STATUS_VARIANT[contract.financialStatus]} size="sm" className="mt-1">
                {FINANCIAL_STATUS_LABELS[contract.financialStatus]}
              </Badge>
            </div>
            <div className="min-w-0">
              <p className="label-caps">Responsável</p>
              <div className="mt-1">{owner ? <UserChip name={owner.name} avatarUrl={owner.avatarUrl} size="sm" /> : <span className="text-sm text-muted">—</span>}</div>
            </div>
            <div>
              <p className="label-caps">SLA da etapa</p>
              <div className="mt-1">
                {step?.sla && !closed ? <SlaBadge state={step.sla.state} remainingMs={step.sla.remainingMs} /> : <span className="text-sm text-muted">{closed && !prior ? "Etapa encerrada" : "—"}</span>}
              </div>
            </div>
          </CardContent>
          <div className="border-t border-border px-5 py-4">
            {prior ? <PriorContractNote clientId={client.id} legacyNumbers={contract.legacyContractIds} /> : <ContractFlow steps={buildFlow(contract, billings, paymentCheck ? paymentCheck.ok : hasBillings)} />}
          </div>
        </Card>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <ContractSummaryCard summary={detail.summary} />
            {/* Itens e condições (a condição de pagamento cita valores) pedem os valores para editar; dados de faturamento, só a chave. */}
            <ContractItemsCard contractId={contract.id} items={contract.items} products={detail.products} canEdit={sections.edit && !hidden && detail.editable && !hasBillings} sent={sent} version={contract.version} amendable={amendable} />
            <ContractConditionsCard contract={contract} canEdit={sections.edit && !hidden && detail.editable} sent={sent} amendable={amendable} indices={indexOptions} />
            {readjustmentView && contract.status !== "cancelado" ? <ContractReadjustmentCard contractId={contract.id} rule={readjustmentView.rule} baseDate={readjustmentView.baseDate} baseLabel={readjustmentView.baseLabel} state={readjustmentView.state} log={readjustmentView.log} hideValues={hidden} indexHref={readjustmentView.indexId ? `/financeiro/cadastros?aba=indices&item=${readjustmentView.indexId}` : undefined} /> : null}
            {sections.amendmentsView && contract.saleMode !== "venda_simples" && (signedByAll || prior || detail.amendments.length > 0) ? <ContractAmendmentsCard contract={contract} amendments={detail.amendments} products={detail.products} closed={contract.status === "cancelado"} indices={indexOptions} /> : null}
            {!prior && !signedByAll && contract.status !== "cancelado" && contract.saleMode !== "venda_simples" ? (
              <SignatureSituationCard key={contract.billingBeforeSignature?.authorizedAt ?? "sem"} contract={contract} hasBillings={hasBillings} late={late} hideValues={hidden} />
            ) : null}
            {caps.billings.view ? (
              <ContractBillingCard
                contractId={contract.id}
                clientName={client.tradeName}
                billings={billings}
                // Contrato anterior ao INTEROS já chegou liberado: nenhum pagamento o libera.
                requiredBillingId={prior ? undefined : detail.requiredBillingId}
                canGenerate={(signedByAll || early) && !hasBillings && contract.status !== "cancelado"}
                waitingSignature={!signedByAll && !prior && !early}
                pendingRecurring={detail.pendingRecurring}
                hideValues={hidden}
              />
            ) : null}
            {portal ? <PortalLinksCard clientId={client.id} contractId={contract.id} clientName={client.tradeName} links={portal.active} inactiveCount={portal.inactiveCount} canCreate={sections.portalCreate && contract.status !== "cancelado"} canRevoke={sections.portalRevoke} /> : null}
            {sections.historyView ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <History className="size-4 text-muted" /> Histórico
                  </CardTitle>
                  <CardDescription>Eventos deste contrato, das suas cobranças, aditivos e renovações — com quem fez, quando e o que mudou (de → para).</CardDescription>
                </CardHeader>
                <CardContent className="pt-0">
                  <Timeline events={detail.history} pageSize={25} emptyTitle="Sem eventos ainda" />
                </CardContent>
              </Card>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            {contract.saleMode === "venda_simples" ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <BadgeCheck className="size-4 text-muted" /> Venda de certificado
                  </CardTitle>
                  <CardDescription>Venda simples: o aceite na compra substitui a assinatura do contrato e não há liberação para implantação. Depois do pagamento, a validação e a emissão seguem pela fila de Certificados.</CardDescription>
                </CardHeader>
                <CardContent className="pt-0">
                  <ScreenLink href="/certificados" className={buttonVariants({ variant: "outline", className: "h-11 md:h-9" })}>
                    Abrir Certificados
                  </ScreenLink>
                </CardContent>
              </Card>
            ) : prior ? null : (
              <ReleaseCard
                contractId={contract.id}
                number={contract.number}
                gate={gate}
                released={contract.releasedAt ? { at: contract.releasedAt, byName: contract.releasedBy ? users[contract.releasedBy]?.name : undefined } : undefined}
                project={project ? { id: project.id, name: project.name, dueDate: project.dueDate, ownerName: users[project.ownerId]?.name } : null}
                closed={closed}
              />
            )}
            {sections.signatureView && !prior ? (
              <SignatureCard contract={contract} sentAt={detail.sentAt} reminders={detail.reminders} editable={detail.editable} clientName={client.tradeName} clientId={client.id} signerOptions={signerOptions} signerWarnings={signersWarnings} canCreateContact={canCreateContact} integrations={await getIntegrationFlags()} documentInfo={documentInfo} readiness={readiness} canEditTemplates={can(user, "financeiro.assinaturas.modelos.editar")}
                canEditBilling={sections.edit && !closed}
                canEditSignatureSettings={can(user, "financeiro.assinaturas.configuracao.editar")}
                contactSuggestion={suggestions?.contact}
              />
            ) : null}
            {stockRows.length ? <ContractStockCard rows={stockRows} /> : null}
            {sections.pendenciesView ? <PendencyCard contractId={contract.id} pendingReason={contract.pendingReason} isPending={contract.status === "pendencia"} closed={closed} /> : null}
            <BillingDataCard
              contractId={contract.id}
              clientId={client.id}
              clientName={client.tradeName}
              data={detail.billingData}
              canEdit={sections.edit && !closed}
              fromOpportunity={Boolean(raw.opportunity?.billingData)}
              suggestions={suggestions}
            />
            {sections.documentsView ? <DocumentsCard contractId={contract.id} documents={detail.documents} users={users} /> : null}
            {sections.cancel && !closed ? <CancelContractCard contractId={contract.id} number={contract.number} openBillings={billings.filter((b) => b.status === "aberta" || b.status === "vencida").length} /> : null}
            {contract.startDate ? (
              <p className="px-1 text-xs text-muted">Vigência {validityLabel(contract.startDate, contract.endDate)}</p>
            ) : null}
          </div>
        </div>
      </PageContainer>
    </FinanceAccessProvider>
  );
}

async function loadSignerOptions(clientId: string) {
  const [contacts, users] = await Promise.all([list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", clientId]] }), list<User>(COLLECTIONS.users, { where: [["active", "==", true]] })]);
  return {
    contacts: contacts.map((c) => ({ id: c.id, name: c.name, email: c.email, role: c.role, isPrimary: c.isPrimary })),
    users: users.filter((u) => u.email).map((u) => ({ id: u.id, name: u.name, email: u.email })),
  };
}
