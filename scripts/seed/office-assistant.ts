/**
 * Assistente de IA — dados de demonstração do Alfa: três conversas de Ana e duas de Bruno, uma de cada compartilhada com
 * o escritório, e o uso dos meses delas. As respostas são de regras estáveis, com o link da lei; nada foi à IA.
 */
import { COLLECTIONS } from "../../src/domain/types";
import { monthOf } from "../../src/domain/partners/bank-calendar";
import { assistantTurnId, assistantUsageId, chatTitle, type AssistantSource, type AssistantTurn, type AssistantUsage } from "../../src/domain/partners/office-assistant";
import type { OfficeClient } from "../../src/domain/partners/office-clients";
import { dateKey } from "../../src/lib/format";
import { daysAgo } from "./lib";
import type { SeedContext } from "./context";

const ANA = { id: "pu_demo_ana", name: "Ana Ribeiro" };
const BRUNO = { id: "pu_demo_bruno", name: "Bruno Teixeira" };

const law = (path: string, title: string): AssistantSource => ({ url: `https://www.planalto.gov.br/ccivil_03/${path}`, title });
const CLT = law("decreto-lei/del5452.htm", "Decreto-Lei nº 5.452/1943 (CLT)");
const SIMPLES = law("leis/lcp/lcp123.htm", "Lei Complementar nº 123/2006");

interface Asked {
  question: string;
  answer?: string;
  sources?: AssistantSource[];
  minute: number;
  searches?: number;
  helpful?: boolean;
  feedback?: string;
}

interface Talk {
  key: string;
  who: typeof ANA;
  days: number;
  shared?: boolean;
  client?: OfficeClient;
  turns: Asked[];
}

export function seedOfficeAssistant({ store }: SeedContext, officeId: string, clients: readonly OfficeClient[]): void {
  const [, clinic] = clients;
  const talks: Talk[] = [
    {
      key: "rescisao",
      who: ANA,
      days: 0,
      turns: [
        {
          question: "Qual é o prazo para pagar a rescisão, e qual é a multa se a empresa atrasar?",
          minute: 5,
          searches: 1,
          sources: [CLT],
          helpful: true,
          answer: `**Até 10 dias corridos** depois do fim do contrato, seja qual for o tipo de aviso prévio.[^1]

- **O que vence nesse prazo:** o pagamento das verbas e a entrega dos documentos que comunicam a saída aos órgãos.
- **Multa por atraso:** um salário do empregado, paga a ele (art. 477, § 8º). Ela não é devida quando foi o próprio empregado que causou o atraso.[^1]

Exemplo: contrato encerrado no dia 3, pagamento até o dia 13.`,
        },
        {
          question: "E as férias, quando precisam ser pagas?",
          minute: 9,
          searches: 1,
          sources: [CLT],
          answer: `**Até 2 dias antes de o empregado sair de férias**, já com o terço (art. 145 da CLT).[^1]

Cuidado com dois prazos diferentes:

| Situação | O que acontece |
| --- | --- |
| Férias pagas depois do prazo | Infração, sujeita a autuação |
| Férias dadas depois dos 12 meses seguintes ao direito | Pagas em dobro (art. 137) |

A segunda é a que mais custa: vale controlar o vencimento de cada empregado.[^1]`,
        },
      ],
    },
    {
      key: "fator_r",
      who: ANA,
      days: 6,
      shared: true,
      turns: [
        {
          question: "Como calcular o Fator R e quando a empresa de serviços passa do Anexo V para o Anexo III?",
          minute: 20,
          searches: 2,
          sources: [SIMPLES],
          helpful: true,
          answer: `Divida a **folha dos últimos 12 meses** pela **receita bruta dos últimos 12 meses**. Com **28% ou mais**, a receita daquele mês é tributada pelo Anexo III; abaixo disso, pelo Anexo V.[^1]

Entram na folha os salários, o pró-labore, a contribuição patronal e o FGTS. Distribuição de lucros não entra.[^1]

Conta de exemplo:

- Folha em 12 meses: R$ 84.000
- Receita em 12 meses: R$ 280.000
- 84.000 ÷ 280.000 = 0,30, ou seja, 30%: **Anexo III**

A conta é refeita todo mês. Se o resultado ficar perto de 28%, confira a folha antes de fechar o PGDAS-D.`,
        },
      ],
    },
    {
      key: "limite_simples",
      who: ANA,
      days: 40,
      turns: [
        {
          question: "Qual é o limite de receita para continuar no Simples Nacional?",
          minute: 0,
          searches: 1,
          sources: [SIMPLES],
          answer: `**R$ 4,8 milhões** de receita bruta no ano-calendário, ou o proporcional aos meses de atividade no ano de abertura.[^1]

Para o ICMS e o ISS há um sublimite menor: acima dele, esses dois passam a ser pagos fora do Simples. Confira o do estado do cliente antes de responder a ele.`,
        },
      ],
    },
    {
      key: "clinica",
      who: BRUNO,
      days: 2,
      shared: true,
      client: clinic,
      turns: [
        {
          question: "Este cliente contratou um serviço de limpeza com cessão de mão de obra. Quem retém o INSS, e quanto?",
          minute: 0,
          searches: 1,
          sources: [law("leis/l8212cons.htm", "Lei nº 8.212/1991")],
          answer: `**O seu cliente, que contratou o serviço, retém 11%** do valor bruto da nota e recolhe em nome da prestadora (art. 31 da Lei nº 8.212/1991).[^1]

1. A prestadora destaca a retenção na nota fiscal.
2. O cliente paga a nota já sem os 11%.
3. A prestadora compensa o valor no INSS da folha dela.

Se a prestadora for do Simples Nacional, limpeza é tributada pelo Anexo IV, e a retenção continua valendo.`,
        },
      ],
    },
    {
      key: "demissao",
      who: BRUNO,
      days: 1,
      turns: [
        {
          question: "Qual é a carência do seguro-desemprego no segundo pedido?",
          minute: 0,
          searches: 1,
          sources: [law("leis/l7998.htm", "Lei nº 7.998/1990")],
          helpful: false,
          feedback: "Faltou dizer quantas parcelas a pessoa recebe.",
          answer: `**9 meses de salário nos últimos 12** antes da dispensa, no segundo pedido.[^1]

No primeiro são 12 meses nos últimos 18; do terceiro em diante, os 6 meses anteriores à dispensa.[^1]`,
        },
      ],
    },
  ];

  const usage = new Map<string, Omit<AssistantUsage, "id" | "organizationId" | "updatedAt">>();
  for (const { key, who, days, shared = false, client, turns } of talks) {
    const chatId = `partner_ai_chat_alfa_${key}`;
    const base = { officeId, ownerId: who.id };
    const at = (minute: number) => daysAgo(days, 9, minute);
    store.add(COLLECTIONS.partnerAiChats, chatId, { ...base, ownerName: who.name, title: chatTitle(turns[0].question), shared, clientId: client?.id, lastAt: at(turns.at(-1)!.minute), createdAt: at(turns[0].minute) });
    turns.forEach(({ minute, searches = 0, ...turn }, i) => {
      const createdAt = at(minute);
      const month = monthOf(dateKey(createdAt));
      store.add(COLLECTIONS.partnerAiTurns, assistantTurnId(officeId, `demonstracao_${key}_${i + 1}`), { ...base, ...turn, chatId, status: "pronta", weight: 1, month, createdAt } satisfies Omit<AssistantTurn, "id" | "organizationId" | "updatedAt">);
      const u = usage.get(month) ?? { officeId, month, used: 0, tries: 0, byPerson: {}, answers: 0, searches: 0, costMicros: 0, helpful: 0, unhelpful: 0, createdAt };
      usage.set(month, {
        ...u,
        used: u.used + 1,
        tries: u.tries + 1,
        byPerson: { ...u.byPerson, [who.id]: (u.byPerson[who.id] ?? 0) + 1 },
        answers: u.answers + 1,
        searches: u.searches + searches,
        // Perto do que custa de verdade: a pesquisa e o que foi lido e escrito.
        costMicros: u.costMicros + 22_000 + searches * 10_000,
        helpful: u.helpful + Number(turn.helpful === true),
        unhelpful: u.unhelpful + Number(turn.helpful === false),
      });
    });
  }
  for (const [month, u] of usage) store.add(COLLECTIONS.partnerAiUsage, assistantUsageId(officeId, month), u);
}
