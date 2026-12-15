# Pós-venda

Prova local de 15/12/2026 com agendamento e transporte simulado. A suíte cobre o evento de entrega do pedido, atrasos configurados, campanhas desativadas, reembolso, consentimento revogado, seleção de canal e falha de modelo.

| Evidência por mensagem | Interpretação |
| --- | --- |
| pending ou processing | Agendada ou em processamento |
| sent com canal e providerMessageId | Aceita pelo transporte. O identificador permite investigar o envio |
| failed | Falha explícita. Verificar failureReason |
| unknown | Aceite incerto, inclusive timeout ou identificador ausente. Evitar reenvio automático |
| cancelled ou skipped | Cancelada antes do envio ou sem canal elegível |

O contrato ScheduledMessage não possui estado delivered. Não há comprovante de entrega ao destinatário nesta prova. A entrega do pedido que inicia a sequência é independente da entrega da mensagem. A confirmação real exige um recibo do provedor correlacionado à loja, ao canal e ao identificador da mensagem.
