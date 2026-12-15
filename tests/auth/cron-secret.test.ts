import { describe, expect, it } from "vitest";
import { cronAuthorized } from "@/server/auth/cron-secret";

const KEY = "a".repeat(64);
const headers = (init: Record<string, string>) => new Headers(init);

describe("cronAuthorized (guarda das rotas de agendador)", () => {
  it("aceita o Bearer com a chave certa", () => {
    expect(cronAuthorized(headers({ authorization: `Bearer ${KEY}` }), { CRON_SECRET: KEY, NODE_ENV: "production" })).toBe(true);
  });

  it("recusa chave errada, de outro tamanho, sem Bearer ou sem o header", () => {
    const env = { CRON_SECRET: KEY, NODE_ENV: "production" };
    expect(cronAuthorized(headers({ authorization: `Bearer ${"b".repeat(64)}` }), env)).toBe(false);
    expect(cronAuthorized(headers({ authorization: `Bearer ${KEY}x` }), env)).toBe(false);
    expect(cronAuthorized(headers({ authorization: KEY }), env)).toBe(false);
    expect(cronAuthorized(headers({}), env)).toBe(false);
  });

  it("espaço ou quebra de linha colados junto com a chave na Vercel não derrubam o agendador", () => {
    expect(cronAuthorized(headers({ authorization: `Bearer ${KEY}` }), { CRON_SECRET: `${KEY}\n`, NODE_ENV: "production" })).toBe(true);
    expect(cronAuthorized(headers({ authorization: `Bearer ${KEY}` }), { CRON_SECRET: `  ${KEY} `, NODE_ENV: "production" })).toBe(true);
  });

  it("sem CRON_SECRET (ou só com espaços): produção recusa tudo", () => {
    expect(cronAuthorized(headers({ host: "localhost:3000" }), { NODE_ENV: "production" })).toBe(false);
    expect(cronAuthorized(headers({ host: "localhost:3000", authorization: "Bearer " }), { CRON_SECRET: "   ", NODE_ENV: "production" })).toBe(false);
  });

  it("sem CRON_SECRET fora de produção: só chamada local", () => {
    const env = { NODE_ENV: "development" };
    expect(cronAuthorized(headers({ host: "localhost:3000" }), env)).toBe(true);
    expect(cronAuthorized(headers({ host: "127.0.0.1:3000", "x-forwarded-for": "127.0.0.1" }), env)).toBe(true);
    expect(cronAuthorized(headers({ host: "localhost:3000", "x-forwarded-for": "203.0.113.9" }), env)).toBe(false);
    expect(cronAuthorized(headers({ host: "interos.com.br" }), env)).toBe(false);
  });
});
