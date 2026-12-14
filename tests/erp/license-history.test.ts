/**
 * Conferência do histórico de licença do ERP com o que o INTEROS enviou (src/domain/erp/license-history.ts): versões
 * pelo Event-Id (o id da alteração), envios sem linha no ERP, transições na data casadas com o aviso recebido (mesma
 * versão, hora mais próxima: D+1 e D+2 da rodada repetem a versão) e a lista em texto para o ERP.
 */
import { describe, expect, it } from "vitest";
import { checkLicenseHistory, licenseHistoryText, type ErpHistoryEntry, type ErpReceivedTransition } from "@/domain/erp/license-history";
import type { ErpChangeRequest, ErpChangeStatus } from "@/domain/erp/types";

function change(id: string, licenseVersion: number | null, status: ErpChangeStatus, at = "2026-12-12T18:00:00.000Z", kind: ErpChangeRequest["kind"] = "licenca"): ErpChangeRequest {
  return {
    id,
    kind,
    licenseVersion,
    status,
    requestedAt: at,
    lastAttemptAt: at,
    result: status === "aplicada" || status === "recusada" || status === "conflito" ? { status, appliedVersion: licenseVersion, runtimeVersion: null, rejectedItems: [], warnings: [], requestId: null, at } : null,
  } as unknown as ErpChangeRequest;
}

const snapshot = (licenseVersion: number, status: string, eventId: string | null, at: string): ErpHistoryEntry => ({ kind: "snapshot", licenseVersion, status, source: "push", eventId, at });

// D+1 (13/12, 09:01:05 em Brasília): desligamento agendado da 10.17. D+2 (14/12, 09:00:10): só o aviso da 18.18.
const D1: ErpHistoryEntry = {
  kind: "transition",
  licenseVersion: 4,
  status: "applied",
  source: "local",
  eventId: null,
  at: "2026-12-13T12:01:05.000Z",
  companyState: "active",
  companyNotice: null,
  changes: [{ code: "10.17", module: "estoque.curva_abc", action: "disable", history: "read" }],
  units: [{ code: "10.17", module: "estoque.curva_abc", on: false, state: "suspended", notice: null }],
};
const D2: ErpHistoryEntry = {
  kind: "transition",
  licenseVersion: 4,
  status: "applied",
  source: "local",
  eventId: null,
  at: "2026-12-14T12:00:10.000Z",
  companyState: "active",
  companyNotice: null,
  changes: [],
  units: [{ code: "18.18", module: "financeiro.dre", on: true, state: "trial", notice: "Teste vencido em 13/12/2026: carência até 20/12/2026." }],
};

describe("checkLicenseHistory", () => {
  it("rodada: versões conferem pelo Event-Id e cada transição casa com o seu aviso, mesmo com a mesma versão", () => {
    const changes = [change("chg-1", 1, "aplicada", "2026-12-12T15:00:00.000Z"), change("chg-4", 4, "aplicada", "2026-12-12T17:00:00.000Z"), change("chg-x", 5, "aguardando_aprovacao")];
    const history = [D2, D1, snapshot(4, "applied", "chg-4", "2026-12-12T17:00:01.000Z"), snapshot(1, "applied", "chg-1", "2026-12-12T15:00:01.000Z")];
    // avisos fora de ordem e com a mesma versão: cada transição fica com o aviso da sua hora
    const received: ErpReceivedTransition[] = [
      { id: "ev-d2", at: "2026-12-14T12:00:10.300Z", receivedAt: "2026-12-14T12:00:11.000Z", licenseVersion: 4 },
      { id: "ev-d1", at: "2026-12-13T12:01:05.400Z", receivedAt: "2026-12-13T12:01:06.000Z", licenseVersion: 4 },
    ];
    const { rows, summary } = checkLicenseHistory(history, changes, received);

    expect(rows.map((r) => [r.kind, r.licenseVersion, r.check])).toEqual([
      ["transition", 4, "aviso_recebido"],
      ["transition", 4, "aviso_recebido"],
      ["snapshot", 4, "confere"],
      ["snapshot", 1, "confere"],
    ]);
    expect(rows[0].receivedAt).toBe("2026-12-14T12:00:11.000Z");
    expect(rows[0].detail).toBe("18.18: Teste vencido em 13/12/2026: carência até 20/12/2026. · situação da empresa: ativa");
    expect(rows[1].receivedAt).toBe("2026-12-13T12:01:06.000Z");
    expect(rows[1].detail).toBe("10.17 desligado · situação da empresa: ativa");
    expect(rows[2]).toMatchObject({ eventId: "chg-4", changeId: "chg-4", interosStatus: "aplicada", detail: null });
    // a alteração que aguarda aprovação nunca saiu: não é cobrada
    expect(rows.some((r) => r.changeId === "chg-x")).toBe(false);
    expect(summary).toEqual({ snapshots: 2, confere: 2, diverge: 0, soNoErp: 0, soNoInteros: 0, transitions: 2, avisosRecebidos: 2, ok: true });
  });

  it("aponta o que não bate: situação, versão, Event-Id desconhecido, envio sem linha e transição sem aviso", () => {
    const changes = [
      change("chg-3", 3, "falhou", "2026-12-12T16:00:00.000Z"), // resposta perdida: o ERP aplicou, o INTEROS não concluiu
      change("chg-6", 6, "aplicada", "2026-12-12T19:00:00.000Z"), // o ERP registrou outra versão
      change("chg-7", 7, "aplicada", "2026-12-12T20:00:00.000Z"), // respondido, sem linha no ERP
      change("chg-8", 8, "falhou", "2026-12-12T21:00:00.000Z"), // não confirmado e sem linha
      change("prov-1", null, "aplicada", "2026-12-12T14:00:00.000Z", "provisionamento"),
    ];
    const history = [
      { ...D1, at: "2026-12-13T12:01:05.000Z" },
      snapshot(9, "applied", "outro-interos", "2026-12-12T22:00:00.000Z"),
      snapshot(5, "applied", "chg-6", "2026-12-12T19:00:01.000Z"),
      snapshot(3, "applied", "chg-3", "2026-12-12T16:00:01.000Z"),
    ];
    // aviso de outra versão ou longe da hora não serve
    const received: ErpReceivedTransition[] = [
      { id: "ev-a", at: "2026-12-13T12:01:05.000Z", receivedAt: "2026-12-13T12:01:06.000Z", licenseVersion: 3 },
      { id: "ev-b", at: "2026-12-13T12:30:00.000Z", receivedAt: "2026-12-13T12:30:01.000Z", licenseVersion: 4 },
    ];
    const { rows, summary } = checkLicenseHistory(history, changes, received);
    const byKey = new Map(rows.map((r) => [`${r.kind}:${r.licenseVersion}`, r]));

    expect(byKey.get("transition:4")).toMatchObject({ check: "aviso_nao_recebido", receivedAt: null });
    expect(byKey.get("snapshot:9")).toMatchObject({ check: "so_no_erp", detail: "Nenhuma alteração do INTEROS com este Event-Id neste ambiente." });
    expect(byKey.get("snapshot:5")).toMatchObject({ check: "diverge", changeId: "chg-6", detail: "no INTEROS é a versão 6" });
    expect(byKey.get("snapshot:3")).toMatchObject({ check: "diverge", detail: "no INTEROS: Aguardando sincronização" });
    expect(byKey.get("interos:7")).toMatchObject({ check: "so_no_interos", eventId: "chg-7", detail: "O INTEROS registrou a resposta do ERP (Aplicada pelo ERP), mas o histórico do ERP não tem esta versão." });
    expect(byKey.get("interos:8")?.detail).toBe("Envio ainda não confirmado: pode não ter chegado ao ERP (a nova tentativa usa o mesmo Event-Id).");
    expect(rows.some((r) => r.changeId === "prov-1")).toBe(false);
    expect(summary).toMatchObject({ snapshots: 3, confere: 0, diverge: 2, soNoErp: 1, soNoInteros: 2, transitions: 1, avisosRecebidos: 0, ok: false });
  });

  it("histórico cortado nas 100 versões do ERP: envio mais antigo que a menor versão devolvida não é cobrado", () => {
    const history = Array.from({ length: 100 }, (_, i) => snapshot(11 + i, "applied", `chg-${11 + i}`, new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString()));
    const changes = [...history.map((h) => change(h.eventId as string, h.licenseVersion as number, "aplicada")), change("chg-5", 5, "aplicada"), change("chg-111", 111, "aplicada")];
    const { rows, summary } = checkLicenseHistory(history, changes, []);
    expect(rows.filter((r) => r.kind === "interos").map((r) => r.licenseVersion)).toEqual([111]);
    expect(summary).toMatchObject({ snapshots: 100, confere: 100, soNoInteros: 1 });
  });
});

describe("licenseHistoryText", () => {
  it("lista para o ERP no horário de Brasília, uma linha por registro", () => {
    const changes = [change("chg-1", 1, "aplicada", "2026-12-12T15:00:00.000Z")];
    const history = [D1, snapshot(1, "applied", "chg-1", "2026-12-12T15:00:01.000Z")];
    const received: ErpReceivedTransition[] = [{ id: "ev-d1", at: "2026-12-13T12:01:05.400Z", receivedAt: "2026-12-13T12:01:06.000Z", licenseVersion: 4 }];
    const { rows, summary } = checkLicenseHistory(history, changes, received);
    const text = licenseHistoryText({ companyName: "Boreal Papelaria", erpCompanyId: "e90d", readAt: "2026-12-14T12:30:00.000Z", rows, summary });
    expect(text.split("\n")).toEqual([
      "Histórico de licença no ERP: Boreal Papelaria (e90d), lido pelo INTEROS em 14/12/2026 09:30:00 (horário de Brasília).",
      "1 versão(ões) recebida(s): 1 confere(m), 0 diverge(m), 0 só no ERP · 0 envio(s) do INTEROS sem linha no ERP · 1 transição(ões), 1 com o aviso recebido.",
      "",
      "13/12/2026 09:01:05 · transição (versão 4) · aplicada (transição no ERP) · aviso recebido em 13/12/2026 09:01:06 · 10.17 desligado · situação da empresa: ativa",
      "12/12/2026 12:00:01 · versão 1 · aplicada (envio) · Event-Id chg-1 · confere",
    ]);
  });
});
