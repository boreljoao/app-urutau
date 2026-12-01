import { createHash, randomBytes } from "node:crypto";

/**
 * Núcleo puro do token de recuperação de senha (sem banco nem rede). "Recuperação de senha" é
 * coisa diferente de "recuperar clientes" (lib/recuperacao.ts) — por isso o sufixo -senha.
 * O token cru vai no link do e-mail; no banco guardamos só o hash, nunca o cru.
 */

/** Quanto tempo o link do e-mail vale: 1 hora. */
export const VALIDADE_TOKEN_SENHA_MS = 60 * 60 * 1000;

/** sha-256 (hex) do token cru. Determinístico: é assim que achamos a linha no banco. */
export function hashTokenSenha(cru: string): string {
  return createHash("sha256").update(cru).digest("hex");
}

/** Um token novo: `cru` (64 hex = 32 bytes) vai no link; `hash` é o que fica no banco. */
export function gerarTokenSenha(): { cru: string; hash: string } {
  const cru = randomBytes(32).toString("hex");
  return { cru, hash: hashTokenSenha(cru) };
}
