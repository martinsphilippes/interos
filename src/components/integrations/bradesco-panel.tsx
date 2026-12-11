import type { ReactNode } from "react";
import { CheckCircle2, CircleDashed, Clock3, TriangleAlert } from "lucide-react";
import type { CurrentUser } from "@/domain/types";
import { BANK_ENVIRONMENT_LABELS, BANK_TOKEN_API_LABELS, CERTIFICATE_STATE_LABELS, PIX_KEY_TYPE_LABELS, type ReadinessStatus } from "@/domain/banking";
import { can } from "@/server/auth/session";
import { getBradescoAdminSummary } from "@/server/integrations/bradesco/store";
import QRCode from "qrcode";
import { BOLETO_SPECIES, boletoRegistrationIssues, type BankCallAttempt, type BankCallDiagnostic, type BankIssueTest } from "@/domain/bradesco-cobranca";
import { TITLE_TEST_API_LABELS, type BankTitlesTest } from "@/domain/bradesco-titulos";
import { formatCurrency, formatDate, formatDateKey, formatDateTime } from "@/lib/format";
import { CopyLine } from "@/components/conversations/channel-connect";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  BradescoCertificateForm,
  BradescoCollectionForm,
  BradescoHomologCertificateForm,
  BradescoIssueTestButton,
  BradescoPixKeyForm,
  BradescoPublicCertificateDownload,
  BradescoRemoveCertificate,
  BradescoTestConnection,
  BradescoTitlesTestButton,
  CertificateSeal,
} from "./bradesco-actions";

const STATUS_ICON: Record<ReadinessStatus, ReactNode> = {
  ok: <CheckCircle2 className="size-4 text-success-fg" aria-label="Pronto" />,
  pendente: <CircleDashed className="size-4 text-muted" aria-label="Falta" />,
  atencao: <TriangleAlert className="size-4 text-warning-fg" aria-label="Atenção" />,
  aguardando: <Clock3 className="size-4 text-info-fg" aria-label="Aguardando" />,
};

const CERT_BADGE = { valido: "success", vence_em_breve: "warning", vencido: "danger", ainda_nao_vale: "warning" } as const;

/**
 * Administração › Integrações › Bradesco (docs/integracao-bradesco.md, parte 1): o que falta para emitir boleto e Pix
 * pelo banco, o certificado digital (envio, dados públicos, parte pública para cadastrar no banco) e a chave Pix.
 * Client ID e Client Secret aparecem só como "preenchido" (os valores ficam na Vercel).
 */
export async function BradescoPanel({ user }: { user: CurrentUser }) {
  const s = await getBradescoAdminSummary();
  const canEdit = can(user, "admin.integracoes.bradesco-configurar") && Boolean(s.environment);
  const canTest = can(user, "admin.integracoes.bradesco-testar") && Boolean(s.environment);
  const cert = s.certificate;
  const test = s.lastTest;
  return (
    <Card className="mt-5" id="bradesco">
      <CardContent className="flex flex-col gap-5 p-5 text-sm">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="label-caps">Bradesco · boleto e Pix</p>
            <h2 className="text-base font-semibold">{s.environment ? `Ambiente de ${BANK_ENVIRONMENT_LABELS[s.environment].toLowerCase()}` : "Ambiente não definido"}</h2>
            <p className="mt-1 text-xs text-muted">Siga a lista abaixo na ordem. Os valores das credenciais nunca aparecem aqui.</p>
          </div>
          {s.environment ? <Badge variant={s.environment === "producao" ? "brand" : "info"}>{BANK_ENVIRONMENT_LABELS[s.environment]}</Badge> : <Badge variant="warning">Defina BRADESCO_AMBIENTE</Badge>}
        </div>

        <section aria-labelledby="bradesco-secao-falta">
          <h3 id="bradesco-secao-falta" className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            O que está pronto e o que falta
          </h3>
          <ol className="flex flex-col gap-2">
            {s.readiness.map((item) => (
              <li key={item.key} className="flex items-start gap-2 rounded-lg border border-border px-3 py-2">
                <span className="mt-0.5 shrink-0">{STATUS_ICON[item.status]}</span>
                <span className="min-w-0">
                  <span className="font-medium">{item.label}</span>
                  <span className="block text-xs text-muted">{item.detail}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="bradesco-secao-variaveis">
          <h3 id="bradesco-secao-variaveis" className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            Variáveis na Vercel
          </h3>
          <ul className="flex flex-wrap gap-2">
            {s.variables.map((v) => (
              <li key={v.name}>
                <Badge variant={v.set ? "success" : "muted"} className="font-mono">
                  {v.name}: {v.set ? "preenchida" : "falta"}
                </Badge>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="bradesco-secao-certificado" className="flex flex-col gap-3">
          <h3 id="bradesco-secao-certificado" className="text-xs font-semibold uppercase tracking-wide text-muted">
            Certificado digital (mTLS)
          </h3>
          {cert ? (
            <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{cert.subject}</span>
                <Badge variant={CERT_BADGE[cert.state]}>{CERTIFICATE_STATE_LABELS[cert.state]}</Badge>
                {cert.icpBrasil ? <Badge variant="muted">ICP-Brasil</Badge> : cert.selfSigned ? <Badge variant="muted">Autoassinado</Badge> : null}
              </div>
              <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                <div>
                  <dt className="inline text-muted">Emissor: </dt>
                  <dd className="inline">{cert.issuer}</dd>
                </div>
                {cert.cnpj ? (
                  <div>
                    <dt className="inline text-muted">CNPJ: </dt>
                    <dd className="inline font-mono">{cert.cnpj}</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="inline text-muted">Validade: </dt>
                  <dd className="inline">
                    {formatDate(cert.validFrom)} a {formatDate(cert.validTo)}
                    {cert.daysLeft >= 0 ? ` (${cert.daysLeft} dias)` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="inline text-muted">Chave: </dt>
                  <dd className="inline">RSA {cert.keyBits} bits</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="inline text-muted">Impressão digital (SHA-256): </dt>
                  <dd className="inline break-all font-mono">{cert.fingerprint256}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="inline text-muted">Enviado por </dt>
                  <dd className="inline">
                    {cert.uploadedByName} em {formatDateTime(cert.uploadedAt)}
                  </dd>
                </div>
              </dl>
              <CertificateSeal opens={cert.opens} />
              <div className="flex flex-wrap gap-2">
                {cert.pem ? <BradescoPublicCertificateDownload pem={cert.pem} fileName={`bradesco-${s.environment ?? "certificado"}-parte-publica.cer`} /> : null}
                {canTest && cert.opens && s.testableApis.length > 0 ? <BradescoTestConnection /> : null}
                {canEdit ? <BradescoRemoveCertificate /> : null}
              </div>
              <p className="text-xs text-muted">
                A credencial (Client ID e Secret) é gerada no portal do Bradesco com a parte pública deste certificado (o &ldquo;.cer em base64&rdquo; que o portal pede) e fica presa a ele: com um certificado novo, gere credenciais novas e atualize-as na Vercel. A parte pública não é segredo. Depois, use «Testar conexão».
              </p>
              {test ? (
                <div className="rounded-md bg-surface-muted px-3 py-2 text-xs">
                  <p className="font-medium">
                    Último teste: {formatDateTime(test.at)} · {test.byName}
                    {test.current ? "" : " (feito com outro certificado — teste de novo)"}
                  </p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {test.results.map((r) => (
                      <li key={r.api} className="flex items-start gap-1.5">
                        <span className="mt-0.5 shrink-0">{r.ok ? STATUS_ICON.ok : STATUS_ICON.atencao}</span>
                        <span>
                          <span className="font-medium">{BANK_TOKEN_API_LABELS[r.api]}:</span> {r.message}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-muted">Nenhum certificado neste ambiente. Use o e-CNPJ A1 (arquivo .pfx e a senha) do mesmo CNPJ da conta Bradesco — de preferência um só para esta integração.</p>
          )}
          {canEdit ? <BradescoCertificateForm hasCertificate={Boolean(cert)} /> : null}
          {canEdit && s.environment === "homologacao" ? <BradescoHomologCertificateForm hasCertificate={Boolean(cert)} /> : null}
        </section>

        <section aria-labelledby="bradesco-secao-cobranca" className="flex flex-col gap-3">
          <h3 id="bradesco-secao-cobranca" className="text-xs font-semibold uppercase tracking-wide text-muted">
            Boleto com QR Code (API de Cobrança)
          </h3>
          <p className="text-xs text-muted">
            {s.environment === "homologacao"
              ? "Em homologação o Bradesco responde aos exemplos de teste dele (beneficiário, negociação e pagador fictícios). Os dados do seu contrato de cobrança são pedidos aqui quando o ambiente for produção."
              : s.collection
                ? `Agência ${s.collection.agency} · conta de cobrança ${s.collection.account} · carteira ${String(s.collection.wallet).padStart(2, "0")} · ${BOLETO_SPECIES[s.collection.species] ?? `espécie ${s.collection.species}`} · multa ${s.collection.finePct}% · juros ${s.collection.interestMonthPct}% a.m.`
                : "Dados do contrato de cobrança ainda não informados."}
          </p>
          {canEdit && s.environment === "producao" ? <BradescoCollectionForm current={s.collection} certificateSubject={s.certificate?.subject} /> : null}
          {canTest && s.environment === "homologacao" && cert?.opens && s.testableApis.includes("cobranca") ? (
            <div className="flex flex-wrap items-center gap-2">
              <BradescoIssueTestButton />
              <span className="text-xs text-muted">Manda ao ambiente de testes do Bradesco o boleto de exemplo da documentação dele (R$ 60,00, dados fictícios). Nada é cobrado de verdade.</span>
            </div>
          ) : null}
          {s.lastIssueTest ? <IssueTestResult test={s.lastIssueTest} /> : null}
          {canTest && s.environment === "homologacao" && cert?.opens && s.testableApis.includes("cobranca") ? (
            <div className="flex flex-wrap items-center gap-2">
              <BradescoTitlesTestButton />
              <span className="text-xs text-muted">Manda ao ambiente de testes do Bradesco os exemplos da documentação dele para consultar um boleto, listar os boletos pagos e dar baixa (cancelar). Dados fictícios: nada de verdade é consultado nem cancelado.</span>
            </div>
          ) : null}
          {s.lastTitlesTest ? <TitlesTestResult test={s.lastTitlesTest} /> : null}
        </section>

        <section aria-labelledby="bradesco-secao-pix" className="flex flex-col gap-2">
          <h3 id="bradesco-secao-pix" className="text-xs font-semibold uppercase tracking-wide text-muted">
            Chave Pix que recebe
          </h3>
          {s.pixKey ? (
            <p>
              {PIX_KEY_TYPE_LABELS[s.pixKey.type]}: <span className="font-mono">{s.pixKey.value}</span>
              <span className="block text-xs text-muted">
                Definida por {s.pixKey.updatedByName} em {formatDateTime(s.pixKey.updatedAt)}.
              </span>
            </p>
          ) : (
            <p className="text-muted">Nenhuma chave Pix definida neste ambiente.</p>
          )}
          {canEdit ? <BradescoPixKeyForm current={s.pixKey?.value} /> : null}
        </section>

        {!s.environment ? <p className="text-xs text-warning-fg">Defina BRADESCO_AMBIENTE na Vercel (homologacao ou producao) e faça um novo deploy: o certificado e a chave Pix são guardados por ambiente.</p> : null}
      </CardContent>
    </Card>
  );
}

/** Resultado do último boleto de teste: linha digitável, código de barras e o QR Code Pix (desenhado no servidor). */
async function IssueTestResult({ test }: { test: BankIssueTest }) {
  const reg = test.registration;
  const qr = reg?.pixCopiaECola ? await QRCode.toString(reg.pixCopiaECola, { type: "svg", margin: 1, errorCorrectionLevel: "M" }) : null;
  const issues = reg ? boletoRegistrationIssues(reg, test) : [];
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Último boleto de teste</span>
        <Badge variant={test.ok ? "success" : "danger"}>{test.ok ? "Registrado" : "Recusado"}</Badge>
        <span className="text-xs text-muted">
          {formatDateTime(test.at)} · {test.byName} · {formatCurrency(test.amountCents / 100)} · vence {formatDateKey(test.dueDate)} · exemplo de teste do Bradesco
        </span>
      </p>
      {!test.ok ? <p className="text-xs text-danger-fg">{test.message}</p> : null}
      {test.diagnostic ? <CallDiagnostic diagnostic={test.diagnostic} /> : null}
      {reg ? (
        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-xs text-muted">
              Nosso número <span className="font-mono text-foreground">{reg.nossoNumero}</span>
              {reg.status ? ` · situação ${reg.status}` : ""}
            </p>
            <CopyLine label="Linha digitável" value={reg.linhaDigitavel} />
            {reg.codigoBarras ? <CopyLine label="Código de barras (44 dígitos)" value={reg.codigoBarras} /> : null}
            {reg.pixCopiaECola ? <CopyLine label="Pix copia e cola" value={reg.pixCopiaECola} /> : <p className="text-xs text-warning-fg">O banco registrou o boleto sem QR Code (confira a chave Pix vinculada à negociação de cobrança).</p>}
            {issues.length ? (
              <div className="text-xs text-warning-fg">
                <p>A conferência do INTEROS encontrou:</p>
                <ul className="ml-4 list-disc">
                  {issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
                <p className="mt-1">
                  Em homologação isso vem do simulador do Bradesco: ele devolve dados de exemplo e, depois de calcular os dígitos, zera o valor e troca o nome do recebedor do Pix. A comunicação com o banco funcionou; só não use esses dados para pagar.
                </p>
              </div>
            ) : (
              <p className="text-xs text-success-fg">Conferência do INTEROS: dígito, vencimento e valor do código de barras conferem{reg.pixCopiaECola ? ", e o CRC do Pix também" : ""}.</p>
            )}
          </div>
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img alt="QR Code Pix do boleto de teste" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`} className="size-40 rounded-md bg-white p-1" />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Resultado do último «Testar consulta, lista e baixa»: cada operação, o que o banco respondeu e, na recusa, o detalhe. */
function TitlesTestResult({ test }: { test: BankTitlesTest }) {
  const failed = test.results.filter((r) => !r.ok).length;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Último teste da consulta, lista e baixa</span>
        <Badge variant={failed ? "danger" : "success"}>{failed ? `${failed} com problema` : "Todas responderam"}</Badge>
        <span className="text-xs text-muted">
          {formatDateTime(test.at)} · {test.byName} · exemplos de teste do Bradesco
        </span>
      </p>
      <ul className="flex flex-col gap-2 text-xs">
        {test.results.map((r) => (
          <li key={r.api} className="flex min-w-0 flex-col gap-1">
            <span className="flex items-start gap-1.5">
              <span className="mt-0.5 shrink-0">{r.ok ? STATUS_ICON.ok : STATUS_ICON.atencao}</span>
              <span className="min-w-0 break-words">
                <span className="font-medium">{TITLE_TEST_API_LABELS[r.api]}:</span> {r.message}
              </span>
            </span>
            {r.diagnostic ? <CallDiagnostic diagnostic={r.diagnostic} /> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

const SCHEME_LABEL: Record<BankCallAttempt["scheme"], string> = { raw: "token puro", bearer: "Bearer" };

/** O que o banco respondeu numa recusa (sem segredo), para mandar ao suporte ou aos técnicos do banco. */
function CallDiagnostic({ diagnostic: d }: { diagnostic: BankCallDiagnostic }) {
  return (
    <details className="rounded-md border border-border bg-surface-muted p-2 text-xs">
      <summary className="cursor-pointer font-medium">Detalhe técnico (para o suporte)</summary>
      <div className="mt-2 flex min-w-0 flex-col gap-1.5 text-muted">
        <p>
          Resposta <span className="font-mono text-foreground">{d.status}</span> em <span className="break-all font-mono">POST {d.path}</span>
        </p>
        <p>
          Tentativas:{" "}
          {d.attempts.map((a, i) => (
            <span key={i}>
              {i ? " · " : ""}
              {SCHEME_LABEL[a.scheme]}
              {a.freshToken ? " (token novo)" : ""} → <span className="font-mono text-foreground">{a.status}</span>
            </span>
          ))}
        </p>
        {d.clientIdEnd ? (
          <p>
            Credencial da Cobrança: Client ID terminado em <span className="font-mono text-foreground">…{d.clientIdEnd}</span> ({d.sameCredentialAsPix ? "a mesma do Pix" : "diferente da do Pix"})
          </p>
        ) : null}
        {Object.keys(d.headers).length ? (
          <div>
            <p>Cabeçalhos da resposta:</p>
            <ul className="mt-1 flex flex-col gap-0.5 font-mono">
              {Object.entries(d.headers).map(([name, value]) => (
                <li key={name} className="break-all">
                  {name}: {value}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="break-all">
          Corpo da resposta:{" "}
          <span className="font-mono text-foreground">{d.echo ? "o próprio pedido enviado, devolvido sem mensagem (eco)" : (d.body ?? "(vazio)")}</span>
        </p>
      </div>
    </details>
  );
}
