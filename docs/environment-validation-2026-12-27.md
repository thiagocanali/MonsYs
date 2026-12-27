# Validação do runtime e banco — 2026-12-27

## Resultado executivo

O runtime publicado responde e consegue executar uma consulta simples no banco. Ainda não há evidência suficiente para afirmar que o projeto Neon monsys inspecionado é exatamente o banco apontado pelo DATABASE_URL usado pelo runtime da Vercel. Por isso, a homologação do schema e a aplicação de migrations permanecem bloqueadas até identificar o destino real.

## Evidências verificadas

### Vercel

- Projeto Vercel: monsys, conectado ao repositório thiagocanali/MonsYs.
- Deployment de produção mais recente consultado: estado READY, commit 62fad8dba3a7e83607747d0ba018834191e2e01e (merge do PR #62).
- Endpoint GET https://mon-sys.vercel.app/api/health: HTTP 200, resposta status=ok, database=ok, latência reportada de 59 ms na consulta realizada em 2026-12-27.
- A listagem de variáveis mostra DATABASE_URL, POSTGRES_URL_NON_POOLING, PGHOST, PGDATABASE, PGUSER, PGPASSWORD e variáveis Neon Auth para Production, Preview e Development. Os valores estavam criptografados e não foram solicitados nem expostos.

A resposta de health prova conectividade do runtime com algum banco, mas não revela host, projeto, branch, role ou versão do schema.

### Neon

Foi localizado um projeto chamado monsys:

- Project ID: noisy-feather-61781482
- Região: aws-sa-east-1
- PostgreSQL: 17
- Plano: Free
- Branch padrão main, ID br-lively-pond-b6f3wt11, estado informado pela API: archived.
- Banco listado nessa branch: monsys.

A inspeção de catálogo dessa branch encontrou as tabelas operacionais e de autenticação, mas **não encontrou rule_evaluation_states**, criada pela migration 20261115190000_rule_evaluation_state.sql, que é necessária ao fluxo atômico de telemetria integrado no PR #61.

Também foram confirmadas relações que ainda não impõem tenant na própria chave estrangeira:
- actions.incident_id -> incidents.id;
- timeline_entries.incident_id -> incidents.id;
- action_results.action_id -> actions.id;
- action_results.agent_id -> agents.id.

As consultas da aplicação atualmente fazem filtros por organização em caminhos relevantes, mas essas FKs isoladas não garantem integridade multi-tenant no nível do banco.

## O que ainda não está comprovado

1. Que o DATABASE_URL da Vercel aponta para o projeto Neon acima, e especificamente para sua branch main.
2. Qual role o runtime usa e quais privilégios/RLS estão efetivamente ativos nesse destino.
3. Se as migrations do repositório foram aplicadas no banco realmente usado pelo runtime.
4. Se o estado archived da branch Neon encontrada tem relação com o runtime publicado.

Não inferir indisponibilidade do produto a partir da branch arquivada: o health check público retornou sucesso. Também não inferir que o schema Neon inspecionado é o schema do runtime sem confirmar o destino da conexão.

## Decisões de segurança

- Nenhum segredo foi descriptografado ou copiado.
- Nenhuma variável de ambiente foi alterada.
- Nenhuma branch/compute Neon foi reativada.
- Nenhuma migration ou SQL de escrita foi executado.
- Nenhuma configuração de produção ou deployment foi alterada.

## Próximos passos obrigatórios

1. Identificar o host/projeto/branch associado ao DATABASE_URL sem publicar credenciais (por exemplo, inspeção controlada do destino no painel do provedor ou diagnóstico temporário que retorne apenas identificadores não sensíveis).
2. No destino confirmado, verificar migrations, schema, role efetiva, privilégios e RLS com consultas estritamente read-only.
3. Preparar um plano de homologação com branch isolada, migration testada, validação de integridade e rollback antes de qualquer alteração persistente.
4. Corrigir as relações tenant-aware e validar o fluxo atômico nesse banco isolado antes de habilitar a feature flag em ambiente hospedado.
5. Só então avançar para o módulo Passagem de Turno.

**Status:** runtime alcançável e health check do banco aprovado; identificação inequívoca do banco e homologação do schema ainda pendentes.
