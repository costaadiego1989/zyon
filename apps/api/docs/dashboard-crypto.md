# Pagamentos em USDC

Revisão local de 15/12/2026. Referências em payment/infrastructure, payment/application e widget_v2/ChatBlocks. São contratos internos testados com dados sintéticos. Nenhuma carteira assinou, nenhum RPC real foi consultado e nenhum valor foi movimentado.

| Rede    | Produção | Teste | Resultado local                                              |
| ------- | -------- | ----- | ------------------------------------------------------------ |
| Polygon | 137      | 80002 | USDC, seis casas, endereços de contrato iguais aos do painel |
| Base    | 8453     | 84532 | USDC, seis casas, endereços de contrato iguais aos do painel |

PAY-01 compara os quatro contratos com PaymentConnectionsPage e verifica destino, valor unitário sem discriminador e validade configurada de 900 segundos. A cotação sem prazo configurado usa 24 horas. O widget orienta o uso da MetaMask e envia as transferências para os destinos cotados. Faltam provas de extensão, dispositivos móveis, troca de rede e assinatura. O endereço de tesouraria da plataforma é exigido com taxa. O total e as parcelas usam discriminadores atômicos distintos por intenção. Portanto há risco de diferença entre o total exibido e a soma transferida. Conferir a soma antes de liberar.

| Cenário                                                     | Efeito observado e limite                                                                                                                                                    |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sem recibo, revertida, confirmações insuficientes, expirada | PAY-02 recusa a verificação. A falha do verificador mantém a reserva em aberto no caso de uso.                                                                               |
| Aceita                                                      | ConfirmCrypto aprova a intenção e chama o checkout uma vez com os hashes. A gravação do pedido final em PostgreSQL não foi exercitada nessa prova.                           |
| Repetida                                                    | A intenção aprovada retorna sem refazer o checkout. Outra intenção não pode reutilizar o hash.                                                                               |
| Bloco divergente ou falha RPC                               | fiscal-crypto-receipt recusa bloco incoerente e não reaproveita recibo após falha geral. Metadado fiscal opcional indisponível não invalida transferência verificada.        |
| Reorganização                                               | A conferência por hash e número não comprova que o bloco continua canônico. Não há prova de reversão após aprovação nem reconciliação automática de reservas nessa situação. |
| Cancelamento e estorno                                      | PAY-03 repete o cancelamento sem alterar requires_action. Não há cancelamento pelo adaptador. O estorno de USDC requer ação manual nas duas redes.                           |

As provas usam o verificador com RPC simulado e, separadamente, a confirmação com repositório de teste. As lacunas exigem validação antes de qualquer conclusão sobre operação real.
