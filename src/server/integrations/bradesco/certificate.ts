import "server-only";
/**
 * Certificado digital do mTLS com o Bradesco (docs/integracao-bradesco.md, RF2): leitura do arquivo enviado pela tela e
 * conferência antes de gravar.
 *
 * Aceita `.pfx`/`.p12` com senha — inclusive os antigos (RC2/3DES), comuns nos e-CNPJ A1, que o Node 22 recusa
 * ("Unsupported PKCS12 PFX data"); por isso o `node-forge` abre o arquivo — ou o par certificado (`.crt`/`.cer`/`.pem`,
 * PEM ou DER) + chave (`.key`, PEM, com ou sem senha). Confere: senha, chave privada correspondente ao certificado, RSA
 * de 2048 bits ou mais, validade e, por fim, se o próprio TLS do Node aceita o par (a mesma montagem da chamada ao
 * banco). Devolve o material em PEM (para o TLS, gravado só cifrado) e os dados públicos (para a tela).
 * Nada aqui grava, loga ou devolve a senha.
 */
import { createPrivateKey, generateKeyPairSync, randomBytes, X509Certificate, type KeyObject } from "node:crypto";
import { createSecureContext } from "node:tls";
import forge from "node-forge";
import { BusinessError } from "@/server/auth/error-classes";
import { cnpjFromCommonName, foldToAscii, type BankCertificateInfo } from "@/domain/banking";

/** Tamanho máximo de cada arquivo enviado (um A1 com a cadeia tem poucos KB). */
export const MAX_CERTIFICATE_BYTES = 64 * 1024;
export const MIN_RSA_BITS = 2048;

/** Material do TLS em PEM: chave privada (PKCS#8, aberta só em memória), certificado e cadeia. */
export interface CertificateMaterial {
  key: string;
  cert: string;
  chain: string[];
}

export type CertificateUpload = { kind: "pfx"; data: Buffer; password: string } | { kind: "pem"; cert: Buffer; key: Buffer; password?: string };

type SourceFormat = BankCertificateInfo["sourceFormat"];

export interface ParsedCertificate {
  material: CertificateMaterial;
  info: Omit<BankCertificateInfo, "uploadedAt" | "uploadedById" | "uploadedByName">;
}

const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/** Lê e confere o certificado enviado. Recusa (BusinessError, mensagem para quem envia) sem gravar nada. */
export function readCertificate(upload: CertificateUpload, now: Date = new Date(), sourceFormat: SourceFormat = upload.kind): ParsedCertificate {
  const opened = upload.kind === "pfx" ? openPfx(upload.data, upload.password) : openPemPair(upload.cert, upload.key, upload.password);
  return check(opened.key, opened.certs, sourceFormat, now);
}

function assertSize(data: Buffer, what: string): void {
  if (data.length === 0) throw new BusinessError(`Arquivo ${what} vazio`);
  if (data.length > MAX_CERTIFICATE_BYTES) throw new BusinessError(`Arquivo ${what} grande demais (máximo ${MAX_CERTIFICATE_BYTES / 1024} KB)`);
}

/** Tamanho máximo do certificado colado como texto (um .pfx em base64 tem poucos KB). */
export const MAX_CERTIFICATE_TEXT = 200 * 1024;
const PEM_PRIVATE_KEY = /-----BEGIN (?:ENCRYPTED |RSA )?PRIVATE KEY-----[\s\S]+?-----END (?:ENCRYPTED |RSA )?PRIVATE KEY-----/;

/**
 * Certificado colado como TEXTO (para quando o seletor de arquivos do aparelho não abre, como no Safari do iPad):
 * - o .pfx em base64 — com ou sem as linhas -----BEGIN/END----- que o `certutil -encode` do Windows acrescenta;
 * - ou o certificado e a chave em PEM, no mesmo texto.
 */
export function certificateFromText(text: string, password: string): CertificateUpload {
  const trimmed = text.trim();
  if (!trimmed) throw new BusinessError("Cole o certificado em texto");
  if (trimmed.length > MAX_CERTIFICATE_TEXT) throw new BusinessError("Texto grande demais para um certificado");
  const key = PEM_PRIVATE_KEY.exec(trimmed)?.[0];
  const certs = trimmed.match(PEM_CERTIFICATE);
  if (key && certs) return { kind: "pem", cert: Buffer.from(certs.join("\n")), key: Buffer.from(key), ...(password ? { password } : {}) };
  const base64 = trimmed
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("-----"))
    .join("")
    .replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/_-]+=*$/.test(base64)) throw new BusinessError("O texto colado não é um certificado em base64 nem em PEM: confira se veio inteiro");
  const data = Buffer.from(base64.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (data.length < 100) throw new BusinessError("O texto colado está incompleto");
  if (isPublicCertificateOnly(data)) throw new BusinessError(PUBLIC_ONLY_MESSAGE);
  if (!password) throw new BusinessError("Informe a senha do certificado");
  return { kind: "pfx", data, password };
}

/** Mensagem para quem envia só a parte pública (.cer/.crt/.pem sem a chave). */
export const PUBLIC_ONLY_MESSAGE =
  "Este arquivo é só a parte pública do certificado (.cer, .crt ou .pem), sem a chave privada. Envie o .pfx (que traz as duas partes, com a senha) ou o par certificado + chave (.key) — ou, na homologação, gere um certificado aqui mesmo.";

/** O arquivo é um certificado X.509 (PEM ou DER) e não um .pfx: só a parte pública. */
export function isPublicCertificateOnly(data: Buffer): boolean {
  try {
    const text = data.toString("utf8");
    if (/-----BEGIN (?:ENCRYPTED |RSA )?PRIVATE KEY-----/.test(text)) return false;
    const pem = text.match(PEM_CERTIFICATE);
    new X509Certificate(pem ? pem[0] : data);
    return true;
  } catch {
    return false;
  }
}

function openPfx(data: Buffer, password: string): { key: KeyObject; certs: X509Certificate[] } {
  assertSize(data, "do certificado");
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(data.toString("binary"))), false, password);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/MAC could not be verified|Invalid password/i.test(message)) throw new BusinessError("Senha do certificado incorreta");
    if (isPublicCertificateOnly(data)) throw new BusinessError(PUBLIC_ONLY_MESSAGE);
    throw new BusinessError("Não foi possível ler o arquivo: envie o certificado .pfx ou .p12 (ou o par .crt e .key)");
  }
  const bags = (type: string) => p12.getBags({ bagType: type })[type] ?? [];
  const keyBags = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)];
  if (keyBags.length === 0) throw new BusinessError("O arquivo não tem a chave privada: exporte o certificado com a chave privada (.pfx)");
  if (keyBags.length > 1) throw new BusinessError("O arquivo tem mais de uma chave privada: exporte só o certificado da integração");
  // O forge só decodifica chaves e certificados RSA: sem `key`/`cert` é outro algoritmo.
  const forgeKey = keyBags[0].key;
  const certBags = bags(forge.pki.oids.certBag);
  if (!forgeKey || certBags.some((b) => !b.cert)) throw new BusinessError("O certificado precisa ter chave RSA");
  if (certBags.length === 0) throw new BusinessError("O arquivo não tem o certificado");
  return {
    key: createPrivateKey(forge.pki.privateKeyToPem(forgeKey)),
    certs: certBags.map((b) => new X509Certificate(forge.pki.certificateToPem(b.cert!))),
  };
}

function openPemPair(cert: Buffer, key: Buffer, password?: string): { key: KeyObject; certs: X509Certificate[] } {
  assertSize(cert, "do certificado");
  assertSize(key, "da chave");
  const text = cert.toString("utf8");
  let certs: X509Certificate[];
  try {
    const blocks = text.match(PEM_CERTIFICATE);
    // Sem bloco PEM: certificado em DER (.cer binário).
    certs = blocks ? blocks.map((b) => new X509Certificate(b)) : [new X509Certificate(cert)];
  } catch {
    throw new BusinessError("Não foi possível ler o certificado (.crt, .cer ou .pem)");
  }
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({ key: key.toString("utf8"), format: "pem", ...(password ? { passphrase: password } : {}) });
  } catch {
    throw new BusinessError(password ? "Não foi possível abrir a chave: confira a senha da chave" : "Não foi possível ler a chave privada (.key em PEM; se ela tiver senha, informe a senha)");
  }
  return { key: privateKey, certs };
}

/** Nome comum (CN) de um DN do Node ("C=BR\nO=…\nCN=…"); sem CN, o DN inteiro em uma linha. */
function commonName(dn: string): string {
  const match = /(?:^|\n)CN=([^\n]+)/.exec(dn);
  return (match?.[1] ?? dn.replace(/\n/g, ", ")).trim();
}

function parseCertDate(value: string, what: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new BusinessError(`Não foi possível ler a data de ${what} do certificado`);
  return date;
}

function check(key: KeyObject, certs: X509Certificate[], sourceFormat: SourceFormat, now: Date): ParsedCertificate {
  if (key.asymmetricKeyType !== "rsa") throw new BusinessError("O certificado precisa ter chave RSA");
  const keyBits = key.asymmetricKeyDetails?.modulusLength ?? 0;
  if (keyBits < MIN_RSA_BITS) throw new BusinessError(`Chave de ${keyBits} bits: o mínimo é ${MIN_RSA_BITS}`);
  const leafIndex = certs.findIndex((c) => c.checkPrivateKey(key));
  if (leafIndex < 0) throw new BusinessError("A chave privada não corresponde ao certificado");
  const leaf = certs[leafIndex];
  const chain = certs.filter((_, i) => i !== leafIndex);
  const validFrom = parseCertDate(leaf.validFrom, "início");
  const validTo = parseCertDate(leaf.validTo, "vencimento");
  if (validTo.getTime() <= now.getTime()) throw new BusinessError(`Certificado vencido em ${validTo.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`);
  if (validFrom.getTime() > now.getTime()) throw new BusinessError(`O certificado só vale a partir de ${validFrom.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`);

  const material: CertificateMaterial = {
    key: key.export({ type: "pkcs8", format: "pem" }).toString(),
    cert: leaf.toString(),
    chain: chain.map((c) => c.toString()),
  };
  // Prova final: o TLS do Node aceita o par como a chamada ao banco vai montá-lo.
  try {
    createSecureContext({ key: material.key, cert: [material.cert, ...material.chain].join("\n") });
  } catch {
    throw new BusinessError("O par chave e certificado não foi aceito pelo TLS");
  }

  const subject = commonName(leaf.subject);
  return {
    material,
    info: {
      subject,
      issuer: commonName(leaf.issuer),
      ...(cnpjFromCommonName(subject) ? { cnpj: cnpjFromCommonName(subject) } : {}),
      serialNumber: leaf.serialNumber,
      fingerprint256: leaf.fingerprint256,
      validFrom: validFrom.toISOString(),
      validTo: validTo.toISOString(),
      keyBits,
      // Autoassinado = emissor igual ao titular e assinado pela própria chave (checkIssued exigiria keyCertSign).
      selfSigned: leaf.subject === leaf.issuer && leaf.verify(leaf.publicKey),
      icpBrasil: /(?:^|\n)O=ICP-Brasil(?:\n|$)/.test(leaf.issuer),
      sourceFormat,
    },
  };
}

/** Opções de TLS para a chamada ao banco (parte 2): chave + certificado com a cadeia. */
export function mtlsOptions(material: CertificateMaterial): { key: string; cert: string } {
  return { key: material.key, cert: [material.cert, ...material.chain].join("\n") };
}

export interface SelfSignedInput {
  /** Nome comum já no padrão "RAZÃO SOCIAL:CNPJ". */
  commonName: string;
  organization: string;
  /** Meses de validade (o Bradesco aceita de 2 meses a 3 anos). */
  months: number;
  now?: Date;
  /** Só para os testes: os 16 bytes do número de série (padrão: aleatórios). */
  serialBytes?: Buffer;
}

/**
 * Número de série em hex: 16 bytes, positivo e sem zero à esquerda, ou seja, o INTEGER mínimo do DER, o único que o
 * OpenSSL aceita. Antes o hex ganhava um "0" na frente: com o 1º byte aleatório 0x00 (1 vez em 256) o DER saía com zero
 * sobrando e o certificado gerado ficava ilegível ("illegal padding").
 */
export function certificateSerialHex(bytes: Buffer = randomBytes(16)): string {
  if (bytes.length !== 16) throw new Error("O número de série precisa de 16 bytes");
  const serial = Buffer.from(bytes);
  serial[0] = serial[0] & 0x7f || 0x01;
  return serial.toString("hex");
}

/**
 * Certificado autoassinado para a HOMOLOGAÇÃO do Bradesco (o manual aceita "A1 auto assinado" com razão social + CNPJ
 * no CN): RSA 2048 gerado no servidor, uso de cliente TLS. A chave nunca sai do servidor: quem opera baixa só a parte
 * pública para gerar a credencial no portal do banco. Produção exige certificado de autoridade certificadora.
 */
export function generateSelfSignedCertificate(input: SelfSignedInput): { cert: string; key: string } {
  const now = input.now ?? new Date();
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: MIN_RSA_BITS });
  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const key = forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = certificateSerialHex(input.serialBytes);
  cert.validity.notBefore = new Date(now.getTime() - 5 * 60_000);
  const notAfter = new Date(now.getTime());
  notAfter.setUTCMonth(notAfter.getUTCMonth() + input.months);
  cert.validity.notAfter = notAfter;
  // UTF8String explícito (o padrão do forge é PrintableString, que não admite acento nem "&") e texto sem acento.
  // `valueTagClass` é, em tempo de execução, o tipo ASN.1 do valor (o @types/node-forge o declara como Class).
  const utf8 = (value: string) => ({ value: forge.util.encodeUtf8(value), valueTagClass: forge.asn1.Type.UTF8 as unknown as forge.asn1.Class });
  const attrs = [
    { name: "countryName", value: "BR" },
    { name: "organizationName", ...utf8(foldToAscii(input.organization).slice(0, 64)) },
    { name: "commonName", ...utf8(foldToAscii(input.commonName).slice(0, 64)) },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", critical: true, digitalSignature: true, keyEncipherment: true },
    { name: "extKeyUsage", clientAuth: true },
    { name: "subjectKeyIdentifier" },
  ]);
  cert.sign(key, forge.md.sha256.create());
  return { cert: forge.pki.certificateToPem(cert), key: keyPem };
}
