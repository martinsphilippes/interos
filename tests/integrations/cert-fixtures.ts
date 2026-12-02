/**
 * Certificados de teste gerados na hora (nenhuma chave fica no repositório): par RSA pelo Node, certificado X.509 e
 * PKCS#12 pelo node-forge, e — quando o `openssl` da máquina existe — um .pfx antigo (RC2-40), o formato que o
 * Node 22 recusa e que muitos e-CNPJ A1 ainda usam.
 */
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import forge from "node-forge";

const DAY = 86_400_000;

export interface TestCert {
  key: forge.pki.rsa.PrivateKey;
  /** Chave privada em PEM (PKCS#8). */
  keyPem: string;
  cert: forge.pki.Certificate;
  certPem: string;
}

export interface CertOptions {
  cn: string;
  organization?: string;
  bits?: number;
  notBefore?: Date;
  notAfter?: Date;
  /** Assina com esta AC (sem ela, autoassinado). */
  issuer?: TestCert;
  /** Certificado de AC (pode assinar outros). Padrão: só para o autoassinado. */
  ca?: boolean;
  /** Nomes do servidor (subjectAltName), para um servidor TLS de teste. */
  altNames?: { dns?: string[]; ips?: string[] };
}

export function makeCert(opts: CertOptions): TestCert {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: opts.bits ?? 2048 });
  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const key = forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = `01${randomBytes(8).toString("hex")}`;
  cert.validity.notBefore = opts.notBefore ?? new Date(Date.now() - DAY);
  cert.validity.notAfter = opts.notAfter ?? new Date(Date.now() + 365 * DAY);
  const attrs = [{ name: "countryName", value: "BR" }, ...(opts.organization ? [{ name: "organizationName", value: opts.organization }] : []), { name: "commonName", value: opts.cn }];
  cert.setSubject(attrs);
  cert.setIssuer(opts.issuer ? opts.issuer.cert.subject.attributes : attrs);
  const extensions: Record<string, unknown>[] = [];
  if (opts.ca ?? !opts.issuer) extensions.push({ name: "basicConstraints", cA: true });
  if (opts.altNames) extensions.push({ name: "subjectAltName", altNames: [...(opts.altNames.dns ?? []).map((value) => ({ type: 2, value })), ...(opts.altNames.ips ?? []).map((ip) => ({ type: 7, ip }))] });
  if (extensions.length) cert.setExtensions(extensions);
  cert.sign(opts.issuer?.key ?? key, forge.md.sha256.create());
  return { key, keyPem, cert, certPem: forge.pki.certificateToPem(cert) };
}

/** .pfx moderno (3DES ou AES) pelo node-forge; `key: null` gera um arquivo só com certificados. */
export function makePfx(key: forge.pki.rsa.PrivateKey | null, certs: forge.pki.Certificate[], password: string, algorithm: "3des" | "aes256" = "3des"): Buffer {
  const asn1 = forge.pkcs12.toPkcs12Asn1(key, certs, password, { algorithm });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), "binary");
}

/** .pfx antigo (RC2-40 + 3DES) pelo openssl da máquina; null se o openssl não existe ou não gera o formato. */
export function makeLegacyPfx(cert: TestCert, password: string): Buffer | null {
  let dir: string | undefined;
  try {
    const version = execFileSync("openssl", ["version"], { encoding: "utf8" });
    dir = mkdtempSync(join(tmpdir(), "interos-pfx-"));
    writeFileSync(join(dir, "k.pem"), cert.keyPem);
    writeFileSync(join(dir, "c.pem"), cert.certPem);
    const legacy = /^OpenSSL 3/.test(version) ? ["-legacy"] : [];
    execFileSync("openssl", ["pkcs12", "-export", ...legacy, "-inkey", join(dir, "k.pem"), "-in", join(dir, "c.pem"), "-out", join(dir, "t.pfx"), "-passout", `pass:${password}`], { stdio: "ignore" });
    return readFileSync(join(dir, "t.pfx"));
  } catch {
    return null;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}
