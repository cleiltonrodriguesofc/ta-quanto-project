# Catálogo próprio de produtos

## Objetivo

Priorizar leituras no cache local e no catálogo central do TaQuanto?, usando fontes externas somente quando ainda não houver dados. Produtos de uso frequente ficam disponíveis no app para leituras futuras.

## Implementado

- Tabela própria por código de barras com nome, marca, imagem, categorias, fonte/licença, contagem de consultas e atualização.
- Todo preço com nome e código de barras semeia/atualiza o catálogo central.
- Consulta por código de barras verifica o catálogo e preços comunitários antes de Open Food Facts e Cosmos. Respostas externas encontradas são guardadas.
- O app verifica o AsyncStorage primeiro, baixa em segundo plano até 200 produtos mais consultados e grava resultados novos para leituras seguintes.
- O FastAPI inicia uma tarefa assíncrona no próprio processo, importa catálogos em pequenos lotes, e mantém progresso e orçamento persistidos no banco.
- A tela de cadastro mostra a atribuição para registros de Open Food Facts.

## Consulta gratuita por código de barras

Se o catálogo local e o histórico de preços não resolverem o código, o backend consulta a API unificada do Open Food Facts (inclui Beauty, Pet Food e Products Facts) e o ProdBR. Essas fontes não exigem credenciais de leitura.

Para habilitar os outros provedores, use contas no plano gratuito e configure as variáveis no backend:

- `OSCBR_USERNAME` e `OSCBR_PASSWORD`: a aplicação solicita e reutiliza o token de acesso enquanto estiver válido.
- `SI5_API_TOKEN`: token da API SI5 Global. A franquia anunciada para o plano gratuito é de 30 consultas por dia.

O backend salva o primeiro resultado que contém nome de produto e guarda a fonte e a licença. A consulta traz metadados do produto. Os preços exibidos pelo TáQuanto continuam vindo dos registros por supermercado. Quando uma fonte falha ou atinge a cota, a consulta tenta a próxima.

Referências: [Open Facts](https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/scanning-cosmetics-pet-food-and-other-products/), [ProdBR](https://prodbr.thenorian.com/sobre), [OSCBR](https://gtin.rscsistemas.com.br/documentacao) e [SI5](https://global.si5.com.br/documentacao).

## Agendador integrado ao FastAPI (Free Tier)

A rotina importa uma única página por ciclo, de forma assíncrona, alternando categorias da cesta básica do Open Food Facts (filtro e confirmação do país Brasil) e categorias exatas do ProdBR. Não aciona SI5 ou OSCBR em lote e não baixa dumps completos no Render. No ProdBR, importa um código válido por produto listado; as demais embalagens continuam acessíveis sob demanda.

O ciclo padrão é de **6 horas**, com até **25 registros reservados** (até 100 em 24 horas) e cota persistida de **3.000 registros por mês UTC**. A reserva é confirmada antes da requisição, inclusive para chamadas que falhem, impedindo reinícios de multiplicarem as importações. Não existe conexão aberta com o banco durante a consulta externa. Uma categoria esgotada só é revisitada após 30 dias. O progresso é guardado por fonte, país, tamanho de página e categoria.

Para proteger o Supabase gratuito, a rotina mede o tamanho lógico do banco antes da consulta e antes da gravação e pausa a partir de 300 MB (decimal), deixando margem para a operação normal. A política do Supabase inclui 500 MB de tamanho de banco; o limite de tamanho não se renova mensalmente. A cota de importação é um limite interno independente, **não** uma garantia de consumo de CPU, egress, uso dos demais módulos ou cobrança. A medição falha de modo conservador (a importação para se não conseguir medir). Consulte https://supabase.com/docs/guides/platform/database-size e o painel de uso do projeto.

Variáveis de ambiente:

- `PRODUCT_CATALOG_SYNC_ENABLED`: ativa/desativa a tarefa (padrão true).
- `PRODUCT_CATALOG_SYNC_INTERVAL_SECONDS`: intervalo mínimo entre ciclos (padrão 21600; mínimo 3600).
- `PRODUCT_CATALOG_SYNC_START_DELAY_SECONDS`: atraso após o startup (padrão 60).
- `PRODUCT_CATALOG_SYNC_RETRY_SECONDS`: atraso após falha (padrão 900; a reserva persistida impede novo ciclo antes do intervalo).
- `PRODUCT_CATALOG_PAGE_SIZE`: registros por ciclo, padrão 25 (1 a 50).
- `PRODUCT_CATALOG_MONTHLY_ROW_LIMIT`: capacidade de páginas reservadas por mês, padrão/máximo 3000. Pode ser reduzida.
- `PRODUCT_CATALOG_DB_SIZE_LIMIT_MB`: limite de tamanho lógico, padrão/máximo 300 MB. Pode ser reduzido.
- `PRODUCT_CATALOG_COUNTRY`: país OFF, padrão en:brazil.
- `PRODUCT_CATALOG_CATEGORIES`: categorias OFF separadas por vírgula; padrão prioriza a cesta básica. Quando houver correspondência exata, a categoria do ProdBR é alternada com a do OFF.
- `PRODUCT_CATALOG_PRODBR_ENABLED`: ativa o importador paginado ProdBR (padrão true).
- `TAQUANTO_CONTACT_URL`: identificador do app no User-Agent.

As opções antigas PRODUCT_CATALOG_PAGES_PER_RUN e PRODUCT_CATALOG_REQUEST_INTERVAL_SECONDS deixam de ser usadas: há apenas uma página por ciclo. Se já existir um intervalo de 86400 configurado no Render, ele continuará sendo respeitado. Para adotar 6 horas, altere essa variável para 21600.

A tabela product_catalog_import_budget é criada pelo startup existente. Guarda a reserva e as contagens de novos/enriquecidos por mês e o próximo trabalho. O importador utiliza uma consulta em lote por página, insere códigos com ON CONFLICT DO NOTHING e só preenche metadados ausentes da mesma fonte. Não modifica cadastro comunitário nem anexa dados de outra licença a um registro existente. Não importa preços externos e guarda URLs de imagens, não arquivos.

A rotina manual também respeita a mesma política e não força um novo lote:

```sh
python -m scripts.sync_product_catalog
```

O Render gratuito pode suspender o processo sem tráfego; a rotina só funciona enquanto o FastAPI está ativo. Ao reiniciar, preserva o orçamento e intervalo de execução no banco. Não exige Cron Job ou serviço pago.

## Fontes, qualidade e licença

A importação incremental usa Open Food Facts e ProdBR, ambos sob ODbL. O cadastro de preços continua independente. A fonte informa que os dados são colaborativos e podem estar incompletos ou incorretos. O catálogo registra a fonte e a licença por produto. A base Open Food Facts está sob ODbL/DbCL, e imagens sob CC BY-SA; atribuição e compatibilidade de redistribuição devem ser mantidas ao combinar ou publicar os dados. Não adiciones uma fonte sem verificar seus termos de armazenamento e redistribuição.

O importador usa apenas uma requisição externa por ciclo, com User-Agent identificável e timeout. Para evitar excesso de requisições, falhas também consomem a reserva do ciclo.

## Google

Não implementei scraping dos resultados do Google: a política oficial proíbe tráfego de pesquisa automatizado sem permissão. A Custom Search JSON API está fechada para novos clientes e será descontinuada em 1º de janeiro de 2027, por isso não é uma base sustentável para o catálogo. O abastecimento usa fontes de produto com API/dados próprios e termos verificáveis.

## Próximas etapas operacionais

1. Acompanhar o log do primeiro lote no Render e o tamanho real no painel do Supabase.
2. Validar a cobertura da cesta básica e, depois, expandir categorias conforme o uso do protótipo.
3. Expandir a atribuição da fonte nas outras telas que exibem dados de produto.
4. Verificar no Render os segredos COSMOS_API_TOKEN e GO_UPC_API_KEY. UPCItemDB usa atualmente a rota trial sem chave no código; confirmar se ainda responde e respeitar a cota. O catálogo continua servindo registros importados ou contribuídos mesmo quando essas integrações falham.
