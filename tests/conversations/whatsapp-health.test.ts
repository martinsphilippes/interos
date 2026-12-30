import { describe, expect, it } from "vitest";
import { afterReading, afterRefusal, problemOfRefusal, problemsOfReading, stopsTemplateReview, whatsappStopText, type FoundProblem, type SendingReading } from "@/domain/whatsapp-health";
import { canSendWhatsapp, whatsappStopKind, type WhatsappCredentials } from "@/server/integrations/whatsapp-credentials";

const NUMBER = "111";
type Entity = { entity_type: string; id?: string; can_send_message?: string; errors?: { error_code?: number; error_description?: string }[] };
/** A Meta respondeu sobre o número: cada parte e a conta dele. */
const phone = (entities: Entity[] = [], account = "777"): SendingReading => ({
  phone: { ok: true, data: { health_status: { entities: [{ entity_type: "WABA", id: account }, ...entities] } } },
  phoneNumberId: NUMBER,
  businessAccountId: "777",
});
const failed = (code?: number): SendingReading => ({ phone: { ok: false, ...(code === undefined ? {} : { error: { code } }) }, phoneNumberId: NUMBER, businessAccountId: "777" });

describe("recusa de um envio", () => {
  it.each([
    [190, "token"],
    [0, "token"],
    [10, "permissao"],
    [200, "permissao"],
    [131005, "permissao"],
    [368, "bloqueio"],
    [131031, "bloqueio"],
    [133010, "registro"],
    [131037, "nome"],
    [33, "numero"],
  ])("%i para o canal inteiro (%s)", (code, kind) => {
    expect(problemOfRefusal(code, true)).toEqual({ kind });
    expect(problemOfRefusal(code, false)).toEqual({ kind });
  });
  it("sem cartão: para o modelo; se até a resposta foi recusada, para tudo", () => {
    expect(problemOfRefusal(131042, true)).toEqual({ kind: "pagamento", templatesOnly: true });
    expect(problemOfRefusal(131042, false)).toEqual({ kind: "pagamento" });
  });
  it.each([131026, 131047, 131056, 130429, 132001, 131049, 100, undefined])("%s é da mensagem, do cliente ou passa sozinha: o canal continua", (code) => {
    expect(problemOfRefusal(code, true)).toBeUndefined();
  });
});

describe("leitura do número", () => {
  it("tudo certo, ou só as ligações com problema: nada parado", () => {
    expect(problemsOfReading(phone())).toEqual([]);
    expect(problemsOfReading(phone([{ entity_type: "PHONE_NUMBER", can_send_message: "BLOCKED", errors: [{ error_code: 138024 }] }]))).toEqual([]);
    expect(problemsOfReading(phone([{ entity_type: "PHONE_NUMBER", can_send_message: "LIMITED", errors: [{ error_code: 141010, error_description: "Limite" }] }]))).toEqual([]);
  });
  it("a Meta não respondeu: não diz nada; respondeu com erro do token ou do número: diz qual", () => {
    expect(problemsOfReading(failed())).toBeUndefined();
    expect(problemsOfReading(failed(2))).toBeUndefined();
    expect(problemsOfReading(failed(190))).toEqual([{ kind: "token" }]);
    expect(problemsOfReading(failed(100))).toEqual([{ kind: "numero" }]);
  });
  it("bloqueio e falta de cartão são coisas diferentes, e as duas juntas mostram o mais grave primeiro", () => {
    const payment = { error_code: 141006, error_description: "There is an error with the payment method" };
    expect(problemsOfReading(phone([{ entity_type: "WABA", can_send_message: "BLOCKED", errors: [payment] }]))).toEqual([{ kind: "pagamento", templatesOnly: true }]);
    expect(problemsOfReading(phone([{ entity_type: "BUSINESS", can_send_message: "BLOCKED", errors: [{ error_code: 1, error_description: "Restrita" }] }, { entity_type: "WABA", errors: [payment] }]))).toEqual([{ kind: "bloqueio" }, { kind: "pagamento", templatesOnly: true }]);
  });
  it("número em outra conta: a lista da conta decide; sem ela, fica como estava", () => {
    const other = phone([], "888");
    expect(problemsOfReading({ ...other, account: { ok: true, data: { data: [{ id: "222" }] } } })).toEqual([{ kind: "conta", templatesOnly: true }]);
    expect(problemsOfReading({ ...other, account: { ok: true, data: { data: [{ id: NUMBER }] } } })).toEqual([]);
    expect(problemsOfReading({ ...other, account: { ok: false, error: { code: 100 } } })).toEqual([{ kind: "conta", templatesOnly: true }]);
    expect(problemsOfReading({ ...other, account: { ok: false } })).toBeUndefined();
    expect(problemsOfReading({ ...other, businessAccountId: undefined })).toEqual([]);
  });
  it("token sem a permissão de enviar", () => {
    const token = (scopes: string[]) => ({ ok: true, data: { data: { is_valid: true, scopes } } });
    expect(problemsOfReading({ ...phone(), token: token(["whatsapp_business_management"]) })).toEqual([{ kind: "permissao" }]);
    expect(problemsOfReading({ ...phone(), token: token(["whatsapp_business_messaging"]) })).toEqual([]);
  });
});

describe("o que fica valendo", () => {
  const all = (kind: FoundProblem["kind"]): FoundProblem => ({ kind });
  const templates = (kind: FoundProblem["kind"]): FoundProblem => ({ kind, templatesOnly: true });

  it("sem resposta, nada muda; leitura limpa tira o que ela mesma enxerga", () => {
    expect(afterReading(all("token"), undefined, false)).toEqual(all("token"));
    for (const kind of ["token", "bloqueio", "pagamento", "numero", "conta"] as const) expect(afterReading(all(kind), [], false)).toBeUndefined();
  });
  it("o que só o envio mostra sai quando uma pessoa manda conferir", () => {
    for (const kind of ["permissao", "registro", "nome"] as const) {
      expect(afterReading(all(kind), [], false)).toEqual(all(kind));
      expect(afterReading(all(kind), [], true)).toBeUndefined();
      expect(afterReading(all(kind), [templates("pagamento")], false)).toEqual(all(kind));
    }
  });
  it("o que parou tudo não vira «só o modelo» enquanto a leitura o confirma; motivo maior passa na frente", () => {
    expect(afterReading(all("pagamento"), [templates("pagamento")], false)).toEqual(all("pagamento"));
    expect(afterReading(all("token"), [templates("conta")], false)).toEqual(templates("conta"));
    expect(afterReading(templates("pagamento"), [all("bloqueio"), templates("pagamento")], false)).toEqual(all("bloqueio"));
    expect(afterRefusal(all("token"), templates("pagamento"))).toEqual(all("token"));
    expect(afterRefusal(templates("pagamento"), all("token"))).toEqual(all("token"));
    expect(afterRefusal(undefined, templates("pagamento"))).toEqual(templates("pagamento"));
  });
});

describe("os botões", () => {
  const ready: WhatsappCredentials = { token: "t", phoneNumberId: NUMBER, paused: false };
  const stopOf = (c: WhatsappCredentials) => [whatsappStopKind(c), whatsappStopKind(c, true)];
  const at = "2026-12-30T05:00:00.000Z";

  it("ligado e sem problema envia; nunca ligado não envia nem mostra motivo", () => {
    expect(stopOf(ready)).toEqual([undefined, undefined]);
    expect(canSendWhatsapp(ready)).toBe(true);
    for (const c of [{ paused: false }, { ...ready, token: undefined, problem: { kind: "token", at } }, { ...ready, phoneNumberId: undefined, paused: true }] as WhatsappCredentials[]) {
      expect(stopOf(c)).toEqual([undefined, undefined]);
      expect(canSendWhatsapp(c)).toBe(false);
    }
  });
  it("token vencido e pausa param tudo; sem cartão ou na conta errada, só o modelo", () => {
    expect(stopOf({ ...ready, problem: { kind: "token", at } })).toEqual(["token", "token"]);
    expect(stopOf({ ...ready, paused: true, problem: { kind: "token", at } })).toEqual(["pausado", "pausado"]);
    expect(stopOf({ ...ready, problem: { kind: "pagamento", templatesOnly: true, at } })).toEqual([undefined, "pagamento"]);
    expect(canSendWhatsapp({ ...ready, problem: { kind: "conta", templatesOnly: true, at } })).toBe(true);
    expect(canSendWhatsapp({ ...ready, problem: { kind: "conta", templatesOnly: true, at } }, true)).toBe(false);
  });
  it("criar e ler mensagens na Meta para só com o que a impede de responder", () => {
    expect((["token", "permissao", "bloqueio", "numero", "conta"] as const).every(stopsTemplateReview)).toBe(true);
    expect(([undefined, "pausado", "pagamento", "registro", "nome"] as const).some(stopsTemplateReview)).toBe(false);
  });
  it("o motivo diz o que fazer, e muda para quem já está na tela do WhatsApp", () => {
    expect(whatsappStopText("token")).toBe("O token de acesso do WhatsApp venceu ou não vale mais. Troque em Canais e filas › WhatsApp.");
    expect(whatsappStopText("token", { here: true })).toBe("O token de acesso do WhatsApp venceu ou não vale mais. Cole outro em Access Token e salve.");
    expect(whatsappStopText("pagamento", { here: true })).toBe(whatsappStopText("pagamento"));
  });
});
