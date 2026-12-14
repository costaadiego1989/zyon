# Emails de entrega digital e boas-vindas

O email digital anterior era um fragmento HTML sem o layout transacional nem a identidade da loja. O novo template usa o mesmo vocabulário visual dos emails de acesso: cartão de conteúdo, espaçamento, botão, alternativa de link, versão em texto e rodapé. A entrega passa `merchantId` ao transporte para resolver logo, nome, CNPJ e links da loja com o mecanismo existente.

O cadastro por senha e o cadastro social de lojistas, além do cadastro explícito de compradores, agendam `account.welcome.requested`. A fila usa identidade determinística por conta e público. Login repetido não agenda outra mensagem. O listener resolve o destinatário a partir da conta persistida e exige aceitação do provedor. A mensagem de comprador usa a identidade da loja quando o cadastro informa seu contexto; fora dele, usa Zyon. A mensagem do lojista usa Zyon e leva à configuração inicial.

O agendamento acontece depois da persistência do cadastro. Falhas de agendamento são registradas sem desfazer a conta; depois do agendamento, o outbox existente assume o processamento e as tentativas. Não existe envio retroativo para contas anteriores.

## Validação

- 16 testes focados aprovados: template, links, escape de HTML, identidade da loja, contexto do destinatário, cadastro por senha/social e login repetido.
- Prova no PostgreSQL de homologação com os módulos candidatos: novo comprador, evento único mesmo após repetição do agendamento e execução do listener com transporte capturado. Transação revertida; nenhuma conta sintética permaneceu.
- Três prévias enviadas ao email autorizado, com status `delivered` verificado no provedor. O email original de download teve recebimento e abertura do PDF confirmados pelo comprador.
- Capturas dos três templates em desktop e 390 px, sem transbordamento horizontal.
- O cliente Prisma local compartilhado não correspondia ao schema deste checkout. O typecheck final usa cliente gerado isoladamente a partir do schema do candidato, sem alterar o cliente do workspace principal.
- Typecheck do código da aplicação aprovado com as exclusões de `tsconfig.build.json`, dependências dos pacotes resolvidas para o mesmo checkout e cliente Prisma isolado.
- A checagem geral que inclui os test runners ainda aponta dois erros em fixtures de WhatsApp não alteradas: `route-to-session.session-anchor.spec.ts:89` e `submit-template-package.spec.ts:21`. Isso não é um resultado verde de toda a suíte do repositório.

## Publicação e limites

Este candidato ainda não foi publicado. As prévias foram enviadas usando o transporte configurado em homologação e os templates candidatos renderizados separadamente. A prova transacional de cadastro não substitui a validação de um cadastro HTTP após publicação.

A validação funcional de produtos digitais está documentada em `C:/Users/Admin/Desktop/AACP/.audit/digital-homolog-20261214/validacao-com-prints.html`. Permanecem pendentes a correção da comunicação de frete no produto publicado, o download na confirmação e na área do comprador, a compra integral pela UI e o envio de WhatsApp após renovação da conexão expirada. Produção não foi alterada.
