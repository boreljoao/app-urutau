import { and, desc, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { BancoDeDados } from "@/db";
import { errosApp } from "@/db/schema";
import type { ErroParaGravar } from "@/lib/erros";

/** Grava (ou soma na linha do mesmo erro). Um erro resolvido que volta reabre. */
export async function registrarErro(db: BancoDeDados, e: ErroParaGravar) {
  await db
    .insert(errosApp)
    .values(e)
    .onConflictDoUpdate({
      target: errosApp.assinatura,
      set: {
        ocorrencias: sql`${errosApp.ocorrencias} + 1`,
        ultimaEm: sql`now()`,
        resolvidoEm: null,
        mensagem: e.mensagem,
        digest: e.digest,
        pilha: e.pilha,
      },
    });
}

/** Os abertos primeiro, do mais recente para o mais antigo. */
export async function listarErros(db: BancoDeDados, limite = 100) {
  return db
    .select()
    .from(errosApp)
    .orderBy(sql`${errosApp.resolvidoEm} is not null`, desc(errosApp.ultimaEm))
    .limit(limite);
}

export async function contarErrosAbertos(db: BancoDeDados, desde?: Date) {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(errosApp)
    .where(and(isNull(errosApp.resolvidoEm), desde ? sql`${errosApp.ultimaEm} >= ${desde}` : undefined));
  return n;
}

export async function marcarErroResolvido(db: BancoDeDados, id: string) {
  await db.update(errosApp).set({ resolvidoEm: new Date() }).where(eq(errosApp.id, id));
}

/** Rotina diária: tira os resolvidos há mais de 7 dias e os parados há mais de `dias`. */
export async function apagarErrosAntigos(db: BancoDeDados, dias = 30) {
  const apagados = await db
    .delete(errosApp)
    .where(
      or(
        and(isNotNull(errosApp.resolvidoEm), lt(errosApp.resolvidoEm, sql`now() - interval '7 days'`)),
        lt(errosApp.ultimaEm, sql`now() - make_interval(days => ${dias})`),
      ),
    )
    .returning({ id: errosApp.id });
  return apagados.length;
}
