# Plano de remediação do banco de produção

**Data da análise:** 2026-12-27  
**Status:** proposta técnica; não é migration nem autorização para executar mudanças remotas.

Este documento transforma as evidências do relatório [production-db-readonly-findings-2026-12-27](./production-db-readonly-findings-2026-12-27.md) em uma sequência de remediação testável. Nenhuma etapa abaixo deve ser aplicada diretamente à branch protegida de produção sem plano de cutover, rollback, revisão específica e validação do estado real dos dados.

## 1. Estado confirmado e limites da evidência

Na conexão reconciliada com o runtime documentado da Vercel, a inspeção read-only encontrou:

- role da sessão `neondb_owner` com `BYPASSRLS`;
- RLS desabilitada nas 17 tabelas observadas em `public`, sem policies;
- nenhuma foreign key registrada no schema consultado;
- tabela `rule_evaluation_states` ausente;
- grants de tabela observados apenas para `neondb_owner`; não foram observados grants para `PUBLIC`, `anon` ou `authenticated`.

Isso demonstra divergência entre o banco observado e as migrations versionadas. Não demonstra exposição pública direta, nem explica sozinho como o schema foi provisionado. A ausência de uma tabela de histórico consultada não prova que não exista rastreamento externo de migrations.

A leitura da API do GitHub também indicou que a branch `main` estava sem proteção configurada no momento da consulta (`protected=false`). Isso contradiz a expectativa descrita em `AGENTS.md`; não foi feita qualquer alteração nas regras do repositório. A proteção da branch deve ser tratada como uma pendência administrativa separada, com configuração explícita do mantenedor.

## 2. Princípios obrigatórios

1. **Não alterar produção nesta fase.** Não executar DDL/DML, migrations, grants, políticas, rotação de credenciais ou mudanças em Vercel/Neon.
2. **Não presumir compatibilidade por nome.** Confirmar versão instalada do Better Auth, configuração efetiva, tipos e constraints antes de gerar baseline.
3. **Autorização da API continua obrigatória.** RLS não substitui `getSession`, membership, RBAC ou validação de tenant no servidor.
4. **Não expor tabelas do Better Auth ao browser.** Better Auth usa cookies/sessões próprias; não presumir compatibilidade com JWT de Supabase/Neon Data API.
5. **Separar identidade e privilégios.** A role de runtime não deve ser superuser, owner das tabelas, `BYPASSRLS`, nem ter privilégios administrativos de criação de role/database.
6. **Preservar rollback.** Mudanças aditivas, verificações antes de constraints, snapshots/backups e plano de reversão documentado antes de qualquer cutover.
7. **Dados sintéticos no teste isolado.** Não clonar dados de produção para ambientes de desenvolvimento sem avaliação e autorização específicas.

## 3. Fase A — inventário reproduzível

Executar somente em modo read-only e registrar saída sem segredos:

- identificar projeto, branch, database, endpoint e role realmente usados pelo runtime;
- obter versão exata de PostgreSQL, Better Auth e driver PostgreSQL a partir do lockfile e ambiente;
- inventariar tabelas, colunas, tipos, defaults, índices, constraints, sequences, triggers, policies, grants e owners;
- identificar mecanismo de histórico de migrations (repositório, ferramenta ou pipeline);
- comparar o schema real com SQL executado pelo código atual, migrations versionadas e schema gerado pela versão instalada do Better Auth;
- quantificar órfãos, duplicidades e referências entre tenants antes de propor constraints;
- confirmar se há processos externos que escrevem nas mesmas tabelas.

**Saída esperada:** relatório com consultas, resultados, data, origem e lacunas. Nenhuma credencial deve ser colocada em issue, commit ou log.

## 4. Fase B — ambiente de validação descartável

Preferência: PostgreSQL descartável em CI/Docker, sem dados reais. Aplicar o baseline gerado a partir do código atual e das migrations relevantes, em ordem determinística.

A validação precisa provar:

- bootstrap de Better Auth na versão travada;
- criação de organização, membership e agentes;
- ingestão idempotente e transacional de telemetria;
- transições do Rule Engine persistidas;
- rollback integral quando uma escrita intermediária falha;
- execução da aplicação com role restrita, sem privilégios de owner/admin;
- comportamento das policies com a role e o modo de conexão reais;
- negação de leituras/escritas cross-tenant e de mutações por VIEWER;
- ausência de grants diretos às roles browser.

Não criar branch Neon derivada da produção nesta fase: uma branch de dados herdados poderia copiar dados de clientes. Usar somente banco vazio com fixtures sintéticas, ou ambiente isolado já aprovado e sem dados sensíveis.

## 5. Fase C — desenho da role de runtime e RLS

As migrations existentes habilitam RLS e revogam grants browser, mas não definem policies para o servidor. A role observada atualmente tem `BYPASSRLS`; simplesmente remover esse atributo sem definir o comportamento de acesso pode interromper o runtime.

Antes de escolher a solução, testar duas alternativas em banco sintético:

### Alternativa 1 — API como única fronteira de autorização

- role de runtime não-owner e sem `BYPASSRLS`;
- privilégios SQL mínimos para as operações do servidor;
- RLS habilitada nas tabelas sensíveis;
- policies explícitas para a role de serviço, usando contexto de tenant definido de forma transacional e não controlável pelo cliente;
- limpar o contexto no mesmo ciclo de conexão/transação para evitar vazamento em pool;
- manter validação de membership/RBAC em cada endpoint.

### Alternativa 2 — role de serviço com bypass de RLS

Considerar somente se a arquitetura e o provedor exigirem esse padrão. Nesse caso, RLS será defesa contra acesso por outras roles, não contra a própria aplicação. O controle de tenant deve ser garantido no servidor, com testes negativos abrangentes e role isolada sem poderes administrativos. Documentar explicitamente o risco residual.

**Critério de decisão:** escolher a alternativa que funcione com pooler/transações do ambiente real, seja compatível com Better Auth e possa ser demonstrada por testes de isolamento. Não adotar automaticamente `SET ROLE`, `SET LOCAL` ou variáveis de sessão sem testar o ciclo de vida da conexão.

## 6. Fase D — integridade referencial tenant-aware

As FKs simples presentes no baseline não impedem, em todos os casos, ligações cruzadas entre organizações. Primeiro inventariar e corrigir dados inconsistentes no banco descartável; depois introduzir constraints compostas.

Direções de modelagem a validar:

- `agents`: unicidade `(organization_id, id)`;
- `agent_credentials`: FK `(organization_id, agent_id)` para `agents`;
- `events`, `incidents` e `runbooks`: chaves únicas compostas por tenant e ID;
- `timeline_entries`: adicionar `organization_id` ou outra referência composta que torne explícito o tenant do incidente;
- `actions`: carregar `organization_id` e validar incidente e runbook dentro da mesma organização;
- `action_results`: garantir que action e agent pertençam à mesma organização;
- `audit_logs`: preservar tenant explícito e consistência com o recurso auditado quando aplicável;
- `incidents.event_ids`: JSONB não oferece FK por elemento; avaliar normalização para tabela de associação com tenant e constraints.

A forma final deve ser derivada do SQL real da aplicação, do domínio e da análise de dados; os itens acima são hipóteses de desenho, não SQL pronto para produção.

## 7. Fase E — migrations ausentes e reconciliação

- gerar schema Better Auth usando a versão exata do lockfile;
- criar migration aditiva para `rule_evaluation_states`, verificando primeiro se a tabela ou equivalente existe em algum ambiente;
- gerar constraints e índices somente após relatório de órfãos/duplicidades;
- preferir validação de constraints em etapas quando suportado pelo PostgreSQL;
- registrar checksums/versões de migrations de forma reproduzível;
- testar upgrade a partir de uma cópia sintética que represente cada formato legado identificado;
- testar rollback e recuperação antes de agendar cutover.

Não assumir que reaplicar as migrations versionadas seja seguro: o banco de produção não corresponde ao baseline observado no repositório.

## 8. Fase F — plano de cutover (bloqueado)

Somente após aprovação de revisão específica:

1. confirmar backup/snapshot recuperável e janela de manutenção;
2. pausar ou drenar escritores e registrar ponto de recuperação;
3. aplicar migrations aprovadas em ordem controlada;
4. provisionar role de runtime restrita e validar conexão em ambiente de homologação;
5. trocar secret de conexão somente com plano de rotação e rollback;
6. executar smoke tests de autenticação, operações, isolamento, auditoria e ingestão;
7. monitorar erros e latência; reverter para conexão/estado anterior se critérios falharem;
8. registrar evidências e encerrar janela apenas após validação.

Nenhuma dessas ações foi executada.

## 9. Critérios de saída do bloqueio P0/P1

- [ ] Banco e role de runtime confirmados por evidência reproduzível.
- [ ] Schema Better Auth reconciliado com versão instalada.
- [ ] Histórico/mecanismo de migrations identificado.
- [ ] Banco sintético criado do zero e migrations aplicadas com sucesso.
- [ ] Role de runtime testada sem owner, superuser ou `BYPASSRLS` (ou exceção arquitetural formalmente justificada).
- [ ] RLS e grants validados com o mesmo modo de conexão/pool do runtime.
- [ ] Testes PostgreSQL negativos para cross-tenant, VIEWER e referências aninhadas.
- [ ] Integridade referencial e dados legados reconciliados.
- [ ] Plano de backup, cutover e rollback revisado.
- [ ] Branch protection de `main` reconciliada com as regras do repositório.

Até que esses critérios sejam atendidos, não iniciar o módulo Passagem de Turno nem ativar o caminho atômico de ingestão na hospedagem.

## 10. Próxima execução segura

A próxima fatia de engenharia deve permanecer no repositório e no CI: transformar este plano em fixtures e testes PostgreSQL sintéticos para role/RLS e integridade multi-tenant. Qualquer criação de recursos Neon, alteração de branch protection, troca de secrets, migration remota ou operação de cutover fica fora do escopo sem revisão explícita e validação adicional.
