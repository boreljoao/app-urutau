/** Solicitações contra um Postgres real: isolamento entre empresas, notas internas, status e novidades. */
import "dotenv/config";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarConexao } from "@/db";
import { anexosSolicitacao, clientesUrutau, empresas, mensagensSolicitacao, solicitacoes, usuarios } from "@/db/schema";
import {
  contarNovidadesDaEquipe,
  contarNovidadesDoCliente,
  criarSolicitacao,
  listarDaEmpresa,
  listarParaEquipe,
  marcarVistaPelaEquipe,
  marcarVistaPeloCliente,
  mudarStatus,
  obterAnexo,
  obterParaCliente,
  obterParaEquipe,
  organizar,
  responderComoCliente,
  responderComoEquipe,
  resumoParaEquipe,
} from "@/lib/servidor/solicitacoes";

const url = process.env.TEST_DATABASE_URL;
const { db, cliente } = criarConexao(url ?? "postgres://invalido");
const ids: Record<string, string> = {};
const empresa = (nome: string) => ({ nome, atividade: "servicos" as const, regime: "simples" as const });
const anexo = (empresaId: string, nome: string) => ({
  url: `https://x.public.blob.vercel-storage.com/solicitacoes/${empresaId}/${nome}`,
  caminho: `solicitacoes/${empresaId}/${nome}`,
  nome,
  tipo: "image/png",
  tamanho: 1000,
});

beforeAll(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL");
  await cliente.unsafe("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(db, { migrationsFolder: "./drizzle" });
  const [padaria, oficina] = await db.insert(empresas).values([empresa("Padaria Sol"), empresa("Oficina Lua")]).returning({ id: empresas.id });
  const [dona, mecanico, ana, joao] = await db
    .insert(usuarios)
    .values([
      { nome: "Dona Padaria", email: "dona@padaria.dev", senhaHash: "x" },
      { nome: "Mecânico", email: "mec@oficina.dev", senhaHash: "x" },
      { nome: "Ana Urutau", email: "ana@urutau.dev", senhaHash: "x", superadmin: true },
      { nome: "João Cliente", email: "joao@cliente.dev", senhaHash: "x" },
    ])
    .returning({ id: usuarios.id });
  await db.insert(clientesUrutau).values({ nome: "Padaria Sol (contrato)", empresaId: padaria.id });
  Object.assign(ids, { padaria: padaria.id, oficina: oficina.id, dona: dona.id, mecanico: mecanico.id, ana: ana.id, joao: joao.id });
});
afterAll(() => cliente.end());

describe("cliente pede e acompanha", () => {
  it("cria com anexo e numera", async () => {
    const s = await criarSolicitacao(db, {
      empresaId: ids.padaria,
      usuarioId: ids.dona,
      tipo: "aba",
      titulo: "Aba de encomendas",
      descricao: "Queria ver as encomendas da semana.",
      anexos: [anexo(ids.padaria, "rascunho.png")],
    });
    const s2 = await criarSolicitacao(db, { empresaId: ids.oficina, usuarioId: ids.mecanico, tipo: "problema", titulo: "Caixa não fecha", descricao: "O caixa não bate desde ontem.", anexos: [] });
    expect(s2.numero).toBe(s.numero + 1);
    ids.pedido = s.id;
    ids.pedidoOficina = s2.id;
    // Pedido de aba não muda nada no sistema: só existe como pedido.
    const [linha] = await db.select().from(solicitacoes).where(eq(solicitacoes.id, s.id));
    expect(linha).toMatchObject({ status: "nova", tipo: "aba", vistaPelaEquipeEm: null });
  });

  it("cada empresa só vê os próprios pedidos", async () => {
    expect((await listarDaEmpresa(db, ids.padaria)).map((s) => s.titulo)).toEqual(["Aba de encomendas"]);
    expect(await obterParaCliente(db, ids.oficina, ids.pedido)).toBeNull();
    await expect(responderComoCliente(db, { empresaId: ids.oficina, id: ids.pedido, usuarioId: ids.mecanico, texto: "oi", anexos: [] })).rejects.toThrow("não encontrada");
  });

  it("o banco recusa mensagem ou anexo ligando empresas diferentes", async () => {
    await expect(
      db.insert(mensagensSolicitacao).values({ empresaId: ids.oficina, solicitacaoId: ids.pedido, autor: "cliente", texto: "intruso" }),
    ).rejects.toThrow();
    await expect(
      db.insert(anexosSolicitacao).values({ empresaId: ids.oficina, solicitacaoId: ids.pedido, nome: "a", tipo: "image/png", tamanho: 1, url: "u", caminho: "c" }),
    ).rejects.toThrow();
  });
});

describe("equipe avalia e conversa", () => {
  it("aparece como novidade na Central até alguém abrir", async () => {
    expect(await contarNovidadesDaEquipe(db)).toBe(2);
    const lista = await listarParaEquipe(db);
    expect(lista.find((s) => s.id === ids.pedido)).toMatchObject({ empresa: "Padaria Sol", nova: true });
    const ficha = await obterParaEquipe(db, ids.pedido);
    expect(ficha?.clienteCentral?.nome).toBe("Padaria Sol (contrato)");
    expect(ficha?.anexos).toHaveLength(1);
    await marcarVistaPelaEquipe(db, ids.pedido);
    expect(await contarNovidadesDaEquipe(db)).toBe(1);
  });

  it("nota interna não chega ao cliente; pergunta muda o status e vira novidade para ele", async () => {
    await responderComoEquipe(db, { id: ids.pedido, usuarioId: ids.ana, texto: "Dá para fazer com o estoque.", interna: true, pedirResposta: false });
    expect(await contarNovidadesDoCliente(db, ids.padaria)).toBe(0);
    let visto = await obterParaCliente(db, ids.padaria, ids.pedido);
    expect(visto?.mensagens.map((m) => m.texto)).not.toContain("Dá para fazer com o estoque.");
    expect(visto?.status).toBe("nova");

    const r = await responderComoEquipe(db, { id: ids.pedido, usuarioId: ids.ana, texto: "Encomendas por dia ou por semana?", interna: false, pedirResposta: true });
    expect(r.status).toBe("aguardando_cliente");
    expect(await contarNovidadesDoCliente(db, ids.padaria)).toBe(1);
    visto = await obterParaCliente(db, ids.padaria, ids.pedido);
    expect(visto?.mensagens.map((m) => [m.autor, m.texto])).toEqual([
      ["equipe", "Encomendas por dia ou por semana?"],
      ["sistema", "Status: Nova → Esperando o cliente"],
    ]);
    await marcarVistaPeloCliente(db, ids.padaria, ids.pedido);
    expect(await contarNovidadesDoCliente(db, ids.padaria)).toBe(0);
  });

  it("o cliente responde com anexo e o pedido volta para análise; a equipe vê a resposta nova", async () => {
    const r = await responderComoCliente(db, { empresaId: ids.padaria, id: ids.pedido, usuarioId: ids.dona, texto: "Por semana.", anexos: [anexo(ids.padaria, "planilha.png")] });
    expect(r.status).toBe("em_analise");
    expect((await listarParaEquipe(db)).find((s) => s.id === ids.pedido)?.naoLidas).toBe(1);
    expect(await contarNovidadesDaEquipe(db)).toBe(2);
    const ficha = await obterParaCliente(db, ids.padaria, ids.pedido);
    expect(ficha?.anexos.map((a) => a.nome)).toEqual(["rascunho.png", "planilha.png"]);
  });

  it("responsável e prioridade ficam no histórico interno; status fechado aparece para o cliente", async () => {
    await organizar(db, { id: ids.pedido, usuarioId: ids.ana, responsavelId: ids.ana, prioridade: "alta" });
    await expect(organizar(db, { id: ids.pedido, usuarioId: ids.ana, responsavelId: ids.joao, prioridade: "alta" })).rejects.toThrow("equipe Urutau");
    expect((await listarParaEquipe(db, { responsavelId: ids.ana })).map((s) => s.id)).toEqual([ids.pedido]);
    expect((await listarParaEquipe(db, { responsavelId: "ninguem" })).map((s) => s.id)).toEqual([ids.pedidoOficina]);

    await mudarStatus(db, { id: ids.pedido, usuarioId: ids.ana, status: "concluida", motivo: "A aba Encomendas já está no seu menu." });
    const ficha = await obterParaCliente(db, ids.padaria, ids.pedido);
    expect(ficha?.status).toBe("concluida");
    expect(ficha?.mensagens.at(-1)?.texto).toBe("Status: Em análise → Concluída\nA aba Encomendas já está no seu menu.");
    expect(ficha?.mensagens.some((m) => m.texto.startsWith("Responsável"))).toBe(false);
    expect((await listarParaEquipe(db)).map((s) => s.id)).toEqual([ids.pedidoOficina]);
    expect((await listarParaEquipe(db, { status: "todas", busca: "encomendas" })).map((s) => s.id)).toEqual([ids.pedido]);
    expect(await resumoParaEquipe(db)).toMatchObject({ abertas: 1, semResponsavel: 1 });
  });

  it("anexo de nota interna fica escondido do cliente", async () => {
    await responderComoEquipe(db, { id: ids.pedido, usuarioId: ids.ana, texto: "Print interno", interna: true, pedirResposta: false, anexos: [anexo(ids.padaria, "interno.png")] });
    const ficha = await obterParaCliente(db, ids.padaria, ids.pedido);
    expect(ficha?.anexos.map((a) => a.nome)).not.toContain("interno.png");
    const [interno] = await db.select({ id: anexosSolicitacao.id }).from(anexosSolicitacao).where(eq(anexosSolicitacao.nome, "interno.png"));
    expect(await obterAnexo(db, interno.id)).toMatchObject({ empresaId: ids.padaria, interna: true });
  });
});
