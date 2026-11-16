/** Recuperar clientes contra um Postgres real: quem entra na lista, contato, resultado e "não contatar". */
import "dotenv/config";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarConexao } from "@/db";
import { criarPadroesDaEmpresa } from "@/db/padroes";
import { agendamentos, clientes, contatosClientes, empresas, fontesReceita, usuarios, vendas } from "@/db/schema";
import { hoje, somarDias } from "@/lib/datas";
import { ErroRecuperacao, contatosRecentes, listaParaChamar, marcarResultado, naoContatar, registrarContato, resumoRecuperacao } from "@/lib/servidor/recuperacao";

const url = process.env.TEST_DATABASE_URL;
const { db, cliente } = criarConexao(url ?? "postgres://invalido");
const HOJE = hoje();

let empresa: typeof empresas.$inferSelect;
let outra: typeof empresas.$inferSelect;
let eu: { id: string };
let fonteId: string;
const ids: Record<string, string> = {};

const vender = (clienteId: string | null, atras: number, valor = 10_000, empresaId = empresa.id, fonte = fonteId) =>
  db
    .insert(vendas)
    .values({ empresaId, data: somarDias(HOJE, -atras), valorCentavos: valor, fonteReceitaId: fonte, formaPagamento: "pix", status: "recebido", dataRecebimento: somarDias(HOJE, -atras), clienteId })
    .returning()
    .then((r) => r[0]);

beforeAll(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL");
  await cliente.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(db, { migrationsFolder: "./drizzle" });
  [empresa, outra] = await db
    .insert(empresas)
    .values([
      { nome: "Loja Tauá", atividade: "comercio", regime: "simples", anexoComercio: "I", perfil: "varejo" },
      { nome: "Outra", atividade: "comercio", regime: "simples", anexoComercio: "I", perfil: "varejo" },
    ])
    .returning();
  await db.transaction((tx) => criarPadroesDaEmpresa(tx, empresa.id, empresa.atividade, "varejo"));
  [eu] = await db.insert(usuarios).values({ nome: "Joana", email: "joana@rec.dev", senhaHash: "x" }).returning({ id: usuarios.id });
  [{ id: fonteId }] = await db.select({ id: fontesReceita.id }).from(fontesReceita).where(eq(fontesReceita.empresaId, empresa.id)).limit(1);
  const cs = await db
    .insert(clientes)
    .values([
      { empresaId: empresa.id, nome: "Fiel Parou", telefone: "5521900000101" },
      { empresaId: empresa.id, nome: "Em Dia", telefone: "5521900000102" },
      { empresaId: empresa.id, nome: "Sem Telefone" },
      { empresaId: empresa.id, nome: "Tem Horario", telefone: "5521900000104" },
      { empresaId: empresa.id, nome: "Uma Vez", telefone: "5521900000105" },
    ])
    .returning();
  [ids.fiel, ids.emDia, ids.semTel, ids.horario, ids.umaVez] = cs.map((c) => c.id);
  for (const atras of [60, 90, 120, 150, 180]) await vender(ids.fiel, atras, 20_000);
  for (const atras of [5, 35, 65, 95]) await vender(ids.emDia, atras);
  for (const atras of [70, 100, 130]) await vender(ids.semTel, atras);
  for (const atras of [70, 100, 130]) await vender(ids.horario, atras);
  await db.insert(agendamentos).values({ empresaId: empresa.id, clienteId: ids.horario, data: somarDias(HOJE, 2), hora: "10:00", nome: "Tem Horario" });
  await vender(ids.umaVez, 80, 5_000);
});

afterAll(async () => {
  await cliente.end();
});

describe("lista", () => {
  it("só quem parou de comprar, com telefone e sem horário marcado; o frequente primeiro", async () => {
    const lista = await listaParaChamar(db, empresa, HOJE, "Joana");
    expect(lista.map((c) => c.nome)).toEqual(["Fiel Parou", "Uma Vez"]);
    expect(lista[0]).toMatchObject({ motivo: "ritmo", ritmoDias: 30, diasDesde: 60 });
    expect(lista[0].mensagem).toContain("Oi, Fiel! Aqui é Joana, da Loja Tauá.");
    expect(lista[0].whatsapp).toMatch(/^https:\/\/wa\.me\/5521900000101\?text=/);
  });
});

describe("contato e resultado", () => {
  it("registrar duas vezes no intervalo conta uma; a pessoa sai da lista", async () => {
    const a = await registrarContato(db, empresa.id, eu.id, { clienteId: ids.fiel, motivo: "ritmo", porque: "x", mensagem: "Oi" });
    const b = await registrarContato(db, empresa.id, eu.id, { clienteId: ids.fiel, motivo: "ritmo", porque: "x", mensagem: "Oi" });
    expect(a).toBe(b);
    ids.contato = a;
    expect((await listaParaChamar(db, empresa, HOJE)).map((c) => c.nome)).toEqual(["Uma Vez"]);
  });

  it("comprou exige a venda certa: da mesma pessoa, depois do contato, uma vez só", async () => {
    await expect(marcarResultado(db, empresa.id, eu.id, ids.contato, "comprou")).rejects.toThrow(ErroRecuperacao);
    const antiga = await vender(ids.fiel, 61);
    await expect(marcarResultado(db, empresa.id, eu.id, ids.contato, "comprou", antiga.id)).rejects.toThrow("antes do contato");
    const deOutro = await vender(ids.emDia, 0);
    await expect(marcarResultado(db, empresa.id, eu.id, ids.contato, "comprou", deOutro.id)).rejects.toThrow("não é desta pessoa");
    const nova = await vender(ids.fiel, 0, 25_000);
    const recentes = await contatosRecentes(db, empresa.id, HOJE);
    expect(recentes[0].vendasParaLigar.map((v) => v.id)).toEqual([nova.id]);
    await marcarResultado(db, empresa.id, eu.id, ids.contato, "comprou", nova.id);
    const r = await resumoRecuperacao(db, empresa.id, somarDias(HOJE, -30));
    expect(r).toMatchObject({ enviados: 1, responderam: 1, compraram: 1, vendido: 25_000 });
  });

  it("outra empresa não usa o contato nem a venda daqui", async () => {
    await expect(marcarResultado(db, outra.id, eu.id, ids.contato, "respondeu")).rejects.toThrow("não encontrado");
    await expect(registrarContato(db, outra.id, eu.id, { clienteId: ids.umaVez, motivo: "sumiu", porque: "", mensagem: "" })).rejects.toThrow("não encontrado");
  });

  it("não contatar: sai da lista, contato aberto vira sem interesse e novo contato é recusado", async () => {
    const id = await registrarContato(db, empresa.id, eu.id, { clienteId: ids.umaVez, motivo: "sumiu", porque: "", mensagem: "" });
    await naoContatar(db, empresa.id, eu.id, ids.umaVez);
    const [c] = await db.select().from(contatosClientes).where(eq(contatosClientes.id, id));
    expect(c.resultado).toBe("sem_interesse");
    expect(await listaParaChamar(db, empresa, HOJE)).toEqual([]);
    await db.delete(contatosClientes).where(eq(contatosClientes.id, id));
    await expect(registrarContato(db, empresa.id, eu.id, { clienteId: ids.umaVez, motivo: "sumiu", porque: "", mensagem: "" })).rejects.toThrow("pediu para não receber");
  });
});
