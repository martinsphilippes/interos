/**
 * Portal do Contador — regras da senha sem e-mail (src/domain/partners/password.ts): tamanho, senha provisória sorteada
 * (sem caracteres que se confundem) e a mensagem pronta que a Intercert manda à pessoa.
 */
import { describe, expect, it } from "vitest";
import { PASSWORD_MIN_LENGTH, generateProvisionalPassword, passwordProblem, provisionalPasswordMessage } from "@/domain/partners/password";

describe("passwordProblem", () => {
  it("aceita a partir de 8 caracteres; recusa curta, longa demais (bcrypt: 72 bytes) e com espaço nas pontas", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(8);
    expect(passwordProblem("1234567")).toBe("A senha deve ter pelo menos 8 caracteres.");
    expect(passwordProblem("12345678")).toBeNull();
    expect(passwordProblem("a".repeat(72))).toBeNull();
    expect(passwordProblem("a".repeat(73))).toBe("A senha está longa demais: use até 72 caracteres.");
    // Acentos ocupam 2 bytes: 37 "á" passam de 72 bytes.
    expect(passwordProblem("á".repeat(37))).toBe("A senha está longa demais: use até 72 caracteres.");
    expect(passwordProblem(" senha-com-espaco")).toBe("A senha não pode começar nem terminar com espaço.");
    expect(passwordProblem("senha com espaço no meio")).toBeNull();
  });
});

describe("generateProvisionalPassword", () => {
  it("10 caracteres do alfabeto sem 0/O/1/l/I, que passam na regra", () => {
    for (let i = 0; i < 200; i += 1) {
      const password = generateProvisionalPassword();
      expect(password).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{10}$/);
      expect(password).not.toMatch(/[0O1lI]/);
      expect(passwordProblem(password)).toBeNull();
    }
  });

  it("usa o sorteio recebido (determinístico com valores fixos)", () => {
    expect(generateProvisionalPassword(4, () => new Uint32Array([0, 1, 2, 3]))).toBe("abcd");
  });
});

describe("provisionalPasswordMessage", () => {
  it("traz o primeiro nome, o endereço de entrada, o e-mail, a senha e o aviso do primeiro acesso", () => {
    const text = provisionalPasswordMessage({ name: "Maria Souza", email: "maria@escritorio.test", password: "abcDEF2345", loginUrl: "https://interos.test/login" });
    expect(text).toBe(
      [
        "Olá, Maria! Seu acesso ao Portal do Contador da Intercert está pronto.",
        "",
        "Entre em https://interos.test/login",
        "E-mail: maria@escritorio.test",
        "Senha provisória: abcDEF2345",
        "",
        "No primeiro acesso, você pode criar a sua própria senha ou continuar com esta.",
      ].join("\n"),
    );
  });
});
