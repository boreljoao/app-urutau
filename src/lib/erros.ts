/**
 * Monta o registro de um erro do servidor para a tabela erros_app, sem banco.
 * Regras: nada do pedido além do método e do padrão da rota; mensagem e pilha cortadas;
 * e-mails e números longos (telefone, CPF, cartão) mascarados; redirect e 404 do Next não contam.
 */

export interface ContextoErro {
  /** Padrão do arquivo da rota, ex.: /[empresaId]/vendas. */
  routePath?: string;
  routeType?: string;
}

export interface ErroParaGravar {
  app: string;
  assinatura: string;
  mensagem: string;
  digest: string | null;
  rota: string | null;
  metodo: string | null;
  tipo: string | null;
  pilha: string | null;
}

const MAX_MENSAGEM = 500;
const MAX_PILHA = 4000;

/** Erros que o Next usa para controlar a navegação (redirect, notFound…): não são falhas. */
export function ehControleDoNext(err: unknown): boolean {
  const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest) : "";
  return digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR_FALLBACK") || digest === "NEXT_NOT_FOUND" || digest === "DYNAMIC_SERVER_USAGE";
}

export function mascarar(texto: string): string {
  return texto
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[e-mail]")
    .replace(/\b(postgres(ql)?|https?):\/\/[^\s"']+/gi, "[endereço]")
    .replace(/\d[\d.\-/ ]{8,}\d/g, "[número]");
}

/** Hash curto e estável (FNV-1a), sem depender de node:crypto (o arquivo também roda no Edge). */
export function hashCurto(texto: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function montarErro(app: string, err: unknown, metodo: string | null, contexto: ContextoErro): ErroParaGravar | null {
  if (ehControleDoNext(err)) return null;
  const e = err instanceof Error ? err : null;
  const bruta = e ? `${e.name && e.name !== "Error" ? `${e.name}: ` : ""}${e.message}` : String(err);
  const mensagem = mascarar(bruta || "Erro sem mensagem").slice(0, MAX_MENSAGEM);
  const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest).slice(0, 100) : null;
  const rota = contexto.routePath?.slice(0, 200) ?? null;
  const tipo = contexto.routeType ?? null;
  const pilha = e?.stack ? mascarar(e.stack).slice(0, MAX_PILHA) : null;
  // Mesmo erro na mesma tela = mesma linha. Números no meio da mensagem (ids, contagens) não separam.
  const assinatura = `${app}:${hashCurto(`${rota}|${tipo}|${mensagem.replace(/\d+/g, "#")}`)}`;
  return { app, assinatura, mensagem, digest, rota, metodo: metodo?.slice(0, 10) ?? null, tipo, pilha };
}
