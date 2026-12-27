# MonOpSys — visão de produto e arquitetura

> Documento de direção do produto. O código existente continua sendo a fonte de verdade sobre o que está implementado; este documento descreve decisões de produto e evolução pretendida.

## 1. Visão

O **MonOpSys** é uma plataforma SaaS multiempresa para operações de TI. Seu propósito é transformar sinais técnicos e solicitações operacionais em trabalho rastreável: eventos, incidentes, atendimento, procedimentos, responsáveis, evidências e melhoria contínua.

O produto atende dois contextos:
- **NOC/MSP (prioridade inicial):** equipes que monitoram e prestam serviços para múltiplas empresas clientes.
- **TI interna:** departamentos que administram seus próprios ambientes, usuários, serviços e filas.

A experiência deve ser útil durante a operação real: informação acionável, contexto suficiente, histórico confiável e controles de segurança explícitos. Não é apenas um dashboard de métricas nem um RMM com execução remota irrestrita.

## 2. Modelo organizacional

É essencial distinguir:
- **Organização operadora:** empresa/conta que utiliza o MonOpSys e administra sua equipe, permissões e configuração.
- **Cliente atendido:** empresa cuja infraestrutura ou solicitações são gerenciadas pela organização operadora.

Em TI interna, a organização operadora pode gerenciar apenas seu próprio ambiente. Em MSP, uma organização operadora pode atender vários clientes. Os dados operacionais devem sempre estar associados ao escopo correto e toda consulta/mutação deve validar o contexto de autorização no servidor.

Não presumir que organization_id e customer_id representam a mesma coisa. A modelagem de clientes, contratos e serviços será introduzida em etapas, com constraints e testes de isolamento.

## 3. Domínios do produto

### Fundação compartilhada
- Identidade, autenticação, sessões e autorização.
- Organizações operadoras, membros, papéis e permissões.
- Clientes atendidos, equipes e atribuições (evolução).
- Auditoria, notificações e preferências.
- Registro de integrações e configuração por organização/cliente.

### Operações
- **Event Management:** ingestão, normalização, deduplicação, correlação e ciclo de vida de eventos.
- **NOC Operations:** filas operacionais, incidentes, severidade, reconhecimento, atribuição, escalonamento, SLA e timeline.
- **Service Desk:** solicitações, catálogo, solicitantes, comentários, prioridades e fluxo de atendimento.
- **Workforce Management:** escalas, plantões, cobertura, passagem de turno e capacidade.
- **Knowledge Base & Runbooks:** procedimentos versionados, passos, pré-condições, evidências e aprovações.
- **Assets & Services:** inventário, dispositivos, aplicações, serviços e relações.
- **Analytics:** indicadores operacionais, tendências, SLA e relatórios.
- **Automation & Intelligence:** automações controladas e, futuramente, assistência por IA.

Esses domínios são limites conceituais. Não criar módulos vazios ou microsserviços antecipadamente; extrair módulos de código quando houver comportamento real e coesão suficientes.

## 4. Arquitetura técnica adotada

| Camada | Direção |
|---|---|
| Frontend | React + TypeScript + Vite |
| Backend | Node.js + TypeScript, APIs REST e runtime atual compatível com Vercel/standalone |
| Persistência | PostgreSQL; Neon como provedor preferencial, condicionado à validação de cada ambiente |
| Autenticação | Better Auth, preservando a implementação existente |
| Acesso a dados | SQL/pg no código atual; Drizzle está instalado. Evitar duplicar padrões ou introduzir um segundo ORM |
| Validação | Validadores explícitos na fronteira HTTP; padronizar progressivamente |
| Testes | Vitest, testes de integração com PostgreSQL descartável e smoke tests de runtime |
| Execução local | Docker Compose para laboratório isolado |
| Deploy | Vercel como hospedagem principal atual; nenhuma mudança de produção sem validação específica |

**Estilo arquitetural:** monólito modular. Separar domínio, aplicação, adaptadores HTTP e infraestrutura conforme o código evoluir. REST é suficiente inicialmente; WebSocket, Redis, filas dedicadas e microsserviços só entram quando requisitos mensuráveis justificarem sua operação.

Não migrar para NestJS, Express, Tailwind, outro ORM ou outra plataforma apenas por preferência. Uma mudança de stack exige benefício concreto, plano de migração e compatibilidade demonstrada.

## 5. Segurança e confiabilidade

1. Autenticação não substitui autorização: toda operação deve validar usuário, papel e escopo no servidor.
2. Isolamento multi-tenant deve ser testado com pelo menos duas organizações e, quando introduzidos, dois clientes atendidos.
3. Não confiar em IDs, filtros ou contexto de tenant enviados pelo navegador sem validação.
4. Mudanças em autenticação, autorização, RLS, schema, dados, segredos ou produção exigem revisão e validação reforçadas.
5. Runbooks não equivalem a execução. Ações remotas precisam de identidade do agente, autorização, allowlist, limites, timeout, aprovação quando aplicável e trilha de auditoria.
6. Nenhum comando arbitrário deve ser executado por padrão ou diretamente por uma recomendação de IA.
7. Segredos apenas em gerenciadores de ambiente; nunca em commits, logs ou mensagens.
8. Testes locais devem usar bancos descartáveis. Nunca executar migrações exploratórias em produção.
9. Eventos, incidentes e execuções precisam preservar histórico e autoria; operações críticas devem ser auditáveis.

## 6. Estado real conhecido do repositório

O repositório já contém uma base funcional, mas ainda não representa o produto completo.

### Implementado no código
- React/TypeScript/Vite no frontend.
- APIs Node.js/TypeScript e runtime standalone.
- Better Auth e sessões.
- Organizações, associação de usuários e papéis iniciais ADMIN, OPERATOR e VIEWER.
- Autorização no servidor delimitada por organização.
- Cadastro/provisionamento de credenciais de agentes e heartbeat.
- Persistência de métricas de CPU, memória e disco.
- Avaliação de regras e estado de duração.
- Eventos, incidentes e timeline.
- Estruturas de runbooks/audit e migrations PostgreSQL.
- Testes automatizados, CI e ambiente local com Docker Compose.

### Não considerar concluído
- Agente Windows distribuível e pronto para produção.
- Console NOC completo, filas, equipes, escalonamentos e SLA.
- Modelo completo de clientes MSP, contratos e serviços.
- Service Desk, Workforce Management e portal do cliente.
- Catálogo completo de ativos, aplicações e serviços.
- Conectores de produção com Zabbix, PRTG ou outras plataformas.
- Pipeline robusto de ingestão, normalização, deduplicação e correlação.
- WebSocket/tempo real operacional.
- Analytics e relatórios de gestão.
- Homologação hospedada validada de ponta a ponta.

O estado deve ser atualizado com evidências de código, testes e ambiente. Um endpoint, tabela ou estrutura de persistência não prova que uma jornada de produto está completa.

## 7. Regras para evolução

- Preservar a branch main; trabalhar em branches e PRs pequenos e coesos.
- Manter no máximo um PR ativo por frente de trabalho.
- Não duplicar PRs existentes; atualizar a branch de trabalho correspondente quando apropriado.
- Não fazer force push, não contornar gates e não enfraquecer CI.
- Rodar typecheck, testes, build e auditoria de dependências aplicáveis; relatar exatamente o que foi executado.
- Não afirmar que um teste, deploy, integração ou isolamento foi validado sem evidência.
- Continuar tarefas independentes quando um serviço externo estiver indisponível.
- Não alterar banco remoto, configuração de produção ou permissões sem uma revisão específica.
- Priorizar fluxos completos e verificáveis em vez de grandes quantidades de telas ou módulos vazios.

## 8. Princípio de produto

**O MonOpSys deve conectar contexto técnico a uma operação responsável e rastreável.** O operador precisa entender o que aconteceu, quem é afetado, qual cliente/serviço está envolvido, quem deve agir, qual procedimento é recomendado e o que foi efetivamente executado — sem confundir recomendação, tentativa e resultado.
