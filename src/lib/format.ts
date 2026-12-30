import { format, formatDistanceToNowStrict, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compactCurrency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 });
const number = new Intl.NumberFormat("pt-BR");
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

export function formatCurrency(value: number | undefined | null, compact = false): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "—";
  return compact ? compactCurrency.format(value) : currency.format(value);
}

export function formatNumber(value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "—";
  return number.format(value);
}

/** Número com até `digits` casas decimais e vírgula: 3.14 → "3,1"; 3 → "3" (notas, médias, pesos em textos). */
export function formatDecimal(value: number | undefined | null, digits = 1): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "—";
  const factor = 10 ** digits;
  return number.format(Math.round(value * factor) / factor);
}

/**
 * Quantidade com a palavra no singular ou no plural, sem o "(s)": plural(1, "cobrança") → "1 cobrança";
 * plural(1068, "cobrança") → "1.068 cobranças"; plural(2, "mês", "meses") → "2 meses". Zero vai no plural
 * ("0 cobranças"), como se fala.
 */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${number.format(count)} ${Math.abs(count) === 1 ? singular : pluralForm}`;
}

/**
 * Nome do cliente para exibir em listas: sem o CNPJ que a Receita põe na frente da razão social do MEI
 * ("14.744.075 ALANA CRISTINA" → "ALANA CRISTINA"). Nomes que só começam com número ("10/10/10 CONVENIÊNCIA") ficam.
 */
export function displayClientName(name: string): string {
  const stripped = name.replace(/^\s*\d{2}\.?\d{3}\.?\d{3}(?:\/?\d{4}-?\d{2})?\s+(?=\S)/, "");
  return stripped || name;
}

/** Recebe fração (0.85) e devolve "85%". */
export function formatPercent(value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return "—";
  return percent.format(value);
}

function toDate(value: string | Date | undefined | null): Date | null {
  if (!value) return null;
  const d = typeof value === "string" ? parseISO(value) : value;
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Fuso da operação. Datas são sempre exibidas neste fuso, no servidor (UTC) e no navegador, evitando divergência de hidratação. */
export const APP_TIME_ZONE = "America/Sao_Paulo";

const zonedParts = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** Date cujos campos locais (getHours, getDate…) correspondem ao horário de São Paulo, para uso com `format` do date-fns. */
export function toZonedDate(value: Date): Date {
  const p: Record<string, number> = {};
  for (const part of zonedParts.formatToParts(value)) if (part.type !== "literal") p[part.type] = Number(part.value);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, value.getMilliseconds());
}

/** Saudação pela hora no fuso da operação. */
export function dayGreeting(now: Date): "Bom dia" | "Boa tarde" | "Boa noite" {
  const hour = toZonedDate(now).getHours();
  return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
}

/** Chave AAAA-MM-DD do instante no fuso da operação. */
export function dateKey(value: string | Date | undefined | null): string {
  const d = toDate(value);
  if (!d) return "";
  const z = toZonedDate(d);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${z.getFullYear()}-${pad(z.getMonth() + 1)}-${pad(z.getDate())}`;
}

/**
 * O instante mais recente, comparado pelo tempo e não pelo texto: datas de outro sistema misturam formatos (UTC com
 * "Z", com ou sem milissegundos, ou com o fuso, "…-03:00"), e a ordem do texto erra entre eles. Ignora vazias e
 * inválidas; devolve o texto original.
 */
export function latestInstant(values: readonly (string | null | undefined)[]): string | null {
  let latest: string | null = null;
  for (const value of values) {
    if (!value || Number.isNaN(Date.parse(value))) continue;
    if (latest === null || Date.parse(value) > Date.parse(latest)) latest = value;
  }
  return latest;
}

/** Formata uma chave AAAA-MM-DD (sem hora) sem conversão de fuso. */
export function formatDateKey(key: string, pattern = "dd/MM/yyyy"): string {
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m || !d) return "—";
  return format(new Date(y, m - 1, d), pattern, { locale: ptBR });
}

export function formatDate(value: string | Date | undefined | null, pattern = "dd/MM/yyyy"): string {
  const d = toDate(value);
  return d ? format(toZonedDate(d), pattern, { locale: ptBR }) : "—";
}

export function formatDateTime(value: string | Date | undefined | null): string {
  return formatDate(value, "dd/MM/yyyy HH:mm");
}

export function formatTime(value: string | Date | undefined | null): string {
  return formatDate(value, "HH:mm");
}

/** "hoje", "amanhã", "ontem" ou data curta. */
export function formatDay(value: string | Date | undefined | null): string {
  const d = toDate(value);
  if (!d) return "—";
  const z = toZonedDate(d);
  const now = toZonedDate(new Date());
  const diff = Math.round((Date.UTC(z.getFullYear(), z.getMonth(), z.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Amanhã";
  if (diff === -1) return "Ontem";
  return format(z, "dd MMM", { locale: ptBR });
}

/** Dia e hora como se fala: "hoje às 19:54", "amanhã às 8h", "segunda-feira, 4/1, às 8h". */
export function formatWhen(value: string | Date | undefined | null): string {
  const day = formatDay(value);
  const time = formatDate(value, "H:mm").replace(":00", "h");
  return /^(Hoje|Amanhã|Ontem)$/.test(day) ? `${day.toLowerCase()} às ${time}` : `${formatDate(value, "EEEE, d/M")}, às ${time}`;
}

/** "há 3 horas", "em 2 dias". */
export function formatRelative(value: string | Date | undefined | null): string {
  const d = toDate(value);
  if (!d) return "—";
  // Abaixo de 1 minuto não mostra segundos: o texto mudaria entre o SSR e a hidratação no navegador.
  if (Math.abs(Date.now() - d.getTime()) < 60_000) return "agora mesmo";
  return formatDistanceToNowStrict(d, { addSuffix: true, locale: ptBR, roundingMethod: "floor" });
}

export function initials(name: string | undefined | null): string {
  // Parênteses e emoji não são inicial de ninguém: "Roberto (sócio)" é RS, "Joana 🌻" é J.
  const letters = (name ?? "").split(/\s+/).flatMap((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? []);
  return ((letters[0] ?? "?") + (letters.length > 1 ? letters[letters.length - 1] : "")).toUpperCase();
}

export function formatDocument(value: string | undefined | null): string {
  if (!value) return "—";
  const digits = value.replace(/\D/g, "");
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  return value;
}

export function formatPhone(value: string | undefined | null): string {
  if (!value) return "—";
  const digits = value.replace(/\D/g, "");
  if (digits.length === 11) return digits.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
  if (digits.length === 10) return digits.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3");
  return value;
}

/** Competência AAAA-MM da data (padrão: hoje). */
export function competence(value?: string | Date): string {
  const d = toDate(value ?? new Date()) ?? new Date();
  return format(d, "yyyy-MM");
}

export function formatCompetence(value: string): string {
  const [y, m] = value.split("-");
  const d = new Date(Number(y), Number(m) - 1, 1);
  return format(d, "MMM/yyyy", { locale: ptBR });
}

/** Formata tempo restante em ms como "2h 15m", "3d 4h" ou "-1h 20m" (negativo = vencido). Seguro para o cliente. */
export function formatRemaining(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const abs = Math.abs(ms);
  const days = Math.floor(abs / 86_400_000);
  const hours = Math.floor((abs % 86_400_000) / 3_600_000);
  const minutes = Math.floor((abs % 3_600_000) / 60_000);
  if (days > 0) return `${sign}${days}d ${hours}h`;
  if (hours > 0) return `${sign}${hours}h ${minutes}m`;
  return `${sign}${minutes}m`;
}

/** Duração de ligação: "6min 18s" ou "45s"; vazio quando não há duração. */
export function formatCallDuration(seconds: number | undefined | null): string {
  if (!seconds || seconds <= 0) return "";
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m > 0 ? `${m}min ${String(s).padStart(2, "0")}s` : `${s}s`;
}
