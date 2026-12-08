/** erros_app contra um Postgres real: agrupa, reabre e limpa. */
import "dotenv/config";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarConexao } from "@/db";
import { errosApp } from "@/db/schema";
import { montarErro } from "@/lib/erros";
import { apagarErrosAntigos, contarErrosAbertos, listarErros, marcarErroResolvido, registrarErro } from "@/lib/servidor/erros";

const url = process.env.TEST_DATABASE_URL;
const { db, cliente } = criarConexao(url ?? "postgres://invalido");

beforeAll(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL");
  await cliente.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(db, { migrationsFolder: "./drizzle" });
});
afterAll(() => cliente.end());

describe("registrarErro", () => {
  it("soma as ocorrências do mesmo erro e reabre o resolvido", async () => {
    const e = montarErro("painel", new Error("Banco fora"), "GET", { routePath: "/[empresaId]" })!;
    await registrarErro(db, e);
    await registrarErro(db, e);
    let [linha] = await listarErros(db);
    expect(linha.ocorrencias).toBe(2);
    await marcarErroResolvido(db, linha.id);
    expect(await contarErrosAbertos(db)).toBe(0);
    await registrarErro(db, e);
    [linha] = await listarErros(db);
    expect(linha).toMatchObject({ ocorrencias: 3, resolvidoEm: null });
  });

  it("a limpeza tira os parados há 30 dias e os resolvidos há uma semana", async () => {
    const velho = montarErro("app", new Error("Velho"), "GET", { routePath: "/a" })!;
    const resolvido = montarErro("app", new Error("Resolvido"), "GET", { routePath: "/b" })!;
    await registrarErro(db, velho);
    await registrarErro(db, resolvido);
    await db.update(errosApp).set({ ultimaEm: sql`now() - interval '31 days'` }).where(eq(errosApp.assinatura, velho.assinatura));
    await db.update(errosApp).set({ resolvidoEm: sql`now() - interval '8 days'` }).where(eq(errosApp.assinatura, resolvido.assinatura));
    expect(await apagarErrosAntigos(db)).toBe(2);
    expect((await listarErros(db)).map((l) => l.mensagem)).toEqual(["Banco fora"]);
  });
});
