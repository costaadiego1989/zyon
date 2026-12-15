# Por que o Escala mostra 34 sessões

O valor vem da configuração padrão do código em billing-plans.ts. Um teto positivo em VOICE_GUARD_SCALE_SESSION_CAP ou VOICE_GUARD_GROWTH_SESSION_CAP prevalece. A configuração do ambiente publicado e as faturas reais não foram verificadas. Nenhum limite comercial foi alterado.

O cálculo local usa cinco minutos com metade do tempo de cada lado. São 1.500 tokens de áudio de entrada a US$ 32 por milhão e 3.000 de saída a US$ 64 por milhão. Isso resulta em US$ 0,24. A provisão de 20% eleva o custo considerado a US$ 0,288. Dividir US$ 10 por esse valor e descartar a fração resulta em 34.

| Plano   | Mensalidade padrão em R$ | Verba de voz em US$ | Sessões padrão | Saldo da verba em US$ com uso integral a 2 / 5 / 10 min |
| ------- | -----------------------: | ------------------: | -------------: | ------------------------------------------------------- |
| Free    |                        0 |  Sem verba definida |              0 | Voz desativada                                          |
| Starter |                      179 |  Sem verba definida |              0 | Voz desativada                                          |
| Growth  |                      449 |                   5 |             17 | 3,0416 / 0,104 / −4,792                                 |
| Escala  |                      749 |                  10 |             34 | 6,0832 / 0,208 / −9,584                                 |

A duração de equilíbrio com uso integral é de aproximadamente 306 segundos nos dois planos. A dez minutos caberiam 8 e 17 sessões. Os cenários de 2 e 10 minutos são ilustrativos. Faltam a mediana e o p95 medidos. A proteção atual força um mínimo de uma sessão com custo positivo, ainda que a verba residual seja insuficiente.

O guard consulta a assinatura vinculada e conta admissões de voz por loja desde o início do mês UTC. Se várias lojas compartilharem a assinatura, o custo agregado poderá exceder a provisão. Conferir também tentativas interrompidas contra admissões e consumo real.

Para calcular a margem comercial, conciliar custos faturados e medidos na mesma competência, moeda e modalidade. Dividir o gasto por sessões e, separadamente, por interações. Deduzir da receita líquida impostos, pagamentos, infraestrutura, IA de texto e demais custos sem duplicar áudio. Reservar a margem alvo e converter o restante pelo câmbio efetivo. O limite sustentável seria a parte inteira desse saldo em dólares dividida pelo custo conservador por sessão, com mínimo zero. Sem faturas, câmbio, volume por assinatura, demais custos e margem alvo, o saldo da tabela mede apenas a verba de voz. Recomenda-se manter as quotas até concluir essa conciliação.
