/**
 * Dados simulados da integração de ponto, usados enquanto a Intercert não tem a chave de parceiro do PontoGO.
 * Empresas, pessoas e CNPJs são fictícios; a tela mostra o aviso "dados simulados" sempre que vierem daqui.
 */
import type { PontoCompany, PontoEmployee } from "./types";

const team = (prefix: string, people: [string, string, string, PontoEmployee["status"], string | undefined, number][]): PontoEmployee[] =>
  people.map(([name, jobTitle, shift, status, since, bankMinutes], i) => ({
    id: `${prefix}-e${i + 1}`,
    name,
    cpf: String(12345678900 + i * 101010),
    jobTitle,
    shift,
    needPoint: status !== "demitido",
    status,
    since,
    bankMinutes,
    admissionDate: `2024-0${(i % 9) + 1}-10`,
    dismissalDate: status === "demitido" ? "2025-12-02" : undefined,
  }));

const mercadoTeam = team("c1", [
  ["Ana Souza", "Caixa", "08:00–17:00", "trabalhando", "07:58", 412],
  ["Bruno Lima", "Repositor", "07:00–16:00", "intervalo", "11:30", -95],
  ["Carla Dias", "Gerente", "09:00–18:00", "trabalhando", "08:51", 1310],
  ["Diego Alves", "Açougueiro", "06:00–15:00", "saiu", "10:00", 35],
  ["Eva Rocha", "Caixa", "14:00–22:00", "fora_do_horario", undefined, -240],
  ["Fábio Nunes", "Estoquista", "08:00–17:00", "demitido", undefined, 0],
]);

const mercado: PontoCompany = {
  id: "sim-mercado",
  clientId: "simulado",
  name: "Mercado Bom Preço (exemplo)",
  cnpj: "12345678000190",
  units: ["Matriz", "Filial Centro"],
  planName: "Plano de 5 colaboradores",
  maxEmployees: 5,
  planValidUntil: "2026-12-31",
  subscription: "em_dia",
  accountantOffice: "Contabilidade Silva (exemplo)",
  folhaAuthorized: true,
  employees: mercadoTeam,
  usage7d: 0.8,
  punches: [
    { employeeId: "c1-e1", employeeName: "Ana Souza", day: "2025-12-16", times: ["07:58", "12:01", "13:00", "17:04"], workedMinutes: 487, open: false, origin: "app", area: "dentro" },
    { employeeId: "c1-e2", employeeName: "Bruno Lima", day: "2025-12-16", times: ["07:12", "11:30", "12:30"], workedMinutes: 258, open: true, origin: "app", area: "dentro" },
    { employeeId: "c1-e3", employeeName: "Carla Dias", day: "2025-12-16", times: ["08:51", "12:00", "13:02", "18:20"], workedMinutes: 507, open: false, origin: "navegador", area: "sem_cerca" },
    { employeeId: "c1-e4", employeeName: "Diego Alves", day: "2025-12-16", times: ["06:03", "10:00"], workedMinutes: 237, open: false, origin: "app", area: "fora" },
    { employeeId: "c1-e5", employeeName: "Eva Rocha", day: "2025-12-15", times: ["14:10", "18:00", "18:30", "22:05"], workedMinutes: 445, open: false, origin: "app", area: "dentro" },
  ],
  requests: [
    { id: "r1", kind: "ajuste", employeeName: "Bruno Lima", period: "12/12", reason: "Esqueci de bater a saída (17:00)", status: "pendente" },
    { id: "r2", kind: "abono", employeeName: "Eva Rocha", period: "10/12 a 11/12", reason: "Atestado médico (2 dias)", status: "pendente", attachmentName: "atestado.pdf" },
    { id: "r3", kind: "ajuste", employeeName: "Diego Alves", period: "09/12", reason: "Celular sem bateria na entrada", status: "pendente" },
    { id: "r4", kind: "abono", employeeName: "Ana Souza", period: "05/12", reason: "Folga do banco de horas", status: "aprovado" },
    { id: "r5", kind: "ajuste", employeeName: "Diego Alves", period: "03/12", reason: "Marcação duplicada", status: "recusado" },
  ],
  occurrences: [
    { kind: "falta_dia", employeeName: "Eva Rocha", when: "08/12" },
    { kind: "atraso", employeeName: "Diego Alves", when: "11/12 · 22 min" },
    { kind: "fora_da_area", employeeName: "Diego Alves", when: "16/12 · 06:03" },
    { kind: "localizacao_falsa", employeeName: "Bruno Lima", when: "14/12 · 07:10" },
    { kind: "marcacoes_fora_da_escala", employeeName: "Carla Dias", when: "13/12" },
  ],
  closures: [
    { employeeName: "Ana Souza", month: "2025-11", signature: "assinou", signedAt: "03/12 09:12" },
    { employeeName: "Bruno Lima", month: "2025-11", signature: "assinou", signedAt: "03/12 10:40" },
    { employeeName: "Carla Dias", month: "2025-11", signature: "recusou", refusedReason: "Faltam 2h extras do dia 18", signedAt: "04/12 16:02" },
    { employeeName: "Diego Alves", month: "2025-11", signature: "aguardando" },
    { employeeName: "Eva Rocha", month: "2025-11", signature: "assinou", signedAt: "05/12 08:30" },
  ],
  hours: [
    { employeeName: "Ana Souza", regular: 10560, overtime: 490, allowance: 0, missing: 0, night: 0, bank: 412 },
    { employeeName: "Bruno Lima", regular: 10080, overtime: 120, allowance: 0, missing: 95, night: 0, bank: -95 },
    { employeeName: "Carla Dias", regular: 10560, overtime: 860, allowance: 180, missing: 0, night: 0, bank: 1310 },
    { employeeName: "Diego Alves", regular: 10230, overtime: 40, allowance: 0, missing: 260, night: 22, bank: 35 },
    { employeeName: "Eva Rocha", regular: 9120, overtime: 0, allowance: 1440, missing: 480, night: 0, bank: -240 },
  ],
  history: [
    { at: "hoje 06:12", text: "Atualização automática: 5 colaboradores ativos, 3 solicitações pendentes" },
    { at: "10/12 06:10", text: "Atualização automática: fechamento de novembro criado" },
    { at: "02/12 09:00", text: "Fábio Nunes demitido no sistema de ponto" },
    { at: "01/11 10:00", text: "Empresa ligada ao cliente pelo CNPJ" },
  ],
};

const padaria: PontoCompany = {
  id: "sim-padaria",
  clientId: "simulado",
  name: "Padaria Trigo Fino (exemplo)",
  cnpj: "23456789000101",
  units: ["Matriz"],
  planName: "Essencial 10 colaboradores",
  maxEmployees: 10,
  planValidUntil: "2026-12-31",
  subscription: "em_dia",
  accountantOffice: "Contabilidade Silva (exemplo)",
  folhaAuthorized: true,
  employees: team("c2", [
    ["Gabriel Melo", "Padeiro", "04:00–13:00", "saiu", "13:02", 60],
    ["Helena Costa", "Atendente", "06:00–15:00", "trabalhando", "05:57", 0],
    ["Igor Ramos", "Confeiteiro", "07:00–16:00", "trabalhando", "06:55", 125],
  ]),
  usage7d: 1,
  punches: [
    { employeeId: "c2-e1", employeeName: "Gabriel Melo", day: "2025-12-16", times: ["03:58", "08:00", "09:00", "13:02"], workedMinutes: 484, open: false, origin: "relogio", area: "dentro" },
  ],
  requests: [],
  occurrences: [],
  closures: [
    { employeeName: "Gabriel Melo", month: "2025-11", signature: "assinou", signedAt: "02/12 07:00" },
    { employeeName: "Helena Costa", month: "2025-11", signature: "assinou", signedAt: "02/12 07:10" },
    { employeeName: "Igor Ramos", month: "2025-11", signature: "assinou", signedAt: "02/12 07:20" },
  ],
  hours: [
    { employeeName: "Gabriel Melo", regular: 10560, overtime: 60, allowance: 0, missing: 0, night: 120, bank: 60 },
    { employeeName: "Helena Costa", regular: 10560, overtime: 0, allowance: 0, missing: 0, night: 0, bank: 0 },
    { employeeName: "Igor Ramos", regular: 10560, overtime: 125, allowance: 0, missing: 0, night: 0, bank: 125 },
  ],
  history: [{ at: "hoje 06:10", text: "Atualização automática sem novidades" }],
};

const autopecas: PontoCompany = {
  id: "sim-autopecas",
  clientId: "simulado",
  name: "Auto Peças Rota (exemplo)",
  cnpj: "34567890000112",
  units: ["Matriz"],
  planName: "Profissional 20 colaboradores",
  maxEmployees: 20,
  planValidUntil: "2026-06-30",
  subscription: "pendente",
  folhaAuthorized: false,
  employees: team("c3", [
    ["João Pires", "Vendedor", "08:00–18:00", "fora_do_horario", undefined, -600],
    ["Karina Lopes", "Caixa", "08:00–17:00", "fora_do_horario", undefined, -120],
  ]),
  usage7d: 0,
  punches: [],
  requests: [
    { id: "r6", kind: "ajuste", employeeName: "João Pires", period: "15/12", reason: "Não consegui bater pelo app", status: "pendente" },
  ],
  occurrences: [{ kind: "falta_marcacao", employeeName: "João Pires", when: "15/12" }],
  closures: [],
  hours: [],
  history: [{ at: "hoje 06:11", text: "Atualização automática: assinatura do ponto com pagamento pendente" }],
};

const distribuidora: PontoCompany = {
  id: "sim-distribuidora",
  name: "Distribuidora Leste (exemplo)",
  cnpj: "56789012000134",
  units: ["Matriz", "Filial 2"],
  subscription: "em_dia",
  folhaAuthorized: false,
  employees: team("c5", [["Lucas Prado", "Motorista", "07:00–16:00", "trabalhando", "07:03", 30]]),
  usage7d: 1,
  punches: [],
  requests: [],
  occurrences: [],
  closures: [{ employeeName: "Lucas Prado", month: "2025-11", signature: "aguardando" }],
  hours: [{ employeeName: "Lucas Prado", regular: 10560, overtime: 30, allowance: 0, missing: 0, night: 0, bank: 30 }],
  history: [{ at: "hoje 06:12", text: "Empresa encontrada no sistema de ponto sem cliente com o mesmo CNPJ no INTEROS" }],
};

export const SAMPLE_PONTO_COMPANIES: readonly PontoCompany[] = [mercado, padaria, autopecas, distribuidora];
