/**
 * Portal do Contador — TaskInter: rotinas prontas para o escritório começar em um clique (seção 8.2). Puro.
 *
 * Os prazos são os federais em vigor, conferidos nas fontes oficiais em dezembro de 2026 (`STARTERS_CHECKED_AT`; as
 * fontes estão na especificação). Depois de adicionada, a rotina é do escritório: ele muda prazo, etapas e quem entra.
 * PIS/Cofins ficou de fora de propósito (última competência: dezembro de 2026) e ISS e ICMS também (mudam por cidade e
 * estado).
 */
import type { OfficeDepartment, TaxRegime } from "./office-clients";
import type { RoutineAudience, RoutineDue, RoutineInput, RoutineRecurrence } from "./office-tasks";

export const STARTERS_CHECKED_AT = "dezembro de 2026";

export interface RoutineStarter {
  key: string;
  name: string;
  department: OfficeDepartment;
  recurrence: RoutineRecurrence;
  due: RoutineDue;
  goalDays: number;
  startCompetence?: string;
  audience: RoutineAudience;
  steps: readonly string[];
  reference: string;
}

const all: RoutineAudience = { mode: "filtro", regimes: [], tags: [], clientIds: [] };
const office: RoutineAudience = { ...all, mode: "escritorio" };
const only = (...regimes: TaxRegime[]): RoutineAudience => ({ ...all, regimes });
const tagged = (...tags: string[]): RoutineAudience => ({ ...all, tags });
const day = (n: number, adjust: RoutineDue["adjust"], monthsAfter = 1): RoutineDue => ({ kind: "dia", day: n, adjust, monthsAfter });
const lastBusinessDay = (monthsAfter = 1): RoutineDue => ({ kind: "ultimo_dia_util", monthsAfter });
const yearly = (month: number, yearsAfter: 0 | 1, due: Pick<RoutineDue, "kind" | "day" | "adjust">): RoutineDue => ({ ...due, month, yearsAfter });
const process = (days: number, adjust: RoutineDue["adjust"] = "manter"): RoutineDue => ({ kind: "dia", day: days, adjust });

const FOLHA = "Tem folha";
const RETENCOES = "Tem retenções";
const INTERNAL = "Prazo interno do escritório: ajuste como preferir.";

export const ROUTINE_STARTERS: readonly RoutineStarter[] = [
  // Fiscal
  {
    key: "pgdas-d",
    name: "Simples: PGDAS-D e DAS",
    department: "fiscal",
    recurrence: "mensal",
    due: day(20, "postergar"),
    goalDays: 3,
    audience: only("simples"),
    steps: ["Conferir as notas do mês", "Apurar e transmitir o PGDAS-D", "Enviar o DAS ao cliente"],
    reference: "Vence no dia 20 do mês seguinte; sem expediente bancário, o pagamento passa para o próximo dia útil. Transmita até o dia 20: a declaração em atraso tem multa desde janeiro de 2026 (Resoluções CGSN 140/2018 e 183/2025).",
  },
  {
    key: "das-mei",
    name: "MEI: DAS",
    department: "fiscal",
    recurrence: "mensal",
    due: day(20, "postergar"),
    goalDays: 3,
    audience: only("mei"),
    steps: ["Emitir a guia", "Enviar ao cliente"],
    reference: "Vence no dia 20 do mês seguinte; sem expediente bancário, passa para o próximo dia útil (Resolução CGSN 140/2018).",
  },
  {
    key: "efd-reinf",
    name: "EFD-Reinf",
    department: "fiscal",
    recurrence: "mensal",
    due: day(15, "postergar"),
    goalDays: 2,
    audience: tagged(RETENCOES),
    steps: ["Levantar as retenções do mês", "Transmitir e fechar o período"],
    reference: "Até o dia 15 do mês seguinte; se não for dia útil, passa para o próximo (IN RFB 2.043/2021).",
  },
  {
    key: "dctfweb",
    name: "DCTFWeb",
    department: "fiscal",
    recurrence: "mensal",
    due: lastBusinessDay(),
    goalDays: 3,
    audience: tagged(FOLHA, RETENCOES),
    steps: ["Conferir os débitos do eSocial e da Reinf", "Transmitir"],
    reference: "Até o último dia útil do mês seguinte (IN RFB 2.248/2025). O pagamento do INSS da folha é antes: dia 20.",
  },
  {
    key: "cbs",
    name: "CBS: apuração e pagamento",
    department: "fiscal",
    recurrence: "mensal",
    due: lastBusinessDay(),
    goalDays: 3,
    startCompetence: "2027-01",
    audience: only("presumido", "real"),
    steps: ["Conferir a apuração do mês", "Emitir a guia", "Enviar ao cliente"],
    reference:
      "De janeiro a outubro de 2027 vale a transição: valor estimado até o último dia útil do mês seguinte e o saldo depois; quem paga tudo no primeiro prazo não precisa da estimativa (Ato Conjunto RFB/CGIBS 15/2026). Reveja esta rotina em novembro de 2027.",
  },
  {
    key: "irpj-csll",
    name: "IRPJ e CSLL do trimestre",
    department: "fiscal",
    recurrence: "trimestral",
    due: lastBusinessDay(),
    goalDays: 5,
    audience: only("presumido", "real"),
    steps: ["Fechar o trimestre", "Apurar e emitir as guias", "Enviar ao cliente"],
    reference: "Até o último dia útil do mês seguinte ao fim do trimestre (Lei 9.430/1996, art. 5º). Lucro Real anual com estimativa mensal: crie uma rotina mensal.",
  },
  {
    key: "informacoes-anuais-simples",
    name: "Simples: informações anuais (antiga Defis)",
    department: "fiscal",
    recurrence: "anual",
    due: yearly(3, 1, { kind: "dia", day: 31, adjust: "manter" }),
    goalDays: 10,
    audience: only("simples"),
    steps: ["Pedir as informações ao cliente", "Preencher e transmitir"],
    reference: "Até 31 de março. O ano de 2026 ainda vai pela Defis; a partir do ano de 2027, as informações vão no próprio PGDAS-D, entre janeiro e março (Resolução CGSN 190/2026).",
  },
  {
    key: "dasn-simei",
    name: "MEI: declaração anual (DASN-SIMEI)",
    department: "fiscal",
    recurrence: "anual",
    due: yearly(5, 1, { kind: "dia", day: 31, adjust: "manter" }),
    goalDays: 10,
    audience: only("mei"),
    steps: ["Pedir o faturamento do ano", "Transmitir", "Enviar o recibo"],
    reference: "Até 31 de maio, com o faturamento do ano anterior (Resolução CGSN 140/2018).",
  },
  {
    key: "irpf",
    name: "Imposto de Renda da pessoa física",
    department: "fiscal",
    recurrence: "anual",
    due: yearly(5, 1, { kind: "ultimo_dia_util" }),
    goalDays: 10,
    audience: only("pessoa_fisica"),
    steps: ["Pedir os documentos", "Preencher a declaração", "Conferir com o cliente", "Transmitir e enviar o recibo"],
    reference: "A Receita publica o prazo todo ano, em geral até o fim de maio: confira em março.",
  },
  // Departamento pessoal
  {
    key: "folha",
    name: "Folha: fechar e enviar para pagamento",
    department: "pessoal",
    recurrence: "mensal",
    due: { kind: "dia_util", day: 5, saturday: true, monthsAfter: 1 },
    goalDays: 2,
    audience: tagged(FOLHA),
    steps: ["Receber ponto, faltas e variáveis", "Calcular e conferir", "Enviar holerites e valores ao cliente"],
    reference: "O salário é pago até o 5º dia útil do mês seguinte, e o sábado conta (CLT, art. 459, § 1º).",
  },
  {
    key: "esocial-fechamento",
    name: "eSocial: fechar a folha",
    department: "pessoal",
    recurrence: "mensal",
    due: day(15, "postergar"),
    goalDays: 2,
    audience: tagged(FOLHA),
    steps: ["Enviar os eventos periódicos", "Fechar a competência (S-1299)"],
    reference: "Até o dia 15 do mês seguinte; se não for dia útil, passa para o próximo (Manual do eSocial, versão S-1.3).",
  },
  {
    key: "fgts-digital",
    name: "FGTS Digital",
    department: "pessoal",
    recurrence: "mensal",
    due: day(20, "antecipar"),
    goalDays: 2,
    audience: tagged(FOLHA),
    steps: ["Emitir a guia", "Enviar ao cliente"],
    reference: "Até o dia 20 do mês seguinte; se não for dia útil bancário, antecipa para o anterior (manual do FGTS Digital).",
  },
  {
    key: "inss-folha",
    name: "INSS da folha",
    department: "pessoal",
    recurrence: "mensal",
    due: day(20, "antecipar"),
    goalDays: 2,
    audience: tagged(FOLHA),
    steps: ["Emitir o DARF pela DCTFWeb", "Enviar ao cliente"],
    reference: "Até o dia 20 do mês seguinte; se não houver expediente bancário, antecipa (Lei 8.212/1991, art. 30).",
  },
  {
    key: "decimo-terceiro-1",
    name: "13º salário: 1ª parcela",
    department: "pessoal",
    recurrence: "anual",
    due: yearly(11, 0, { kind: "dia", day: 30, adjust: "antecipar" }),
    goalDays: 5,
    audience: tagged(FOLHA),
    steps: ["Calcular", "Enviar recibos e valores ao cliente"],
    reference: "Até 30 de novembro (Lei 4.749/1965, art. 2º).",
  },
  {
    key: "decimo-terceiro-2",
    name: "13º salário: 2ª parcela",
    department: "pessoal",
    recurrence: "anual",
    due: yearly(12, 0, { kind: "dia", day: 20, adjust: "antecipar" }),
    goalDays: 5,
    audience: tagged(FOLHA),
    steps: ["Calcular", "Enviar recibos e valores ao cliente", "Enviar e fechar o 13º no eSocial"],
    reference: "Até 20 de dezembro (Lei 4.749/1965, art. 1º).",
  },
  // Contábil
  {
    key: "cobrar-documentos",
    name: "Cobrar os documentos do mês",
    department: "contabil",
    recurrence: "mensal",
    due: { kind: "dia_util", day: 3, monthsAfter: 1 },
    goalDays: 0,
    audience: only("simples", "presumido", "real", "isento"),
    steps: [],
    reference: INTERNAL,
  },
  {
    key: "fechamento-contabil",
    name: "Fechamento contábil do mês",
    department: "contabil",
    recurrence: "mensal",
    due: { kind: "dia_util", day: 15, monthsAfter: 1 },
    goalDays: 0,
    audience: only("simples", "presumido", "real", "isento"),
    steps: ["Lançar e conciliar os extratos", "Revisar os saldos", "Enviar o balancete ao cliente"],
    reference: INTERNAL,
  },
  {
    key: "ecd",
    name: "ECD",
    department: "contabil",
    recurrence: "anual",
    due: yearly(6, 1, { kind: "ultimo_dia_util" }),
    goalDays: 10,
    audience: only("presumido", "real"),
    steps: ["Fechar o balanço", "Validar e assinar", "Transmitir"],
    reference: "Até o último dia útil de junho (IN RFB 2.003/2021). No Lucro Presumido, confira se a empresa é obrigada.",
  },
  {
    key: "ecf",
    name: "ECF",
    department: "contabil",
    recurrence: "anual",
    due: yearly(7, 1, { kind: "ultimo_dia_util" }),
    goalDays: 10,
    audience: only("presumido", "real", "isento"),
    steps: ["Recuperar a ECD", "Preencher e validar", "Transmitir"],
    reference: "Até o último dia útil de julho (IN RFB 2.004/2021).",
  },
  // Financeiro do escritório
  {
    key: "honorarios",
    name: "Cobrar os honorários do mês",
    department: "financeiro",
    recurrence: "mensal",
    due: day(1, "postergar", 0),
    goalDays: 0,
    audience: office,
    steps: ["Conferir extras do mês", "Emitir e enviar as cobranças"],
    reference: INTERNAL,
  },
  // Processos iniciados à mão
  {
    key: "abertura-empresa",
    name: "Abertura de empresa",
    department: "societario",
    recurrence: "sob_demanda",
    due: process(30),
    goalDays: 0,
    audience: all,
    steps: ["Consulta de viabilidade", "DBE e contrato social", "Registro na Junta Comercial", "Inscrições municipal e estadual", "Alvará e licenças", "Certificado digital", "Opção pelo Simples Nacional", "Cadastrar em Meus clientes"],
    reference: INTERNAL,
  },
  {
    key: "alteracao-contratual",
    name: "Alteração contratual",
    department: "societario",
    recurrence: "sob_demanda",
    due: process(20),
    goalDays: 0,
    audience: all,
    steps: ["Viabilidade e DBE", "Redigir e colher assinaturas", "Registro na Junta Comercial", "Atualizar prefeitura e estado", "Atualizar o cadastro"],
    reference: INTERNAL,
  },
  {
    key: "baixa-empresa",
    name: "Baixa de empresa",
    department: "societario",
    recurrence: "sob_demanda",
    due: process(60),
    goalDays: 0,
    audience: all,
    steps: ["Levantar pendências", "Distrato social", "Registro da baixa na Junta Comercial", "Baixa das inscrições municipal e estadual", "Declarações de encerramento", "Inativar em Meus clientes"],
    reference: INTERNAL,
  },
  {
    key: "entrada-cliente",
    name: "Entrada de cliente novo",
    department: "outro",
    recurrence: "sob_demanda",
    due: process(10),
    goalDays: 0,
    audience: all,
    steps: ["Contrato de honorários assinado", "Pedir os documentos ao contador anterior", "Procurações (e-CAC, estado e município)", "Cadastrar no sistema contábil", "Regime, etiquetas e responsáveis em Meus clientes", "Reunião de início"],
    reference: INTERNAL,
  },
  {
    key: "admissao",
    name: "Admissão de funcionário",
    department: "pessoal",
    recurrence: "sob_demanda",
    due: process(2, "antecipar"),
    goalDays: 0,
    audience: all,
    steps: ["Receber os documentos", "Enviar a admissão ao eSocial", "Contrato e ficha de registro"],
    reference: "A admissão vai ao eSocial até o dia anterior ao início do trabalho.",
  },
  {
    key: "rescisao",
    name: "Rescisão",
    department: "pessoal",
    recurrence: "sob_demanda",
    due: process(10, "antecipar"),
    goalDays: 0,
    audience: all,
    steps: ["Calcular as verbas", "Enviar o desligamento ao eSocial", "FGTS da rescisão", "Entregar documentos e valores ao cliente"],
    reference: "Inicie na data do desligamento: as verbas são pagas em até 10 dias (CLT, art. 477, § 6º).",
  },
];

export const STARTER_BY_KEY: ReadonlyMap<string, RoutineStarter> = new Map(ROUTINE_STARTERS.map((s) => [s.key, s]));

/** Rotina do escritório a partir da pronta. */
export function routineFromStarter(starter: RoutineStarter, assigneeId?: string): RoutineInput & { starterKey: string } {
  const { key, steps, audience, due, ...rest } = starter;
  return { ...rest, due: { ...due }, audience: { ...audience, regimes: [...audience.regimes], tags: [...audience.tags], clientIds: [] }, steps: steps.map((label, i) => ({ id: `e${i + 1}`, label })), assigneeId, starterKey: key };
}
