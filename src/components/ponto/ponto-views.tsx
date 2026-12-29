import Link from "next/link";
import { AlertTriangle, Database, Lock } from "lucide-react";
import {
  PONTO_EXPORTS,
  PONTO_NOW_LABELS,
  PONTO_OCCURRENCE_LABELS,
  PONTO_REQUEST_STATUS_LABELS,
  PONTO_SEVERE_OCCURRENCES,
  PONTO_SUBSCRIPTION_LABELS,
  formatCnpj,
  formatMinutes,
  monthLabel,
  type PontoClosure,
  type PontoCompanySummary,
  type PontoEmployee,
  type PontoHoursRow,
  type PontoNowStatus,
  type PontoOccurrence,
  type PontoPunchDay,
  type PontoRequest,
  type PontoSubscription,
} from "@/domain/ponto/types";
import { formatDateKey, formatPercent } from "@/lib/format";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Variant = BadgeProps["variant"];

const NOW_VARIANT: Record<PontoNowStatus, Variant> = { trabalhando: "success", intervalo: "info", saiu: "muted", fora_do_horario: "muted", demitido: "danger" };
const SUB_VARIANT: Record<PontoSubscription, Variant> = { em_dia: "success", pendente: "warning", suspensa: "danger" };

/** Aviso fixo enquanto os dados vierem da simulação. */
export function SimulationNotice() {
  return (
    <div className="mb-4 flex items-start gap-2 rounded-lg border border-info/35 bg-info-soft px-4 py-3 text-sm text-info-fg">
      <Database className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        <b>Dados simulados.</b> Empresas e pessoas de exemplo, até a Intercert receber a chave de parceiro do sistema de ponto. Nada aqui grava ou envia
        para o ponto.
      </p>
    </div>
  );
}

export function SubscriptionBadge({ value }: { value: PontoSubscription }) {
  return <Badge variant={SUB_VARIANT[value]}>{PONTO_SUBSCRIPTION_LABELS[value]}</Badge>;
}

export function ClosureBadge({ closure }: { closure: PontoCompanySummary["closure"] }) {
  if (closure.state === "assinado") return <Badge variant="success">Fechado e assinado</Badge>;
  if (closure.state === "assinaturas_pendentes") return <Badge variant="warning">{`Fechado, ${closure.signed} de ${closure.total} assinaram`}</Badge>;
  if (closure.state === "nao_fechado") return <Badge variant="danger">Não fechado</Badge>;
  return <Badge variant="danger">Sem marcações</Badge>;
}

function PlanUse({ row }: { row: PontoCompanySummary }) {
  if (!row.maxEmployees) return <span className="text-sm">{`${row.activeEmployees} colaboradores`}</span>;
  return (
    <div className="min-w-32">
      <span className="text-sm">{`${row.activeEmployees} de ${row.maxEmployees} colaboradores`}</span>
      <Progress className="mt-1.5" value={Math.min(100, (row.activeEmployees / row.maxEmployees) * 100)} tone={row.nearLimit ? "warning" : "brand"} />
    </div>
  );
}

export function CompaniesTable({ rows }: { rows: PontoCompanySummary[] }) {
  if (rows.length === 0) return <EmptyState title="Nenhuma empresa encontrada" description="Ajuste a busca para ver as empresas do sistema de ponto." />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Empresa</TableHead>
          <TableHead>Plano e uso</TableHead>
          <TableHead>Uso em 7 dias</TableHead>
          <TableHead>Solicitações</TableHead>
          <TableHead>Fechamento do mês</TableHead>
          <TableHead>Assinatura</TableHead>
          <TableHead>Cliente no INTEROS</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell>
              <Link href={`/cs/ponto/${encodeURIComponent(r.id)}`} className="font-medium text-foreground hover:text-brand-fg">
                {r.name}
              </Link>
              <div className="text-xs text-muted">{formatCnpj(r.cnpj)}</div>
              {r.planName ? <div className="text-xs text-muted">{r.planName}</div> : null}
            </TableCell>
            <TableCell>
              <PlanUse row={r} />
            </TableCell>
            <TableCell>
              <span className="tabular-nums">{formatPercent(r.usage7d)}</span> {r.lowUsage ? <Badge variant="danger">Pouco uso</Badge> : null}
            </TableCell>
            <TableCell>{r.pendingRequests ? <Badge variant="warning">{`${r.pendingRequests} pendentes`}</Badge> : <Badge variant="muted">Nenhuma</Badge>}</TableCell>
            <TableCell>
              <ClosureBadge closure={r.closure} />
            </TableCell>
            <TableCell>
              <SubscriptionBadge value={r.subscription} />
            </TableCell>
            <TableCell>{r.clientId ? <span className="text-xs text-muted">Ligado pelo CNPJ</span> : <Badge variant="danger">Sem cliente</Badge>}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function NowTable({ employees }: { employees: PontoEmployee[] }) {
  const rows = employees.filter((e) => e.status !== "demitido");
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Colaborador</TableHead>
          <TableHead>Situação</TableHead>
          <TableHead>Desde</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((e) => (
          <TableRow key={e.id}>
            <TableCell>{e.name}</TableCell>
            <TableCell>
              <Badge variant={NOW_VARIANT[e.status]}>{PONTO_NOW_LABELS[e.status]}</Badge>
            </TableCell>
            <TableCell className="tabular-nums">{e.since ?? "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function EmployeesTable({ employees, accountant }: { employees: (Omit<PontoEmployee, "cpf" | "needPoint"> & { cpfMasked?: string; needPoint?: boolean })[]; accountant: boolean }) {
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Nome</TableHead>
            <TableHead>Cargo</TableHead>
            <TableHead>Jornada</TableHead>
            <TableHead>Situação agora</TableHead>
            <TableHead>Banco de horas</TableHead>
            {accountant ? null : <TableHead>Precisa bater ponto</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {employees.map((e) => (
            <TableRow key={e.id}>
              <TableCell>
                <span className="font-medium">{e.name}</span>
                {e.cpfMasked ? <div className="text-xs text-muted">{`CPF ${e.cpfMasked}`}</div> : null}
              </TableCell>
              <TableCell>{e.jobTitle}</TableCell>
              <TableCell className="tabular-nums">{e.shift}</TableCell>
              <TableCell>
                <Badge variant={NOW_VARIANT[e.status]}>{e.status === "demitido" && e.dismissalDate ? `Demitido em ${formatDateKey(e.dismissalDate)}` : PONTO_NOW_LABELS[e.status]}</Badge>
              </TableCell>
              <TableCell className="tabular-nums">{formatMinutes(e.bankMinutes, true)}</TableCell>
              {accountant ? null : <TableCell>{e.needPoint ? "Sim" : "Não"}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="mt-2 text-xs text-muted">Também chegam: admissão, matrícula, PIS, equipe, escala e regra de jornada de cada colaborador.</p>
    </>
  );
}

const ORIGIN_LABEL: Record<PontoPunchDay["origin"], string> = { app: "App no celular", navegador: "Navegador", relogio: "Relógio de ponto" };

export function PunchesTable({ punches, accountant }: { punches: (Omit<PontoPunchDay, "area"> & { area?: PontoPunchDay["area"] })[]; accountant: boolean }) {
  if (punches.length === 0) return <EmptyState size="sm" title="Nenhuma marcação no período" />;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Colaborador</TableHead>
            <TableHead>Dia</TableHead>
            <TableHead>Marcações</TableHead>
            <TableHead>Total</TableHead>
            <TableHead>Origem</TableHead>
            {accountant ? null : <TableHead>Área</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {punches.map((p) => (
            <TableRow key={`${p.employeeId}-${p.day}`}>
              <TableCell>{p.employeeName}</TableCell>
              <TableCell className="tabular-nums">{formatDateKey(p.day)}</TableCell>
              <TableCell className="tabular-nums">{p.times.join(" · ")}</TableCell>
              <TableCell className="tabular-nums">{`${formatMinutes(p.workedMinutes)}${p.open ? " (em andamento)" : ""}`}</TableCell>
              <TableCell>{ORIGIN_LABEL[p.origin]}</TableCell>
              {accountant ? null : (
                <TableCell>{p.area === "fora" ? <Badge variant="warning">Fora da área</Badge> : p.area === "dentro" ? "Dentro da área" : "Sem área definida"}</TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="mt-2 text-xs text-muted">A localização exata e a foto da marcação ficam no sistema de ponto e nunca são copiadas para o INTEROS.</p>
    </>
  );
}

const REQ_VARIANT: Record<PontoRequest["status"], Variant> = { pendente: "warning", aprovado: "success", recusado: "danger" };

export function RequestsTable({ requests }: { requests: PontoRequest[] }) {
  if (requests.length === 0) return <EmptyState size="sm" title="Nenhuma solicitação" description="Ajustes de marcação e abonos aparecem aqui." />;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Tipo</TableHead>
            <TableHead>Colaborador</TableHead>
            <TableHead>Dia</TableHead>
            <TableHead>Motivo</TableHead>
            <TableHead>Situação</TableHead>
            <TableHead>Anexo</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {requests.map((r) => (
            <TableRow key={r.id}>
              <TableCell>
                <Badge variant={r.kind === "ajuste" ? "info" : "purple"}>{r.kind === "ajuste" ? "Ajuste" : "Abono"}</Badge>
              </TableCell>
              <TableCell>{r.employeeName}</TableCell>
              <TableCell className="tabular-nums">{r.period}</TableCell>
              <TableCell>{r.reason}</TableCell>
              <TableCell>
                <Badge variant={REQ_VARIANT[r.status]}>{PONTO_REQUEST_STATUS_LABELS[r.status]}</Badge>
              </TableCell>
              <TableCell>{r.attachmentName ?? "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="mt-2 text-xs text-muted">Quem aprova é a empresa, dentro do sistema de ponto. Aqui é só leitura.</p>
    </>
  );
}

export function OccurrencesTable({ occurrences }: { occurrences: PontoOccurrence[] }) {
  if (occurrences.length === 0) return <EmptyState size="sm" title="Nenhuma ocorrência" />;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Ocorrência</TableHead>
          <TableHead>Colaborador</TableHead>
          <TableHead>Quando</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {occurrences.map((o, i) => (
          <TableRow key={`${o.kind}-${i}`}>
            <TableCell>
              <Badge variant={PONTO_SEVERE_OCCURRENCES.includes(o.kind) ? "danger" : "warning"}>{PONTO_OCCURRENCE_LABELS[o.kind]}</Badge>
            </TableCell>
            <TableCell>{o.employeeName}</TableCell>
            <TableCell className="tabular-nums">{o.when}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const SIGN_VARIANT: Record<PontoClosure["signature"], Variant> = { assinou: "success", recusou: "danger", aguardando: "warning" };
const SIGN_LABEL: Record<PontoClosure["signature"], string> = { assinou: "Assinou", recusou: "Recusou", aguardando: "Aguardando" };

export function ClosuresTable({ closures }: { closures: PontoClosure[] }) {
  if (closures.length === 0) return <EmptyState size="sm" title="Nenhum fechamento" description="O espelho de ponto do mês aparece aqui depois que a empresa fecha o período." />;
  // Só o último mês fechado (a mesma referência do resumo e da lista).
  const month = closures.map((c) => c.month).sort().at(-1)!;
  closures = closures.filter((c) => c.month === month);
  const signed = closures.filter((c) => c.signature === "assinou").length;
  const refused = closures.filter((c) => c.signature === "recusou").length;
  return (
    <>
      <p className="mb-2 text-sm text-muted">{`${monthLabel(month)} · ${signed} assinaram · ${refused} recusaram · ${closures.length - signed - refused} aguardando`}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Colaborador</TableHead>
            <TableHead>Período</TableHead>
            <TableHead>Assinatura</TableHead>
            <TableHead>Quando</TableHead>
            <TableHead>Espelho</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {closures.map((c) => (
            <TableRow key={`${c.employeeName}-${c.month}`}>
              <TableCell>{c.employeeName}</TableCell>
              <TableCell>{monthLabel(c.month)}</TableCell>
              <TableCell>
                <Badge variant={SIGN_VARIANT[c.signature]}>{SIGN_LABEL[c.signature]}</Badge>
                {c.refusedReason ? <div className="mt-1 text-xs text-muted">{`“${c.refusedReason}”`}</div> : null}
              </TableCell>
              <TableCell className="tabular-nums">{c.signedAt ?? "—"}</TableCell>
              <TableCell>
                <Button size="sm" variant="outline" disabled title="Disponível quando o conector estiver ligado">
                  PDF
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

export function HoursTable({ rows }: { rows: PontoHoursRow[] }) {
  if (rows.length === 0) return <EmptyState size="sm" title="Sem horas apuradas" description="As horas do mês aparecem depois do primeiro fechamento." />;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Colaborador</TableHead>
            <TableHead>Horas normais</TableHead>
            <TableHead>Extras</TableHead>
            <TableHead>Abonadas</TableHead>
            <TableHead>Faltas</TableHead>
            <TableHead>Noturnas</TableHead>
            <TableHead>Banco de horas</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((h) => (
            <TableRow key={h.employeeName}>
              <TableCell>{h.employeeName}</TableCell>
              <TableCell className="tabular-nums">{formatMinutes(h.regular)}</TableCell>
              <TableCell className="tabular-nums">{formatMinutes(h.overtime)}</TableCell>
              <TableCell className="tabular-nums">{formatMinutes(h.allowance)}</TableCell>
              <TableCell className="tabular-nums">{formatMinutes(h.missing)}</TableCell>
              <TableCell className="tabular-nums">{formatMinutes(h.night)}</TableCell>
              <TableCell className={`tabular-nums font-medium ${h.bank < 0 ? "text-danger-fg" : "text-success-fg"}`}>{formatMinutes(h.bank, true)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="mt-2 text-xs text-muted">Também chegam: relatório de faltas seguidas (absenteísmo) e relatório de auditoria.</p>
    </>
  );
}

export function ExportsGrid() {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {PONTO_EXPORTS.map((f) => (
          <Card key={f.kind}>
            <CardHeader>
              <CardTitle className="text-base">{f.label}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="mb-3 text-sm text-muted">{f.description}</p>
              <Button size="sm" variant="outline" disabled title="Disponível quando o conector estiver ligado">
                Gerar
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">Os arquivos são gerados na hora pelo sistema de ponto e não ficam guardados no INTEROS. Cada download fica registrado.</p>
    </>
  );
}

/** Bloqueio da visão do contador quando o cliente não autorizou "Folha". */
export function FolhaLocked({ office }: { office?: string }) {
  return (
    <EmptyState
      icon={<Lock />}
      title="O cliente não autorizou “Folha”"
      description={`${office ?? "O escritório"} só vê que a empresa usa o ponto. Para ver colaboradores, horas, fechamentos e arquivos, o próprio cliente precisa autorizar a categoria “Folha” no Portal do Cliente.`}
    />
  );
}

export function AlertLine({ tone, children }: { tone: "danger" | "warning" | "purple" | "info"; children: React.ReactNode }) {
  const label = { danger: "Risco", warning: "Atenção", purple: "Venda", info: "Ocorrências" }[tone];
  return (
    <li className="flex items-start gap-2 text-sm">
      <Badge variant={tone}>{label}</Badge>
      <span>{children}</span>
    </li>
  );
}

export function NoAlerts() {
  return (
    <p className="flex items-center gap-2 text-sm text-muted">
      <AlertTriangle className="size-4" aria-hidden /> Nenhum alerta para esta empresa.
    </p>
  );
}
