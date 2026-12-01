import type { NextConfig } from "next";

/**
 * Cabeçalhos de segurança em todas as respostas.
 * - Ninguém coloca a Central dentro de um iframe de outro site (clickjacking: um site falso por cima
 *   de "Excluir", "Pagar" ou "Pôr na equipe"). A Central não é incorporada em lugar nenhum; o site e
 *   as demonstrações falam com ela por fetch, que não é afetado.
 * - O navegador não adivinha o tipo de arquivo, não manda o endereço completo para outros sites e
 *   não libera câmera, microfone ou localização.
 */
const SEGURANCA = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  // Não anuncia "X-Powered-By: Next.js".
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SEGURANCA }];
  },
  serverExternalPackages: ["@node-rs/argon2", "@react-pdf/renderer"],
  // As fontes do PDF são lidas do disco em tempo de execução: precisam ir junto na publicação.
  outputFileTracingIncludes: {
    "/e/[empresaId]/relatorios/arquivo/[nome]": [
      "./node_modules/@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff",
      "./node_modules/@fontsource/dm-sans/files/dm-sans-latin-700-normal.woff",
      "./node_modules/@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff",
    ],
  },
};

export default nextConfig;
