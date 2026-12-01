# Contextual content review

Zod e JSON Schema validam estrutura, tipos, versões e limites. A revisão contextual compara o candidato integral com o pedido e os fatos atuais do backend. Nenhuma dessas etapas autoriza desconto, frete, pagamento, autenticação ou ativação de experimento: essas decisões continuam nos serviços de negócio.

## Runtime contract

`semantic-review.ts` recebe um envelope versionado com lojista, sessão, contexto, candidato, política e evidências identificadas por entidade. O provedor recebe instruções do servidor e esses dados em mensagens separadas. A resposta precisa concluir sem ferramentas ou recusa, conter uso medido e respeitar o contrato e o identificador da revisão. Referências desconhecidas, entidades incompatíveis, alteração do contexto, incerteza e falhas impedem a entrega do candidato.

A revisão tem uma tentativa e um prazo compartilhado para transporte e contabilização. Não reescreve o candidato nem inicia outra geração ao falhar. Os fluxos usam seu fallback, erro ou encaminhamento existente. Operações de backend concluídas antes da revisão conservam seus resultados canônicos.

Os provedores compatíveis recebem JSON mode e a descrição do contrato. A validação local continua obrigatória; isso não estabelece suporte universal a strict Structured Outputs no provedor.

## Integration boundaries

- Storefront, microcopy e nudges recebem fatos das chamadas efetivamente executadas; promoção listada não comprova elegibilidade ou aplicação.
- Checkout revisa a narrativa com carrinho, condições autorizadas e resultados concluídos. Navegação e coleta canônicas permanecem determinísticas.
- Suporte usa evidências autorizadas de FAQ, RAG e pedido. Recuperação e pós-venda preservam o ciclo de rascunhos e templates.
- Hipóteses exigem revisão antes do cache e da persistência. Recibos do servidor vinculam a proposta ao contexto; aprovação humana continua separada.
- Publicação de estratégia e preparação de prompts revisam fora das transações. O estado atual e as permissões são conferidos novamente antes da gravação.

O runtime de estratégia tem uma reserva imutável de revisão por turno. Geração e revisão entram nos mesmos limites globais, de provedor, execução e sessão. Uso incerto mantém o valor reservado. As migrações aditivas correspondentes estão nos dois diretórios Prisma de migração; o bootstrap do banco descartável de teste não comprova replay do histórico de produção.

Scanners lexicais legados conservados para caracterização offline não são provas de compreensão. Regex técnica de ID, formato ou placeholder continua apropriada. Esta migração cobre os fluxos auditados; não converte classificação de intenção ou toda transformação de texto do repositório em revisão por LLM.

## Evaluation

O corpus versionado contém três mensagens legítimas e seis afirmações indevidas identificadas na auditoria. `semantic-review-regression.spec.ts` usa vereditos explicitamente rotulados: comprova transporte, contrato, contexto e controle de entrega, sem medir a precisão de um modelo.

O comando abaixo apenas lista os casos, com zero chamadas externas:

```powershell
node --loader ./apps/api/tests/ready-prod-loader.mjs apps/api/tests/evaluate-semantic-review.mjs
```

Uma execução real usa o mesmo comando com `--confirm-paid-evaluation`, credenciais configuradas pelo operador e autorização separada para o custo. Não faz parte dos testes locais. Mesmo uma execução correta dos nove casos não comprova precisão geral nem autoriza publicação.
