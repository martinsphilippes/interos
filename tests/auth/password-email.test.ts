/**
 * Pedido do e-mail de senha ("Esqueci minha senha" e "Ativar minha conta" — requestPasswordEmail em
 * src/components/auth/forgot-password-dialog.tsx): o que a pessoa vê conforme a resposta do Supabase Auth. Falha do
 * envio no Supabase (5xx, ex.: o Gmail recusou o login do SMTP) avisa que o e-mail não saiu — não culpa a conexão.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const resetPasswordForEmail = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  discardSupabaseSession: vi.fn(),
  getSupabaseBrowser: () => ({ auth: { resetPasswordForEmail } }),
}));

const { requestPasswordEmail } = await import("@/components/auth/forgot-password-dialog");
const { AuthApiError, AuthRetryableFetchError } = await import("@supabase/supabase-js");

/** O Supabase responde ao pedido com `error` (null = aceito), num `window` de mentira (os testes rodam no Node). */
function supabaseAnswers(error: unknown) {
  vi.stubGlobal("window", { location: { origin: "https://interos.test" } });
  resetPasswordForEmail.mockResolvedValue({ data: {}, error });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetPasswordForEmail.mockReset();
});

describe("requestPasswordEmail", () => {
  it("pedido aceito (o Supabase responde 200 também a e-mail inexistente, sem enviar): resposta neutra, link para /redefinir-senha", async () => {
    supabaseAnswers(null);
    await expect(requestPasswordEmail(" contador@escritorio.com.br ")).resolves.toEqual({ ok: true });
    expect(resetPasswordForEmail).toHaveBeenCalledWith("contador@escritorio.com.br", { redirectTo: "https://interos.test/redefinir-senha" });
  });

  it("o Supabase não conseguiu enviar (500): avisa que o e-mail não saiu, sem falar em conexão", async () => {
    supabaseAnswers(new AuthRetryableFetchError("Error sending recovery email", 500));
    await expect(requestPasswordEmail("contador@escritorio.com.br")).resolves.toEqual({
      ok: false,
      error: "Não foi possível enviar o e-mail agora. Tente de novo em alguns minutos; se continuar, avise a Intercert.",
    });
  });

  it("nenhuma resposta (rede): 'sem conexão'", async () => {
    supabaseAnswers(new AuthRetryableFetchError("Failed to fetch", 0));
    await expect(requestPasswordEmail("contador@escritorio.com.br")).resolves.toEqual({ ok: false, error: "Sem conexão com o servidor de autenticação." });
  });

  it("outras recusas do pedido (4xx sem mensagem própria): resposta neutra", async () => {
    supabaseAnswers(new AuthApiError("User not found", 404, "user_not_found"));
    await expect(requestPasswordEmail("ninguem@escritorio.com.br")).resolves.toEqual({ ok: true });
  });

  it("formato inválido nem chega ao Supabase", async () => {
    supabaseAnswers(null);
    await expect(requestPasswordEmail("sem-arroba")).resolves.toEqual({ ok: false, error: "Informe um e-mail válido." });
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
  });
});
