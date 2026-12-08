/** Limpeza das demos contra um Postgres real: empresa com gente de verdade nunca sai. */
import "dotenv/config";
import { eq, inArray } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarConexao } from "@/db";
import { empresaUsuarios, empresas, usuarios } from "@/db/schema";
import { DOMINIO_DEMO, empresaSoDeVisitantes, ehDemo } from "@/lib/contas-demo";
import { apagarDemosVencidas } from "@/lib/servidor/contas-demo";
import { DEMONSTRACOES, EMAIL_DEMONSTRACAO, apagarDemonstracao } from "@/lib/servidor/demonstracao";

const url = process.env.TEST_DATABASE_URL;
const { db, cliente } = criarConexao(url ?? "postgres://invalido");

const empresa = (nome: string) => ({ nome, atividade: "servicos" as const, regime: "simples" as const, anexoServicos: "III" as const });
const ontem = new Date(Date.now() - 30 * 60 * 60 * 1000);

async function conta(email: string, criadoEm = new Date()) {
  const [u] = await db.insert(usuarios).values({ nome: email, email, senhaHash: "x", criadoEm }).returning({ id: usuarios.id });
  return u.id;
}
async function nova(nome: string, membros: [string, "dono" | "colaborador" | "contador"][]) {
  const [e] = await db.insert(empresas).values(empresa(nome)).returning({ id: empresas.id });
  if (membros.length) await db.insert(empresaUsuarios).values(membros.map(([usuarioId, papel]) => ({ empresaId: e.id, usuarioId, papel })));
  return e.id;
}
const existe = async (id: string) => (await db.select({ id: empresas.id }).from(empresas).where(eq(empresas.id, id))).length === 1;

beforeAll(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL");
  await cliente.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(db, { migrationsFolder: "./drizzle" });
});
afterAll(() => cliente.end());

describe("regras puras", () => {
  it("reconhece o visitante sem ligar para maiúsculas e espaços", () => {
    expect(ehDemo(`visitante-abc@${DOMINIO_DEMO}`)).toBe(true);
    expect(ehDemo(` Visitante@DEMO.PAINEL.INVALID `)).toBe(true);
    expect(ehDemo("dono@padaria.com.br")).toBe(false);
    expect(ehDemo(`dono@${DOMINIO_DEMO}.com`)).toBe(false);
  });
  it("só é demo se todos os membros forem visitantes", () => {
    expect(empresaSoDeVisitantes([`a@${DOMINIO_DEMO}`])).toBe(true);
    expect(empresaSoDeVisitantes([`a@${DOMINIO_DEMO}`, "dono@loja.com"])).toBe(false);
    expect(empresaSoDeVisitantes([])).toBe(false);
  });
});

describe("apagarDemosVencidas", () => {
  it("apaga a demo velha, deixa a nova e nunca apaga empresa com gente de verdade", async () => {
    const velho = await conta(`velho@${DOMINIO_DEMO}`, ontem);
    const novo = await conta(`novo@${DOMINIO_DEMO}`);
    const dono = await conta("dono@real.com.br", ontem);
    const intruso = await conta(`intruso@${DOMINIO_DEMO}`, ontem);

    const demoVelha = await nova("Exemplo velho", [[velho, "dono"]]);
    const demoNova = await nova("Exemplo novo", [[novo, "dono"]]);
    const real = await nova("Empresa real", [[dono, "dono"], [intruso, "colaborador"]]);
    const realSemVisitante = await nova("Outra real", [[dono, "dono"]]);

    expect(await apagarDemosVencidas(db, 24)).toEqual({ empresas: 1, contas: 2 });
    expect(await existe(demoVelha)).toBe(false);
    expect(await existe(demoNova)).toBe(true);
    expect(await existe(real)).toBe(true);
    expect(await existe(realSemVisitante)).toBe(true);
    // O visitante saiu da empresa real; o dono continua.
    const membros = await db.select({ u: empresaUsuarios.usuarioId }).from(empresaUsuarios).where(eq(empresaUsuarios.empresaId, real));
    expect(membros.map((m) => m.u)).toEqual([dono]);
    // Conta de verdade, mesmo antiga, nunca é apagada.
    expect(await db.select({ id: usuarios.id }).from(usuarios).where(inArray(usuarios.id, [dono, novo]))).toHaveLength(2);
  });
});

describe("apagarDemonstracao", () => {
  it("apaga só a demonstração da conta de demonstração, não o cliente real com o mesmo nome", async () => {
    const nome = DEMONSTRACOES.carros.empresa.nome;
    const contaDemo = await conta(EMAIL_DEMONSTRACAO);
    const clienteReal = await conta("dono@avenida.com.br");
    const demo = await nova(nome, [[contaDemo, "dono"]]);
    const real = await nova(nome, [[clienteReal, "dono"]]);
    const demoComCliente = await nova(nome, [[contaDemo, "dono"], [clienteReal, "colaborador"]]);

    await apagarDemonstracao(db, "carros");
    expect(await existe(demo)).toBe(false);
    expect(await existe(real)).toBe(true);
    expect(await existe(demoComCliente)).toBe(true);
  });
});
