/**
 * Erro do contrato `BillingProvider.createCharge` (./billing-provider.ts), em módulo próprio para os adaptadores
 * (ex.: ./bradesco/charge.ts) não importarem o billing-provider, que importa os adaptadores (sem import circular).
 *
 * Não se sabe se a cobrança foi criada no provedor (a conexão caiu depois do envio, erro do provedor no meio): NÃO
 * emitir de novo, nem à mão, antes de conferir no provedor — outra tentativa pode cobrar o cliente em dobro.
 */
export class ChargeUncertainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChargeUncertainError";
  }
}
