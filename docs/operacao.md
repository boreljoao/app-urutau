# Operação: publicar, restaurar e adicionar cliente

Curto de propósito. Nada de senha ou connection string aqui: elas ficam só nas variáveis da Vercel e no console da Neon.

## Como está montado

| Peça | Projeto Vercel e endereço | Banco (Neon) | Variáveis próprias |
|---|---|---|---|
| Central e app | `app-urutau` (app-urutau.vercel.app) | produção | `DATABASE_URL`, `DEMO_DATABASE_URL`, `CRON_SECRET`, `CHAVE_SEGREDOS`, IA |
| Painel de verdade | `painel-urutau` (painel-urutau.vercel.app e meu-painel-urutau.vercel.app) | produção (o mesmo do app) | `DATABASE_URL`, `CHAVE_SEGREDOS` (igual à do app), `ANTHROPIC_API_KEY`, `BLOB_READ_WRITE_TOKEN`, `PAINEL_URL_DEMO` |
| Demonstração | `demo-painel-urutau` (demo-painel-urutau.vercel.app) | projeto Neon só de demos | `DATABASE_URL` (banco da demo), `PAINEL_MODO=demo`, `PAINEL_URL_REAL`, `PAINEL_URL_DEMO`, `CHAVE_SEGREDOS` própria (aleatória) |

- `CHAVE_SEGREDOS` cifra os tokens do WhatsApp e do Buffer: no app e no painel de verdade tem de ser **a mesma**. Está marcada como sensível na Vercel (ninguém consegue ler), então não crie outro projeto de produção do painel: publique sempre no `painel-urutau`.
- Links antigos `painel-urutau.vercel.app/demo?ramo=…` continuam valendo: redirecionam para a demonstração.
- O app é quem migra. O build dele roda `db:migrate` (produção) e `db:migrate:demo` (banco da demo). Se `DEMO_DATABASE_URL` for igual ao de produção, o build para.
- Sem `PAINEL_MODO`, o painel nunca cria nem apaga demo: `/demo` manda para a demonstração.
- Com `PAINEL_MODO=demo`, entrar e criar conta mandam para o painel de verdade.
- A limpeza das demos só apaga empresa em que **todos** os membros são visitantes (`@demo.painel.invalid`).
- A Urutau (cliente zero) é a empresa em `parametros_central.empresa_urutau_id`. Só ela lê os números da Central.

## Publicar

Sempre de uma worktree limpa, nunca da pasta de trabalho (tem arquivo de colega sem commit).

```sh
# App (migra os dois bancos)
git -C app-urutau worktree add ../deploy-app <branch-ou-commit>
cd ../deploy-app && npm ci && npx vercel deploy --prod
```

No log do build, conferir as **duas** linhas antes de dar como publicado:

- `Migrações aplicadas em <host>/<banco>.`
- `Migrações aplicadas em <host>/<banco> (demonstração).` (ou o aviso de que pulou, se a demo ainda não tem banco)

Painel, depois do app (o schema já tem de estar migrado):

```sh
cd painel-urutau && node scripts/sincronizar.mjs --conferir   # tem de dizer "Nada para copiar"
git -C painel-urutau worktree add ../deploy-painel <branch-ou-commit>
cd ../deploy-painel && npx vercel link --project painel-urutau --scope urutau --yes && npx vercel deploy --prod
# e a demonstração: o mesmo commit, ligado a demo-painel-urutau (demo antes, produção depois)
# o `vercel link` cria .env.local e mexe no .gitignore: apague o .env.local e desfaça o .gitignore
```

Ordem: **app primeiro, painel depois**. O painel não migra nada.

Depois de publicar: abrir a Central → **Erros**. Erro novo com muitas ocorrências logo depois do deploy é sinal para voltar (Vercel → Deployments → Promote no anterior).

## Restaurar o banco (Neon)

O plano da Neon guarda o histórico por uma janela de tempo (restauração para um instante, point-in-time restore). **Conferir no console quanto tempo é essa janela no plano atual** (Projeto → Settings). Não mudar de plano por isso.

1. Anotar a hora (com fuso) de um momento **antes** do problema.
2. No console da Neon, no projeto de produção, criar uma branch a partir desse instante (Branches → Create branch → "Past point in time"). Isso não mexe na produção.
3. Conferir os dados nessa branch (SQL Editor): a empresa, as vendas, as cobranças.
4. Se estiver certo, usar a restauração da branch `main` para esse instante (página Restore da branch). A Neon guarda o estado anterior como backup, então dá para desfazer.
5. Os apps continuam com a mesma `DATABASE_URL`; não precisa publicar de novo.
6. Apagar a branch de conferência (cada branch ligada gasta hora de processamento).

Para restaurar **uma empresa só**, não restaure a main: copie as linhas da branch de conferência para a produção com SQL, empresa por empresa.

Ensaio: fazer os passos 1 a 3 e o 6 uma vez por trimestre, para saber que funciona.

## Adicionar um cliente

1. **Central → Clientes**: cadastrar o cliente da Urutau, o contrato e os serviços. Daí saem a cobrança mensal e os números da agência.
2. Se ele vai usar o painel:
   - ele mesmo cria a conta no painel de verdade (`/cadastrar`) e monta a empresa pelo ramo; **ou**
   - na Central → Empresas → Nova, a equipe cria a empresa com o dono. A senha provisória aparece uma vez; mandar por mensagem privada.
3. Ligar o cliente da Central à empresa dele (campo empresa no cliente), para comparar o que ele vende com o que paga.
4. Conferir o papel de cada pessoa: **dono** vê tudo; **colaborador** só lança e vê o que lançou; **contador** vê os números e não altera nada.
5. Nunca adicionar um e-mail `@demo.painel.invalid` como membro (o sistema recusa).

## Cliente zero (a própria Urutau)

Uma vez só, no banco de produção:

1. A pessoa cria a conta no painel de verdade (`/cadastrar`, e-mail e senha dela).
2. Num terminal seu (fora de qualquer chat ou gravação): `DATABASE_URL="<produção>" npm run cliente-zero -- email@da.conta`. A string de produção fica em Neon → Connect; não grave em arquivo.

O script cria a empresa "Urutau" (agência, Maricá, Simples), liga à Central e põe a conta como dona. Rodar de novo não duplica nada.

## Demonstração

- Banco próprio, projeto Neon separado. Nunca aponte a demo para o banco de produção (o build do app recusa).
- As contas de visitante somem depois de 24 h, quando alguém abre um exemplo novo.
- Os erros da demo ficam no banco da demo, como `painel-demo`, e não aparecem na Central.
