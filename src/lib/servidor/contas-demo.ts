import "server-only";
import { and, eq, inArray, like, lt, notInArray, notLike, sql } from "drizzle-orm";
import type { BancoDeDados } from "@/db";
import { empresaUsuarios, empresas, usuarios } from "@/db/schema";
import { DOMINIO_DEMO } from "@/lib/contas-demo";

/**
 * Apaga as demonstrações vencidas: as contas de visitante criadas há mais de `horas` e as empresas
 * delas. Uma empresa só sai se TODOS os membros forem visitantes; se alguém de verdade estiver nela
 * (por engano ou não), a empresa fica e só a conta do visitante é apagada.
 *
 * Quem chama decide se pode rodar (no painel, só com PAINEL_MODO=demo). Devolve quantas saíram.
 */
export async function apagarDemosVencidas(db: BancoDeDados, horas: number): Promise<{ empresas: number; contas: number }> {
  const emailDemo = `%@${DOMINIO_DEMO}`;
  return db.transaction(async (tx) => {
    const velhas = tx
      .select({ id: usuarios.id })
      .from(usuarios)
      .where(and(like(usuarios.email, emailDemo), lt(usuarios.criadoEm, sql`now() - make_interval(hours => ${horas})`)));
    const comGenteDeVerdade = tx
      .select({ id: empresaUsuarios.empresaId })
      .from(empresaUsuarios)
      .innerJoin(usuarios, eq(usuarios.id, empresaUsuarios.usuarioId))
      .where(notLike(usuarios.email, emailDemo));
    const apagadas = await tx
      .delete(empresas)
      .where(
        and(
          inArray(empresas.id, tx.select({ id: empresaUsuarios.empresaId }).from(empresaUsuarios).where(inArray(empresaUsuarios.usuarioId, velhas))),
          notInArray(empresas.id, comGenteDeVerdade),
        ),
      )
      .returning({ id: empresas.id });
    const contas = await tx.delete(usuarios).where(inArray(usuarios.id, velhas)).returning({ id: usuarios.id });
    return { empresas: apagadas.length, contas: contas.length };
  });
}
