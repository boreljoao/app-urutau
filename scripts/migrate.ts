import "dotenv/config";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { criarConexao, descreverBanco, normalizarUrl, urlDoBanco } from "../src/db";

// Na Vercel, só a publicação de produção migra. Com o GitHub ligado, cada ramo enviado vira uma
// prévia, e a prévia enxerga o banco de produção (POSTGRES_URL): um ramo em teste não pode mudá-lo.
if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
  console.log(`Prévia (${process.env.VERCEL_ENV ?? "sem ambiente"}): não migra nenhum banco.`);
  process.exit(0);
}

// --demo: o banco da demonstração do painel (DEMO_DATABASE_URL). Sem a variável, pula sem falhar.
const demo = process.argv.includes("--demo");
const argumento = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (demo && !process.env.DEMO_DATABASE_URL) {
  console.log("Banco da demonstração não configurado (DEMO_DATABASE_URL): pulei.");
  process.exit(0);
}
const url = demo ? process.env.DEMO_DATABASE_URL : (argumento ?? urlDoBanco());
const nomeVar = demo ? "DEMO_DATABASE_URL" : "DATABASE_URL";

/** Servidor (sem o "-pooler" da Neon) e banco: o mesmo banco tem endereço com e sem pooler. */
function banco(u: string): string | null {
  try {
    const x = new URL(normalizarUrl(u));
    if (!/^postgres(ql)?:$/.test(x.protocol) || !x.hostname) return null;
    return `${x.hostname.replace("-pooler.", ".")}${x.pathname}`;
  } catch {
    return null;
  }
}

// Nunca imprimir o valor: uma connection string tem senha.
if (url && !banco(url)) {
  console.error(`\n✗ ${nomeVar} não é uma connection string. Ela começa com postgresql:// (copie em Neon → Connect, com o usuário e a senha).`);
  process.exit(1);
}
const producao = urlDoBanco();
if (demo && url && producao && banco(url) === banco(producao)) {
  console.error("\n✗ DEMO_DATABASE_URL é o banco de produção. A demonstração precisa de um banco próprio.");
  process.exit(1);
}
if (!url) {
  console.error("\n✗ Nenhum banco de dados configurado: falta a variável DATABASE_URL.");
  if (process.env.VERCEL) {
    const parecidas = Object.keys(process.env).filter((k) => /^(DATABASE|POSTGRES|PG|NEON)/.test(k));
    console.error("  Na Vercel: abra o projeto → Storage → Create Database → Neon → conecte ao projeto");
    console.error("  (marcando Production) e depois faça Redeploy.");
    console.error(`  Variáveis de banco encontradas neste deploy: ${parecidas.length ? parecidas.join(", ") : "nenhuma"}.`);
  }
  process.exit(1);
}
const { db, cliente } = criarConexao(url);
await migrate(db, { migrationsFolder: "./drizzle" });
await cliente.end();
console.log(`Migrações aplicadas em ${descreverBanco(url)}${demo ? " (demonstração)" : ""}.`);
