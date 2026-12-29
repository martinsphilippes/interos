/**
 * Rodada pelo WhatsApp do computador (tela «Enviar boletos»): uma conversa aberta por vez e as próximas já preparadas
 * no servidor, para o clique abrir na hora. Sem React e sem navegador (testável): quem chama passa o passo do servidor,
 * como abrir a conversa e onde guardar o que ainda não foi avisado.
 *
 * O que a pessoa faz (abriu, enviou, número errado…) vai para uma caixa de saída que só esvazia quando o servidor
 * confirma, e que sobrevive a queda de rede e a página fechada: é ela que impede mandar duas vezes para o mesmo cliente.
 */
import type { ActionResult } from "@/domain/types";
import type { DeviceConversation, DeviceStep, DeviceStepResult } from "@/server/finance/boleto-send";

/** Conversas prontas na frente da que está aberta. */
export const AHEAD = 3;
/** Pronta há mais que isso, é preparada de novo antes de abrir (o servidor a devolve para a lista aos 15 minutos). */
export const READY_STALE_MS = 10 * 60_000;
/** Dois toques no botão grande dentro deste tempo valem um: o segundo diria que enviou uma conversa que nem abriu. */
export const DOUBLE_TAP_MS = 1_200;
const RETRY_MS = 5_000;
/** Avisos por chamada (o servidor aceita até 50 de cada). */
const BATCH = 50;

export type DeviceOutcome = "sent" | "later" | "wrong";
type Report = Required<Omit<DeviceStep, "prepare">>;
const REPORT_KEYS = ["opened", "sent", "later", "wrong", "release"] as const satisfies readonly (keyof Report)[];
const emptyReport = (): Report => ({ opened: [], sent: [], later: [], wrong: [], release: [] });

export interface DeviceRunState {
  active: boolean;
  /** Quantas entraram na rodada. */
  total: number;
  /** Aberta no WhatsApp, à espera de a pessoa dizer se enviou. */
  current: DeviceConversation | null;
  /** Próxima, pronta para abrir. */
  next: DeviceConversation | null;
  /** Ainda faltam conversas além da próxima (a preparar ou prontas). */
  left: number;
  sent: number;
  later: number;
  wrong: number;
  /** Não puderam ser preparadas (já paga, aberta por outra pessoa…). */
  refused: { id: string; text: string }[];
  /** Última falha ao falar com o servidor. */
  error: string | null;
  /** O que mudou nesta rodada e a lista da tela ainda não sabe. */
  marks: ReadonlyMap<string, "confirmar" | "enviado" | "falha">;
}

export interface DeviceRunDeps {
  step: (step: DeviceStep) => Promise<ActionResult<DeviceStepResult>>;
  open: (conversation: DeviceConversation) => void;
  /** Caixa de saída guardada no navegador. */
  outbox: { read: () => string; write: (value: string) => void };
  now?: () => number;
  schedule?: (run: () => void, ms: number) => void;
}

const IDLE: DeviceRunState = { active: false, total: 0, current: null, next: null, left: 0, sent: 0, later: 0, wrong: 0, refused: [], error: null, marks: new Map() };

export interface DeviceRun {
  subscribe: (listener: () => void) => () => void;
  state: () => DeviceRunState;
  start: (ids: readonly string[]) => void;
  /** Abre a próxima; com uma conversa aberta, ela conta como enviada. */
  advance: () => void;
  /** Resposta sobre a conversa aberta, sem abrir a próxima. */
  settle: (outcome: DeviceOutcome) => void;
  /** Abre de novo a conversa atual. */
  reopen: () => void;
  /** Para a rodada: as preparadas voltam para a lista; a aberta fica em «A confirmar». */
  stop: () => void;
  /** Fecha o resumo da rodada que acabou. */
  close: () => void;
  /** Avisa o servidor do que ficou guardado de antes; diz se havia algo. */
  flush: () => Promise<boolean>;
  /** A lista da tela já veio com o que mudou. */
  clearMarks: () => void;
}

export function createDeviceRun(deps: DeviceRunDeps): DeviceRun {
  const now = deps.now ?? Date.now;
  const schedule = deps.schedule ?? ((run, ms) => void setTimeout(run, ms));
  const listeners = new Set<() => void>();
  let state = IDLE;
  let waiting: string[] = [];
  let ready: { conversation: DeviceConversation; since: number }[] = [];
  let lastOpened = 0;
  /** Pedidas ao servidor e ainda sem resposta (continuam em `waiting`). */
  const preparing = new Set<string>();
  let syncing = false;
  let retrying = false;

  const set = (patch: Partial<DeviceRunState>) => {
    const next = { ...state, ...patch, next: ready[0]?.conversation ?? null, left: waiting.length + Math.max(0, ready.length - 1) };
    // Acabou: nada aberto, nada pronto e nada a preparar.
    state = next.active && !next.current && ready.length + waiting.length + preparing.size === 0 ? { ...next, active: false } : next;
    listeners.forEach((listener) => listener());
  };
  const readBox = (): Report => {
    try {
      const saved = JSON.parse(deps.outbox.read() || "{}") as Partial<Report>;
      return Object.fromEntries(REPORT_KEYS.map((k) => [k, Array.isArray(saved[k]) ? saved[k].filter((id) => typeof id === "string") : []])) as unknown as Report;
    } catch {
      return emptyReport();
    }
  };
  const writeBox = (box: Report) => deps.outbox.write(REPORT_KEYS.some((k) => box[k].length > 0) ? JSON.stringify(box) : "");
  const report = (events: Partial<Report>) => {
    const box = readBox();
    for (const k of REPORT_KEYS) box[k] = [...new Set([...box[k], ...(events[k] ?? [])])];
    writeBox(box);
  };
  const delivered = (events: Report) => {
    const box = readBox();
    for (const k of REPORT_KEYS) box[k] = box[k].filter((id) => !events[k].includes(id));
    writeBox(box);
  };

  const mark = (id: string, value: "confirmar" | "enviado" | "falha" | null) => {
    const marks = new Map(state.marks);
    if (value) marks.set(id, value);
    else marks.delete(id);
    return marks;
  };

  async function sync(): Promise<void> {
    if (syncing) return;
    syncing = true;
    try {
      for (;;) {
        const box = readBox();
        const events = Object.fromEntries(REPORT_KEYS.map((k) => [k, box[k].slice(0, BATCH)])) as unknown as Report;
        const prepare = state.active ? waiting.slice(0, Math.max(0, AHEAD - ready.length)) : [];
        if (prepare.length === 0 && REPORT_KEYS.every((k) => events[k].length === 0)) break;
        prepare.forEach((id) => preparing.add(id));
        let result: ActionResult<DeviceStepResult> | null = null;
        try {
          result = await deps.step({ ...events, prepare });
        } catch {
          /* sem resposta: tenta de novo com a caixa de saída intacta */
        }
        preparing.clear();
        if (!result) {
          set({ error: "O INTEROS não respondeu. Confira a internet: tento de novo sozinho, e nada do que você marcou se perde." });
          if (!retrying) {
            retrying = true;
            schedule(() => {
              retrying = false;
              void sync();
            }, RETRY_MS);
          }
          break;
        }
        if (!result.ok) {
          // O servidor recusou (sessão, permissão, cadastro do beneficiário): insistir sozinho não resolve.
          waiting = [];
          report({ release: ready.map((r) => r.conversation.id) });
          ready = [];
          set({ error: result.error });
          break;
        }
        delivered(events);
        const { ready: got, refused } = result.data;
        const since = now();
        // Parou enquanto o servidor preparava: devolve o que chegou.
        report({ release: got.filter((c) => !waiting.includes(c.id)).map((c) => c.id) });
        ready.push(...got.filter((c) => waiting.includes(c.id)).map((conversation) => ({ conversation, since })));
        waiting = waiting.filter((id) => !prepare.includes(id));
        set({ error: null, refused: [...state.refused, ...refused] });
      }
    } finally {
      syncing = false;
    }
  }

  /** O que muda na rodada com a resposta sobre a conversa aberta. */
  const answer = (outcome: DeviceOutcome): Partial<DeviceRunState> => {
    const c = state.current;
    if (!c) return {};
    report({ [outcome]: [c.id] });
    return { current: null, [outcome]: state[outcome] + 1, marks: mark(c.id, outcome === "sent" ? "enviado" : outcome === "wrong" ? "falha" : null) };
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    state: () => state,
    start: (ids) => {
      if (state.active || ids.length === 0) return;
      waiting = [...new Set(ids)];
      ready = [];
      state = { ...IDLE, active: true, total: waiting.length, marks: state.marks };
      set({});
      void sync();
    },
    advance: () => {
      const at = now();
      if (!state.active || at - lastOpened < DOUBLE_TAP_MS) return;
      if (ready[0] && at - ready[0].since > READY_STALE_MS) {
        waiting = [...ready.map((r) => r.conversation.id), ...waiting];
        ready = [];
      }
      const patch = answer("sent");
      const next = ready.shift()?.conversation;
      if (next) {
        lastOpened = at;
        report({ opened: [next.id] });
        deps.open(next);
        const marks = new Map(patch.marks ?? state.marks).set(next.id, "confirmar");
        set({ ...patch, current: next, marks });
      } else set(patch);
      void sync();
    },
    settle: (outcome) => {
      if (!state.current) return;
      set(answer(outcome));
      void sync();
    },
    reopen: () => {
      if (state.current) deps.open(state.current);
    },
    stop: () => {
      report({ release: ready.map((r) => r.conversation.id) });
      waiting = [];
      ready = [];
      set({ active: false, current: null });
      void sync();
    },
    close: () => {
      if (!state.active) set({ ...IDLE, marks: state.marks });
    },
    flush: async () => {
      const had = deps.outbox.read() !== "";
      if (had) await sync();
      return had;
    },
    clearMarks: () => {
      if (state.marks.size > 0) set({ marks: new Map() });
    },
  };
}
