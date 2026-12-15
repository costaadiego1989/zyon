# Emails de entrega digital e boas-vindas

## Complemento: download na interface

O candidato foi reconciliado com a revisão efetivamente servida `2a783982c7147a84277fdae9ad4081abe788dfe6`, preservando as funcionalidades de serviços e documentos fiscais desse pacote. O `APP_VERSION` configurado no serviço estava desatualizado; não foi usado como base final.

O produto digital informa que não requer frete, tanto no cartão quanto na página detalhada. O checkout consulta os acessos somente depois da confirmação e repete a consulta por até 18 segundos para aguardar a projeção do pedido. A área de pedidos do comprador mostra nome, prazo e botão de download, com tratamento de erro e nova tentativa.

As duas rotas têm cache privado desabilitado. O acesso de comprador exige identidade vinculada à sessão do pedido, loja e pedido correspondentes; o acesso de checkout exige token embed vinculado à sessão, permissão de leitura de pagamento e pagamento daquela sessão/loja. Nenhuma rota devolve o endereço original do arquivo ou contatos do comprador. Ambas aplicam a mesma política usada no download: pagamento aprovado pelo valor integral, pedido válido, acesso ativo e não expirado, sem reembolso concluído. O endpoint de download revalida essas condições ao abrir o link.

Os testes focados cobrem essas restrições, links assinados e fluxos de cadastro/email. A validação do pacote Linux e a compra completa na versão publicada continuam sendo gates de publicação/aceite; resultados locais não substituem essas provas.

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
