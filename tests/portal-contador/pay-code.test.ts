/** AppInter (seção 8.5): código para pagar uma guia (linha digitável e Pix) e a leitura da guia em PDF. */
import { describe, expect, it } from "vitest";
import { parsePayCode, payCodesIn, readGuide } from "@/domain/partners/pay-code";

const TODAY = "2026-12-10";
/** Exemplo do Manual de Padrões para Iniciação do Pix (Banco Central). */
const PIX = "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D";
const DAS = "84890000000-2 40420162201-5 80605190429-2 58603411122-0";

describe("código para pagar", () => {
  it("boleto de banco: valor e vencimento saem do próprio código, nos dois ciclos do fator", () => {
    expect(parsePayCode("23793.86101 94657.689587 14004.100005 1 99270000005000", "2024-12-01")).toEqual({ kind: "boleto", code: "23793861019465768958714004100005199270000005000", amount: 50, dueDate: "2024-12-11" });
    // O fator recomeçou em 22/02/2025: o mesmo formato, 9.000 dias depois.
    expect(parsePayCode("23793.86101 90097.003934 24004.100004 3 11180000006000", "2025-06-01")).toMatchObject({ kind: "boleto", amount: 60, dueDate: "2025-06-20" });
  });

  it("boleto sem vencimento nem valor no código não inventa", () => {
    expect(parsePayCode("23793.86101 94657.689587 14004.100005 3 00000000000000", TODAY)).toEqual({ kind: "boleto", code: "23793861019465768958714004100005300000000000000", amount: undefined, dueDate: undefined });
  });

  it("guia de arrecadação (DAS, DARF, água, luz) nos dois módulos", () => {
    expect(parsePayCode(DAS, TODAY)).toEqual({ kind: "arrecadacao", code: "848900000002404201622015806051904292586034111220", amount: 40.42 });
    expect(parsePayCode("836200000005 667800481000 180975657313 001589636081", TODAY)).toMatchObject({ kind: "arrecadacao", amount: 66.78 });
    expect(parsePayCode("84670000001-7 43590024020-9 02405000243-5 84221010811-9", TODAY)).toMatchObject({ kind: "arrecadacao", amount: 143.59 });
  });

  it("um número trocado não passa", () => {
    const digits = DAS.replace(/\D/g, "");
    for (let i = 0; i < digits.length; i++) {
      const wrong = `${digits.slice(0, i)}${(Number(digits[i]) + 1) % 10}${digits.slice(i + 1)}`;
      expect(parsePayCode(wrong, TODAY), `posição ${i}`).toBeNull();
    }
    for (const v of ["", "123", DAS.slice(0, -1), "guia do DAS", `${DAS} 1`]) expect(parsePayCode(v, TODAY)).toBeNull();
  });

  it("Pix copia e cola: confere o CRC e lê o valor quando há", () => {
    expect(parsePayCode(PIX, TODAY)).toEqual({ kind: "pix", code: PIX, amount: undefined });
    // Copiado de um PDF, vem com quebra de linha no meio.
    expect(parsePayCode(`${PIX.slice(0, 70)}\n${PIX.slice(70)}`, TODAY)).toMatchObject({ kind: "pix", code: PIX });
    expect(parsePayCode(PIX.replace("Fulano", "Fulana"), TODAY)).toBeNull();
    expect(parsePayCode(PIX.slice(0, -1), TODAY)).toBeNull();
  });
});

describe("leitura da guia", () => {
  it("DAS: código, valor e o dia até quando pagar, mesmo com o rótulo longe do valor", () => {
    const text = `Documento de Arrecadação do Simples Nacional\nCNPJ 11.222.333/0001-81 Padaria Exemplo Ltda\nPeríodo de Apuração Novembro/2026\nData de Vencimento\n20/12/2026\nPagar este documento até\n21/12/2026\nValor Total do Documento\n40,42\n${DAS}\nAUTENTICAÇÃO MECÂNICA`;
    expect(readGuide(text, TODAY)).toEqual({ dueDate: "2026-12-21", amount: 40.42, payCode: "848900000002404201622015806051904292586034111220" });
  });

  it("código colado em outros números do PDF ainda é achado, e só uma vez", () => {
    const text = `11.222.333/0001-81 2026 12\n${DAS}\nVia do contribuinte ${DAS}`;
    expect(payCodesIn(text, TODAY).map((c) => c.code)).toEqual(["848900000002404201622015806051904292586034111220"]);
  });

  it("com Pix e linha digitável, o código é o Pix; o valor vem da linha", () => {
    expect(readGuide(`Vencimento 20/12/2026\n${DAS}\n${PIX.slice(0, 60)}\n${PIX.slice(60)}`, TODAY)).toEqual({ dueDate: "2026-12-20", amount: 40.42, payCode: PIX });
  });

  it("boleto: o vencimento é o do código, não o do texto", () => {
    expect(readGuide("Vencimento 01/01/2026\n23793.86101 90097.003934 24004.100004 3 11180000006000", "2025-06-01")).toMatchObject({ dueDate: "2025-06-20", amount: 60 });
  });

  it("várias parcelas no mesmo PDF: não escolhe uma", () => {
    expect(readGuide(`${DAS}\n836200000005 667800481000 180975657313 001589636081\nVencimento 20/12/2026`, TODAY)).toEqual({});
  });

  it("balancete, folha e recibo não são guia", () => {
    expect(readGuide("Balancete de verificação 11/2026\nCNPJ 11.222.333/0001-81\n1.1.1.01.0001 Caixa 12.345,67 D\nVencimento 20/12/2026", TODAY)).toBeNull();
  });
});
