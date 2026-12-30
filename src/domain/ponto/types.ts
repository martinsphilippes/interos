/**
 * Ponto eletrônico (integração com o sistema de ponto PontoGO, que roda o Intercert Ponto): o que a integração traz e
 * as regras puras sobre esses dados. Desenho em docs/integracao-ponto.md.
 *
 * Nada aqui guarda foto, biometria nem localização exata: a integração lê só se a marcação foi dentro da área.
 */

/** Situação de um colaborador agora (status da equipe do sistema de ponto). */
export type PontoNowStatus = "trabalhando" | "intervalo" | "saiu" | "fora_do_horario" | "demitido";

export const PONTO_NOW_LABELS: Record<PontoNowStatus, string> = {
  trabalhando: "Trabalhando",
  intervalo: "Intervalo",
  saiu: "Saiu",
  fora_do_horario: "Fora do horário",
  demitido: "Demitido",
};

export interface PontoEmployee {
  id: string;
  name: string;
  /** CPF só com dígitos (11). Mostrado mascarado fora da equipe interna autorizada. */
  cpf: string;
  jobTitle: string;
  /** Jornada da escala, ex.: "08:00–17:00". */
  shift: string;
  needPoint: boolean;
  status: PontoNowStatus;
  /** Desde quando está na situação atual (HH:MM). */
  since?: string;
  /** Saldo do banco de horas em minutos (negativo: deve horas). */
  bankMinutes: number;
  admissionDate: string;
  dismissalDate?: string;
}

/** Onde a marcação foi feita, sem coordenadas. */
export type PontoArea = "dentro" | "fora" | "sem_cerca";

export interface PontoPunchDay {
  employeeId: string;
  employeeName: string;
  /** Dia (AAAA-MM-DD). */
  day: string;
  /** Horários do dia (HH:MM), em ordem. */
  times: string[];
  /** Minutos trabalhados no dia. */
  workedMinutes: number;
  /** O dia ainda está aberto (sem a última saída). */
  open: boolean;
  origin: "app" | "navegador" | "relogio";
  area: PontoArea;
}

export type PontoRequestKind = "ajuste" | "abono";
export type PontoRequestStatus = "pendente" | "aprovado" | "recusado";

export const PONTO_REQUEST_STATUS_LABELS: Record<PontoRequestStatus, string> = { pendente: "Pendente", aprovado: "Aprovado", recusado: "Recusado" };

export interface PontoRequest {
  id: string;
  kind: PontoRequestKind;
  employeeName: string;
  /** Período pedido, como o sistema de ponto mostra (ex.: "10/12 a 11/12"). */
  period: string;
  reason: string;
  status: PontoRequestStatus;
  attachmentName?: string;
}

/** Códigos de ocorrência do sistema de ponto (21 a 27). */
export type PontoOccurrenceKind = "atraso" | "falta_dia" | "fora_da_area" | "fora_da_tolerancia" | "marcacoes_fora_da_escala" | "falta_marcacao" | "localizacao_falsa";

export const PONTO_OCCURRENCE_LABELS: Record<PontoOccurrenceKind, string> = {
  atraso: "Atraso acima da tolerância",
  falta_dia: "Falta no dia todo",
  fora_da_area: "Marcação fora da área",
  fora_da_tolerancia: "Marcação fora da tolerância",
  marcacoes_fora_da_escala: "Marcações a mais ou a menos que a escala",
  falta_marcacao: "Marcação faltando",
  localizacao_falsa: "Localização falsa detectada",
};

/** Ocorrências graves (vermelho); as demais são atenção. */
export const PONTO_SEVERE_OCCURRENCES: readonly PontoOccurrenceKind[] = ["falta_dia", "localizacao_falsa"];

export interface PontoOccurrence {
  kind: PontoOccurrenceKind;
  employeeName: string;
  when: string;
}

export type PontoClosureSignature = "assinou" | "recusou" | "aguardando";

export interface PontoClosure {
  employeeName: string;
  /** Mês do fechamento (AAAA-MM). */
  month: string;
  signature: PontoClosureSignature;
  refusedReason?: string;
  signedAt?: string;
}

/** Horas do mês de um colaborador, em minutos. */
export interface PontoHoursRow {
  employeeName: string;
  regular: number;
  overtime: number;
  allowance: number;
  missing: number;
  night: number;
  bank: number;
}

export type PontoExportKind = "espelho" | "afd" | "aej" | "afdt_acjef" | "eventos_folha";

export const PONTO_EXPORTS: readonly { kind: PontoExportKind; label: string; description: string }[] = [
  { kind: "espelho", label: "Espelho de ponto (PDF)", description: "Por colaborador, do fechamento do mês." },
  { kind: "afd", label: "AFD", description: "Arquivo legal com todas as marcações (Portaria 671)." },
  { kind: "aej", label: "AEJ", description: "Arquivo eletrônico de jornada, exigido na fiscalização." },
  { kind: "afdt_acjef", label: "AFDT e ACJEF", description: "Arquivos legais do modelo antigo, se o contador pedir." },
  { kind: "eventos_folha", label: "Eventos para a folha", description: "Extras, faltas, noturno e banco de horas com os códigos do sistema de folha." },
];

export type PontoSubscription = "em_dia" | "pendente" | "suspensa";

export const PONTO_SUBSCRIPTION_LABELS: Record<PontoSubscription, string> = { em_dia: "Em dia", pendente: "Pagamento pendente", suspensa: "Suspensa" };

export interface PontoHistoryEntry {
  at: string;
  text: string;
}

/** Empresa no sistema de ponto, com tudo que a integração traz. */
export interface PontoCompany {
  /** Id da empresa no sistema de ponto. */
  id: string;
  name: string;
  /** CNPJ só com dígitos. */
  cnpj: string;
  units: string[];
  /** Cliente do INTEROS ligado pelo CNPJ (ausente: empresa sem cliente). */
  clientId?: string;
  planName?: string;
  /** Limite de colaboradores do plano (0 ou ausente: sem plano definido). */
  maxEmployees?: number;
  planValidUntil?: string;
  subscription: PontoSubscription;
  /** Escritório contábil da carteira do cliente, quando houver. */
  accountantOffice?: string;
  /** O cliente autorizou a categoria "Folha" ao escritório (aceite do próprio cliente, decisão D3). */
  folhaAuthorized: boolean;
  employees: PontoEmployee[];
  punches: PontoPunchDay[];
  requests: PontoRequest[];
  occurrences: PontoOccurrence[];
  closures: PontoClosure[];
  hours: PontoHoursRow[];
  history: PontoHistoryEntry[];
  /** Fração (0–1) dos colaboradores que precisam bater ponto e bateram nos últimos 7 dias. */
  usage7d: number;
}

export type PontoClosureState = "sem_marcacoes" | "nao_fechado" | "assinaturas_pendentes" | "assinado";

export interface PontoCompanySummary {
  id: string;
  name: string;
  cnpj: string;
  clientId?: string;
  planName?: string;
  maxEmployees?: number;
  activeEmployees: number;
  usage7d: number;
  pendingRequests: number;
  /** Fechamento do último mês fechado (`month`, AAAA-MM; ausente quando nenhum mês foi fechado ainda). */
  closure: { state: PontoClosureState; signed: number; total: number; month?: string };
  subscription: PontoSubscription;
  /** No limite do plano: ao menos 90% do limite em uso. */
  nearLimit: boolean;
  /** Pouco uso: menos da metade bateu ponto em 7 dias. */
  lowUsage: boolean;
}

export const LOW_USAGE_THRESHOLD = 0.5;
export const NEAR_LIMIT_THRESHOLD = 0.9;

export function activeEmployees(c: Pick<PontoCompany, "employees">): number {
  return c.employees.filter((e) => e.status !== "demitido").length;
}

export function isNearLimit(active: number, max: number | undefined): boolean {
  return Boolean(max && max > 0 && active >= max * NEAR_LIMIT_THRESHOLD);
}

/** Situação do fechamento do último mês fechado. */
export function closureState(c: Pick<PontoCompany, "closures" | "punches">): PontoCompanySummary["closure"] {
  const months = [...new Set(c.closures.map((x) => x.month))].sort();
  const month = months[months.length - 1];
  if (!month) return { state: c.punches.length ? "nao_fechado" : "sem_marcacoes", signed: 0, total: 0 };
  const rows = c.closures.filter((x) => x.month === month);
  const signed = rows.filter((x) => x.signature === "assinou").length;
  return { state: signed === rows.length ? "assinado" : "assinaturas_pendentes", signed, total: rows.length, month };
}

export function summarizeCompany(c: PontoCompany): PontoCompanySummary {
  const active = activeEmployees(c);
  return {
    id: c.id,
    name: c.name,
    cnpj: c.cnpj,
    clientId: c.clientId,
    planName: c.planName,
    maxEmployees: c.maxEmployees,
    activeEmployees: active,
    usage7d: c.usage7d,
    pendingRequests: c.requests.filter((r) => r.status === "pendente").length,
    closure: closureState(c),
    subscription: c.subscription,
    nearLimit: isNearLimit(active, c.maxEmployees),
    lowUsage: c.usage7d < LOW_USAGE_THRESHOLD,
  };
}

export interface PontoOverview {
  companies: number;
  withoutClient: number;
  activeEmployees: number;
  nearLimit: number;
  lowUsage: number;
  pendingRequests: number;
}

export function overviewOf(rows: readonly PontoCompanySummary[]): PontoOverview {
  return {
    companies: rows.length,
    withoutClient: rows.filter((r) => !r.clientId).length,
    activeEmployees: rows.reduce((a, r) => a + r.activeEmployees, 0),
    nearLimit: rows.filter((r) => r.nearLimit).length,
    lowUsage: rows.filter((r) => r.lowUsage).length,
    pendingRequests: rows.reduce((a, r) => a + r.pendingRequests, 0),
  };
}

/** Saldo do banco de horas da equipe (só ativos), em minutos. */
export function teamBankMinutes(c: Pick<PontoCompany, "employees">): number {
  return c.employees.filter((e) => e.status !== "demitido").reduce((a, e) => a + e.bankMinutes, 0);
}

/** Minutos em HH:MM com sinal ("+06:52", "-01:35"); `signed=false` omite o "+". */
export function formatMinutes(minutes: number, signed = false): string {
  const sign = minutes < 0 ? "-" : signed && minutes > 0 ? "+" : "";
  const abs = Math.abs(Math.round(minutes));
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** CPF mascarado como no Portal do Contador: ***.456.789-** . */
export function maskCpf(cpf: string): string {
  const d = cpf.replace(/\D/g, "");
  if (d.length !== 11) return "***";
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

export function formatCnpj(cnpj: string): string {
  const d = cnpj.replace(/\D/g, "");
  if (d.length !== 14) return cnpj;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** "2025-11" → "Novembro 2025". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return MONTHS[(m ?? 1) - 1] ? `${MONTHS[(m ?? 1) - 1]} ${y}` : month;
}

/**
 * Visão do contador (Portal do Contador): o mesmo dado, sem o que não é dele.
 * - sem "Folha" autorizada pelo cliente: só a identificação da empresa, nenhum colaborador, marcação ou arquivo;
 * - com "Folha": CPF mascarado; sem área da marcação, plano, assinatura, histórico interno e quem precisa bater ponto.
 */
export interface PontoAccountantView {
  id: string;
  name: string;
  cnpj: string;
  units: string[];
  folhaAuthorized: boolean;
  employees: (Omit<PontoEmployee, "cpf" | "needPoint"> & { cpfMasked: string })[];
  punches: Omit<PontoPunchDay, "area">[];
  requests: PontoRequest[];
  occurrences: PontoOccurrence[];
  closures: PontoClosure[];
  hours: PontoHoursRow[];
}

export function toAccountantView(c: PontoCompany): PontoAccountantView {
  const base = { id: c.id, name: c.name, cnpj: c.cnpj, units: c.units, folhaAuthorized: c.folhaAuthorized };
  if (!c.folhaAuthorized) return { ...base, employees: [], punches: [], requests: [], occurrences: [], closures: [], hours: [] };
  return {
    ...base,
    employees: c.employees.map(({ cpf, needPoint, ...e }) => {
      void needPoint;
      return { ...e, cpfMasked: maskCpf(cpf) };
    }),
    punches: c.punches.map(({ area, ...p }) => {
      void area;
      return p;
    }),
    requests: c.requests,
    occurrences: c.occurrences.filter((o) => o.kind !== "fora_da_area" && o.kind !== "localizacao_falsa"),
    closures: c.closures,
    hours: c.hours,
  };
}
