CREATE TYPE "public"."etapa_negocio" AS ENUM('lead', 'atendimento', 'visita', 'proposta', 'fechado', 'perdido');--> statement-breakpoint
CREATE TYPE "public"."finalidade_imovel" AS ENUM('venda', 'aluguel', 'venda_aluguel');--> statement-breakpoint
CREATE TYPE "public"."status_imovel" AS ENUM('disponivel', 'reservado', 'alugado', 'vendido', 'suspenso');--> statement-breakpoint
ALTER TYPE "public"."perfil_empresa" ADD VALUE 'imobiliaria';--> statement-breakpoint
CREATE TABLE "alugueis_mes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"contrato_id" uuid NOT NULL,
	"competencia" text NOT NULL,
	"aluguel_centavos" bigint NOT NULL,
	"taxa_adm_centavos" bigint NOT NULL,
	"recebido_em" date,
	"repassado_em" date,
	"venda_id" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alugueis_competencia" CHECK ("alugueis_mes"."competencia" ~ '^[0-9]{4}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "contratos_locacao" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"imovel_id" uuid NOT NULL,
	"inquilino_id" uuid NOT NULL,
	"proprietario_id" uuid,
	"inicio" date NOT NULL,
	"fim" date NOT NULL,
	"aluguel_centavos" bigint NOT NULL,
	"taxa_adm_pcm" integer DEFAULT 10000 NOT NULL,
	"dia_vencimento" integer DEFAULT 10 NOT NULL,
	"indice" text DEFAULT 'IGP-M' NOT NULL,
	"garantia" text DEFAULT '' NOT NULL,
	"encerrado_em" date,
	"criado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"excluido_em" timestamp with time zone,
	CONSTRAINT "contratos_empresa_id_uq" UNIQUE("empresa_id","id"),
	CONSTRAINT "contratos_valores" CHECK ("contratos_locacao"."aluguel_centavos" > 0 and "contratos_locacao"."taxa_adm_pcm" between 0 and 100000 and "contratos_locacao"."dia_vencimento" between 1 and 28 and "contratos_locacao"."fim" > "contratos_locacao"."inicio")
);
--> statement-breakpoint
CREATE TABLE "imoveis" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"titulo" text NOT NULL,
	"tipo" text DEFAULT 'apartamento' NOT NULL,
	"finalidade" "finalidade_imovel" DEFAULT 'venda' NOT NULL,
	"status" "status_imovel" DEFAULT 'disponivel' NOT NULL,
	"bairro" text DEFAULT '' NOT NULL,
	"cidade" text DEFAULT '' NOT NULL,
	"endereco" text DEFAULT '' NOT NULL,
	"area_m2" integer,
	"quartos" integer,
	"suites" integer,
	"banheiros" integer,
	"vagas" integer,
	"preco_venda_centavos" bigint,
	"aluguel_centavos" bigint,
	"condominio_centavos" bigint,
	"iptu_centavos" bigint,
	"destaques" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fotos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"descricao" text DEFAULT '' NOT NULL,
	"proprietario_id" uuid,
	"corretor" text DEFAULT '' NOT NULL,
	"comissao_pcm" integer DEFAULT 6000 NOT NULL,
	"exclusivo" boolean DEFAULT false NOT NULL,
	"captado_em" date NOT NULL,
	"fechado_em" date,
	"criado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"excluido_em" timestamp with time zone,
	CONSTRAINT "imoveis_empresa_id_uq" UNIQUE("empresa_id","id"),
	CONSTRAINT "imoveis_valores" CHECK (coalesce("imoveis"."preco_venda_centavos", 0) >= 0 and coalesce("imoveis"."aluguel_centavos", 0) >= 0 and "imoveis"."comissao_pcm" between 0 and 100000)
);
--> statement-breakpoint
CREATE TABLE "negocios_imoveis" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"imovel_id" uuid,
	"tipo" text DEFAULT 'compra' NOT NULL,
	"etapa" "etapa_negocio" DEFAULT 'lead' NOT NULL,
	"valor_centavos" bigint,
	"origem" text DEFAULT '' NOT NULL,
	"corretor" text DEFAULT '' NOT NULL,
	"procura" text DEFAULT '' NOT NULL,
	"proximo_passo" text DEFAULT '' NOT NULL,
	"proximo_em" date,
	"motivo_perda" text,
	"venda_id" uuid,
	"etapa_desde" timestamp with time zone DEFAULT now() NOT NULL,
	"fechado_em" date,
	"criado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"excluido_em" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "agendamentos" ADD COLUMN "imovel_id" uuid;--> statement-breakpoint
ALTER TABLE "alugueis_mes" ADD CONSTRAINT "alugueis_mes_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alugueis_mes" ADD CONSTRAINT "alugueis_mes_venda_id_vendas_id_fk" FOREIGN KEY ("venda_id") REFERENCES "public"."vendas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alugueis_mes" ADD CONSTRAINT "alugueis_contrato_fk" FOREIGN KEY ("empresa_id","contrato_id") REFERENCES "public"."contratos_locacao"("empresa_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos_locacao" ADD CONSTRAINT "contratos_locacao_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos_locacao" ADD CONSTRAINT "contratos_locacao_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos_locacao" ADD CONSTRAINT "contratos_imovel_fk" FOREIGN KEY ("empresa_id","imovel_id") REFERENCES "public"."imoveis"("empresa_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos_locacao" ADD CONSTRAINT "contratos_inquilino_fk" FOREIGN KEY ("empresa_id","inquilino_id") REFERENCES "public"."clientes"("empresa_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos_locacao" ADD CONSTRAINT "contratos_proprietario_fk" FOREIGN KEY ("empresa_id","proprietario_id") REFERENCES "public"."clientes"("empresa_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imoveis" ADD CONSTRAINT "imoveis_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imoveis" ADD CONSTRAINT "imoveis_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imoveis" ADD CONSTRAINT "imoveis_proprietario_fk" FOREIGN KEY ("empresa_id","proprietario_id") REFERENCES "public"."clientes"("empresa_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negocios_imoveis" ADD CONSTRAINT "negocios_imoveis_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negocios_imoveis" ADD CONSTRAINT "negocios_imoveis_venda_id_vendas_id_fk" FOREIGN KEY ("venda_id") REFERENCES "public"."vendas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negocios_imoveis" ADD CONSTRAINT "negocios_imoveis_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negocios_imoveis" ADD CONSTRAINT "negocios_cliente_fk" FOREIGN KEY ("empresa_id","cliente_id") REFERENCES "public"."clientes"("empresa_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "negocios_imoveis" ADD CONSTRAINT "negocios_imovel_fk" FOREIGN KEY ("empresa_id","imovel_id") REFERENCES "public"."imoveis"("empresa_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alugueis_contrato_mes_uq" ON "alugueis_mes" USING btree ("contrato_id","competencia");--> statement-breakpoint
CREATE INDEX "contratos_empresa_idx" ON "contratos_locacao" USING btree ("empresa_id","fim");--> statement-breakpoint
CREATE UNIQUE INDEX "imoveis_codigo_uq" ON "imoveis" USING btree ("empresa_id","codigo") WHERE "imoveis"."excluido_em" is null;--> statement-breakpoint
CREATE INDEX "imoveis_empresa_status_idx" ON "imoveis" USING btree ("empresa_id","status");--> statement-breakpoint
CREATE INDEX "negocios_empresa_etapa_idx" ON "negocios_imoveis" USING btree ("empresa_id","etapa");--> statement-breakpoint
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_imovel_id_imoveis_id_fk" FOREIGN KEY ("imovel_id") REFERENCES "public"."imoveis"("id") ON DELETE set null ON UPDATE no action;