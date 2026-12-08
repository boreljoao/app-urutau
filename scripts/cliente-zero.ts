/**
 * Cria a Urutau como empresa do painel (cliente zero) e liga à Central.
 * Não cria conta nem mexe em senha: a pessoa cria a própria conta no painel (/cadastrar) e
 * este script só a coloca como dona. Rodar de novo não duplica nada.
 *
 *   npm run cliente-zero -- dono@exemplo.com
 *   No banco publicado: DATABASE_URL="<connection string>" npm run cliente-zero -- dono@exemplo.com
 *
 * Dados da empresa: só o que foi combinado (nome, Maricá, Simples, serviços). CNPJ, UF, anexo e
 * início de atividade ficam em branco até alguém preencher no painel.
 */
import "dotenv/config";
import { eq } from "drizzle-orm";
import { criarConexao, descreverBanco, urlDoBanco } from "../src/db";
import { criarPadroesDaEmpresa } from "../src/db/padroes";
import { empresaUsuarios, empresas, usuarios } from "../src/db/schema";
import { empresaDaUrutau, ligarEmpresaDaUrutau } from "../src/lib/servidor/agencia";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error("Uso: npm run cliente-zero -- email-da-conta@exemplo.com");
  process.exit(1);
}
const url = urlDoBanco();
if (!url) {
  console.error("Falta DATABASE_URL.");
  process.exit(1);
}
const { db, cliente } = criarConexao(url);
try {
  const [dono] = await db.select({ id: usuarios.id, nome: usuarios.nome }).from(usuarios).where(eq(usuarios.email, email)).limit(1);
  if (!dono) {
    console.error(`Nenhuma conta com ${email} em ${descreverBanco(url)}. Crie a conta no painel (/cadastrar) e rode de novo.`);
    process.exit(1);
  }
  const resultado = await db.transaction(async (tx) => {
    const ligada = await empresaDaUrutau(tx);
    const [existente] = ligada ? await tx.select({ id: empresas.id, nome: empresas.nome }).from(empresas).where(eq(empresas.id, ligada)).limit(1) : [];
    let empresaId = existente?.id;
    if (!empresaId) {
      const [e] = await tx
        .insert(empresas)
        .values({ nome: "Urutau", perfil: "agencia", atividade: "servicos", regime: "simples", cidade: "Maricá" })
        .returning({ id: empresas.id });
      await criarPadroesDaEmpresa(tx, e.id, "servicos", "agencia");
      await ligarEmpresaDaUrutau(tx, e.id);
      empresaId = e.id;
    }
    await tx
      .insert(empresaUsuarios)
      .values({ empresaId, usuarioId: dono.id, papel: "dono" })
      .onConflictDoUpdate({ target: [empresaUsuarios.empresaId, empresaUsuarios.usuarioId], set: { papel: "dono" } });
    return { empresaId, nova: !existente };
  });
  console.log(`${resultado.nova ? "Criada" : "Já existia"}: Urutau (${resultado.empresaId}) em ${descreverBanco(url)}, com ${dono.nome} como dono.`);
} finally {
  await cliente.end();
}
