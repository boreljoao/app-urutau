"use server";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { obterDb } from "@/db";
import { usuarios } from "@/db/schema";
import type { EstadoForm } from "@/lib/estado-form";
import { conferirSenha, encerrarSessao, hashSenha, iniciarSessao } from "@/lib/servidor/auth";
import { errosPorCampo, esquemaCadastro, formParaObjeto } from "@/lib/validacao";
import { freio, freioPorIp } from "@/servidor/freio";

const FALHA_BANCO = "O site não conseguiu acessar o banco de dados. Abra /saude para ver o motivo.";
const MUITAS = "Muitas tentativas seguidas. Espere 15 minutos e tente de novo.";

/** Hash de uma senha que ninguém tem, calculado uma vez, para o login sem conta demorar o mesmo. */
let falso: Promise<string> | null = null;
const hashFalso = () => (falso ??= hashSenha(`sem-conta-${Math.random()}`));

export async function entrar(_: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const valores = formParaObjeto(fd);
  const email = (valores.email ?? "").trim().toLowerCase().slice(0, 200);
  const senha = valores.senha ?? "";
  // Senha gigante custa CPU no Argon2. Freio por IP e por conta: a conta da equipe abre todas as
  // empresas, então ninguém pode ficar chutando senha.
  if (senha.length > 200) return { erros: { _: "E-mail ou senha incorretos." }, valores: { email } };
  if (!(await freioPorIp("login", 30, 15 * 60)) || !(await freio(`login:conta:${email}`, 10, 15 * 60)))
    return { erros: { _: MUITAS }, valores: { email } };
  let u;
  try {
    [u] = await obterDb().select().from(usuarios).where(eq(usuarios.email, email)).limit(1);
  } catch (e) {
    console.error("Falha ao acessar o banco no login:", e);
    return { erros: { _: FALHA_BANCO }, valores: { email } };
  }
  // Mesma mensagem e mesmo tempo para e-mail inexistente e senha errada: sem conta, confere contra
  // um hash qualquer, senão a resposta rápida diria quais e-mails têm conta.
  if (!u) {
    await conferirSenha(await hashFalso(), senha).catch(() => false);
    return { erros: { _: "E-mail ou senha incorretos." }, valores: { email } };
  }
  if (!(await conferirSenha(u.senhaHash, senha))) {
    return { erros: { _: "E-mail ou senha incorretos." }, valores: { email } };
  }
  await iniciarSessao(u.id);
  redirect(u.superadmin ? "/admin" : "/empresas");
}

export async function criarConta(_: EstadoForm, fd: FormData): Promise<EstadoForm> {
  const valores = formParaObjeto(fd);
  const r = esquemaCadastro.safeParse(valores);
  if (!r.success) return { erros: errosPorCampo(r.error), valores: { nome: valores.nome, email: valores.email } };
  if (!(await freioPorIp("cadastro", 5, 60 * 60))) return { erros: { _: "Muitas contas criadas daqui agora. Tente de novo mais tarde." }, valores };
  const db = obterDb();
  let existente;
  try {
    [existente] = await db.select({ id: usuarios.id }).from(usuarios).where(eq(usuarios.email, r.data.email)).limit(1);
  } catch (e) {
    console.error("Falha ao acessar o banco no cadastro:", e);
    return { erros: { _: FALHA_BANCO }, valores };
  }
  if (existente) return { erros: { email: "Já existe uma conta com este e-mail." }, valores };
  const [u] = await db
    .insert(usuarios)
    .values({ nome: r.data.nome, email: r.data.email, senhaHash: await hashSenha(r.data.senha) })
    .returning({ id: usuarios.id });
  await iniciarSessao(u.id);
  redirect("/empresas/nova");
}

export async function sair() {
  await encerrarSessao();
  redirect("/entrar");
}
