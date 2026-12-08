import "server-only";
import { headers } from "next/headers";
import { obterDb } from "@/db";
import { consumirLimite } from "@/lib/servidor/limites";

/**
 * Freios contra abuso no app (login, cadastro, troca de senha, eventos do site). A contagem fica no
 * banco (limites_uso): vale entre todos os servidores da Vercel. Fica fora de src/lib para não ser
 * copiado para o painel, que tem o próprio src/servidor/freio.ts.
 */

/** IP de quem chamou. Na Vercel, x-vercel-forwarded-for é o IP que a própria Vercel viu (não dá para falsificar de fora). */
export async function ipDaRequisicao(req?: Request) {
  const h = req?.headers ?? (await headers());
  return h.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || h.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/** true = pode seguir. Se o banco falhar, deixa passar (o freio não pode derrubar o login). */
export async function freio(chave: string, max: number, janelaSegundos: number) {
  try {
    return await consumirLimite(obterDb(), chave, max, janelaSegundos);
  } catch (e) {
    console.error("freio: falha ao contar", chave, e);
    return true;
  }
}

/** Freio por IP: `nome` separa os contadores. Sem IP conhecido (máquina local), não freia. */
export async function freioPorIp(nome: string, max: number, janelaSegundos: number, req?: Request) {
  const ip = await ipDaRequisicao(req);
  if (ip === "local") return true;
  return freio(`${nome}:ip:${ip}`, max, janelaSegundos);
}
