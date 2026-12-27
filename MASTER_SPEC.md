# MonOpSys — especificação mestre

Este arquivo é o ponto de entrada para a especificação do produto. A visão anterior chamada OpsPilot/MonsYs foi consolidada e atualizada para **MonOpSys**. Não usar este documento como autorização para reescrever a stack ou implementar todos os domínios de uma vez.

## Documentos normativos do projeto

1. **[Visão de produto e arquitetura](docs/product-architecture.md):** propósito, segmentos, modelo organizacional, domínios, decisões técnicas, segurança e distinção entre implementado e planejado.
2. **[Roadmap incremental](docs/roadmap.md):** marcos, critérios de saída e ordem de priorização.
3. **[Revisão técnica](docs/engineering-review-2026-11-11.md):** evidências e limitações técnicas levantadas na revisão.
4. **[Contrato do banco](docs/database-schema-contract.md):** contrato conhecido do schema.
5. **[Arquitetura de autenticação e segurança](docs/security-auth-architecture.md):** fronteiras e controles existentes/necessários.
6. **[Migração para Neon](docs/neon-migration.md):** procedimento e limites para validação de banco remoto.
7. **[Runtime standalone](docs/standalone-runtime.md):** execução local em containers.

## Objetivo de produto

Construir uma plataforma SaaS multiempresa para NOC/MSP e TI interna que conecte sinais técnicos e solicitações a eventos, incidentes, atendimento, procedimentos, equipes, evidências e métricas operacionais. O diferencial é a rastreabilidade e a execução responsável, não a quantidade de dashboards ou integrações.

## Decisões técnicas atuais

- Frontend: React + TypeScript + Vite.
- Backend: Node.js + TypeScript, preservando os runtimes atuais Vercel e standalone.
- API: REST.
- Banco: PostgreSQL; Neon é o provedor preferencial, sem presumir que produção esteja validada nele.
- Autenticação: Better Auth.
- Arquitetura: monólito modular.
- Testes: Vitest, integração com PostgreSQL descartável e smoke tests.
- Não introduzir NestJS, Express, Redis, microsserviços, novo ORM ou migração de hospedagem sem necessidade demonstrada.

## Princípios inegociáveis

- Segurança, isolamento multi-tenant e autorização no servidor.
- Organização operadora distinta de cliente atendido em cenários MSP.
- Histórico e auditoria para mudanças e ações operacionais.
- Nenhuma execução arbitrária remota por padrão.
- IA futura apenas assistiva, sem autoridade para ações críticas.
- Implementação incremental, testada e documentada.
- O código e os resultados de testes definem o estado real; documentação não transforma itens planejados em funcionalidades existentes.

## Primeiro fluxo de produto a completar

Evoluir a fundação atual para um fluxo verificável: agente autenticado envia heartbeat; o backend registra telemetria; regras geram eventos; eventos elegíveis originam incidentes; operador acompanha e atualiza o incidente com histórico e evidências. Antes de ampliar o escopo, consolidar idempotência, ciclo de vida, isolamento e integridade relacional.

## Estado

Consulte README.md e docs/roadmap.md para o estado e as próximas entregas. O produto continua em desenvolvimento e não deve ser descrito como NOC/MSP completo nem como produção homologada até haver evidência de ponta a ponta.
