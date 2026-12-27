# MonOpSys — roadmap incremental

Este roadmap é uma sequência de entregas verificáveis, não uma promessa de prazo. O status deve mudar somente com evidência no código, testes e ambiente.

## Marco 0 — Consolidar a fundação (em andamento)
- [x] React + TypeScript + Vite preservados.
- [x] APIs Node.js/TypeScript e runtime standalone.
- [x] Better Auth, organizações e papéis iniciais.
- [x] Base de autorização por organização.
- [x] Heartbeat, telemetria básica, regras, eventos, incidentes e timeline.
- [x] Testes automatizados e CI.
- [x] Docker Compose para laboratório local.
- [ ] Consolidar a documentação como MonOpSys e remover divergências de nomenclatura.
- [ ] Validar ambiente de homologação e banco alvo sem tocar em produção.
- [ ] Mapear riscos restantes de autorização e integridade referencial multi-tenant.

**Evidência inicial de ambiente (2026-12-27):** o endpoint público de health retornou HTTP 200 e confirmou uma consulta ao banco do runtime. A investigação inicial examinou outro projeto Neon (`noisy-feather-61781482`) e, naquele momento, não havia evidência suficiente para relacioná-lo ao runtime. Essa constatação foi superada pela reconciliação registrada no relatório abaixo.

**Evidência atual do banco de produção (2026-12-27):** a documentação do ciclo 15 e a consulta read-only à branch Neon protegida da Vercel identificam o projeto `young-fire-17647818`, branch `br-falling-paper-b7ipzjfn`, database `neondb`. A role observada é `neondb_owner` com `BYPASSRLS`; RLS está desabilitada nas 17 tabelas, não há políticas nem foreign keys no schema consultado e `rule_evaluation_states` não existe. Não foram observados grants de tabela para `PUBLIC`, `anon` ou `authenticated`; não concluir exposição pública direta apenas pela ausência de RLS. Ver [diagnóstico read-only do banco de produção](./production-db-readonly-findings-2026-12-27.md). Nenhuma escrita ou alteração remota foi executada.

**Saída:** arquitetura documentada, fluxo local reproduzível e lista objetiva de bloqueios de homologação.

## Marco 1 — Event Management confiável
- [ ] Definir contrato canônico de evento e versionamento.
- [ ] Normalizar origem, cliente, ativo, serviço, categoria e severidade.
- [x] Implementar idempotência por ID de amostra e transação atômica de telemetria + estado de regra + evento + incidente + timeline no fluxo canônico com persistência PostgreSQL habilitada (PR #61 integrada; CI completo aprovado, incluindo PostgreSQL 17 e smoke test Docker).
- [ ] Estender a mesma garantia ao payload legado e ao modo em memória, ou retirar formalmente o caminho legado após migração compatível.
- [ ] Separar evento de incidente e formalizar transições de estado.
- [ ] Substituir associações frágeis por relacionamentos relacionais quando necessário.
- [ ] Criar testes de concorrência, repetição e isolamento.

**Saída:** eventos recebidos uma vez logicamente, rastreáveis e convertidos em incidentes segundo regras explícitas.

## Marco 2 — Núcleo NOC/MSP
- [ ] Modelo de clientes atendidos distinto da organização operadora.
- [ ] Equipes, atribuição, filas e filtros operacionais.
- [ ] Reconhecimento, início de atendimento, resolução e fechamento.
- [ ] Timeline com autoria, origem e evidências.
- [ ] Prioridade, impacto, urgência e severidade com semântica documentada.
- [ ] Fundamentos de SLA e escalonamento.

**Saída:** operador consegue acompanhar uma fila real de trabalho multi-cliente.

## Marco 3 — Integrações e inventário
- [ ] Catálogo mínimo de ativos, dispositivos e serviços.
- [ ] Registro de integrações por organização/cliente.
- [ ] Adaptadores com autenticação segura e limites.
- [ ] Primeiro conector externo escolhido com base em demanda real.
- [ ] Monitoramento da saúde das integrações e trilha de ingestão.

**Saída:** o MonOpSys recebe sinais de uma origem externa real e os converte no modelo canônico.

## Marco 4 — Service Desk e conhecimento
- [ ] Solicitações e catálogo de serviços.
- [ ] Solicitantes, comentários, prioridade e estados.
- [ ] Base de conhecimento pesquisável.
- [ ] Runbooks versionados com passos, pré-condições e aprovações.
- [ ] Relacionamento entre solicitação, evento, incidente e ativo.

**Saída:** NOC e atendimento compartilham contexto sem misturar seus ciclos de vida.

## Marco 5 — Workforce e gestão
- [ ] Equipes, escalas e plantões.
- [ ] Passagem de turno e registro de pendências.
- [ ] Relatórios operacionais e tendências.
- [ ] Indicadores de volume, tempo de resposta, resolução e SLA.
- [ ] Permissões administrativas e trilhas de auditoria amadurecidas.

**Saída:** coordenação acompanha capacidade e desempenho operacional.

## Marco 6 — Automação segura
- [ ] Catálogo fechado de ações permitidas.
- [ ] Identidade e ciclo de vida do agente.
- [ ] Aprovação explícita para ações sensíveis.
- [ ] Timeout, cancelamento, repetição segura e resultado verificável.
- [ ] Auditoria ponta a ponta.
- [ ] Agente Windows distribuível e atualizado de forma segura.

**Saída:** automações limitadas, autorizadas e auditáveis — nunca execução arbitrária.

## Marco 7 — Inteligência assistiva
- [ ] Resumo de incidente com referências às evidências.
- [ ] Sugestão de diagnóstico e runbook.
- [ ] Correlação assistida e busca semântica.
- [ ] Avaliação de qualidade e proteção contra instruções não confiáveis.
- [ ] Aprovação humana antes de qualquer ação operacional.

**Saída:** IA auxilia o operador, sem substituir autorização nem tomar ações críticas.

## Critérios de priorização
1. Segurança e integridade de dados.
2. Jornada operacional ponta a ponta.
3. Redução de trabalho manual e ruído.
4. Usabilidade em operação contínua.
5. Observabilidade, custo e simplicidade de manutenção.

## Fora do escopo imediato
- Microsserviços prematuros.
- Redis/filas dedicadas sem requisito comprovado.
- Agente com execução arbitrária.
- IA autônoma para ações críticas.
- Suporte a dezenas de integrações antes de validar o primeiro conector.
- Reescrita integral da stack atual.
