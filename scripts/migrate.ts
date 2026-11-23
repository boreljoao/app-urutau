import "dotenv/config";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { criarConexao, descreverBanco, urlDoBanco } from "../src/db";

// --demo: o banco da demonstração do painel (DEMO_DATABASE_URL). Sem a variável, pula sem falhar.
const demo = process.argv.includes("--demo");
const argumento = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (demo && !process.env.DEMO_DATABASE_URL) {
  console.log("Banco da demonstração não configurado (DEMO_DATABASE_URL): pulei.");
  process.exit(0);
}
const url = demo ? process.env.DEMO_DATABASE_URL : (argumento ?? urlDoBanco());
if (demo && url && url === urlDoBanco()) {
  console.error("\n✗ DEMO_DATABASE_URL é igual ao banco de produção. A demonstração precisa de um banco próprio.");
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
