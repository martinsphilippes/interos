/**
 * Banco em memória para testar leituras (só leitura: qualquer escrita falha o teste). Uso:
 * `vi.mock("@/server/db", async () => (await import("../stubs/memory-db")).memoryDb)`.
 */
type Row = Record<string, unknown>;
type Where = [string, string, unknown][];

export const store = {
  data: new Map<string, Row[]>(),
  /** Valores pedidos em cada `listLatest`. */
  latest: [] as string[][],
};

const rows = (name: string) => store.data.get(name) ?? [];
const fail = async () => {
  throw new Error("escrita não esperada");
};

export const memoryDb = {
  ORG_ID: "intercert",
  nowIso: () => "2026-12-29T12:00:00.000Z",
  list: async (name: string, { where = [] }: { where?: Where } = {}) => rows(name).filter((r) => where.every(([field, , value]) => r[field] === value)),
  listLatest: async (name: string, field: string, values: string[], order: string, perValue = 1) => {
    store.latest.push(values);
    const newest = (value: string) =>
      rows(name)
        .filter((r) => r[field] === value)
        .sort((a, b) => String(b[order]).localeCompare(String(a[order])))
        .slice(0, perValue);
    return new Map(values.map((v) => [v, newest(v)] as const).filter(([, found]) => found.length > 0));
  },
  getById: async (name: string, id: string) => rows(name).find((r) => r.id === id) ?? null,
  getManyByIds: async (name: string, ids: string[]) => new Map(rows(name).filter((r) => ids.includes(r.id as string)).map((r) => [r.id as string, r])),
  create: fail,
  update: fail,
  remove: fail,
  batchSet: fail,
  col: () => ({}),
  newId: () => "novo",
  stripUndefined: <T>(v: T) => v,
  counterId: () => "c",
  clearCollection: fail,
};
