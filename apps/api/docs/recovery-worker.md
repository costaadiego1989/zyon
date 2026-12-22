# Agendamento da recuperação

A migração `20261221235000_recovery_schedule` deve preceder a nova API. Ela instala os gatilhos e grava as tarefas existentes sem disparar mensagens. O PostgreSQL é a fonte dos prazos. O Redis continua atendendo os fluxos que já o utilizam.

## Execução

Sem configuração extra a API consome a fila. Para escalar separadamente, iniciar `pnpm --dir apps/api start:recovery-worker` com o mesmo build, banco, segredos e variáveis dos canais da API. O processo não atende HTTP. Conferir `recovery_worker_ready` e o atraso da fila antes de definir `RECOVERY_WORKER_MODE=external` em todas as réplicas web. Para voltar ao modo integrado, remover a variável nas APIs e então encerrar o processo separado com SIGTERM. Aguardar o término das chamadas em andamento. Evitar rodar a versão antiga da API simultaneamente por tempo prolongado.

Cada consumidor consulta o índice de lojas prontas a cada 60 segundos, com 15 segundos para inatividade do WhatsApp. Enquanto houver trabalho vencido o consumidor prossegue sem esperar o próximo intervalo. Há até quatro verificações simultâneas de inatividade, uma de preparação de modelos e duas por tipo restante por processo. Ajustar o número de processos de acordo com o pool disponível. A API em modo externo continua registrando eventos, inclusive durante indisponibilidade dos consumidores.

A primeira recuperação exige cinco minutos sem interação, respeitando a espera maior do WhatsApp configurada pela loja. Os outros prazos são 24 e 72 horas após o primeiro aceite. O aviso de inatividade só vale por 90 segundos após o prazo da loja. A vitrine continua com seu temporizador no navegador.

## Operação

Consultar a fila sob demanda, sem expor identificadores ou dados de contato.

```sql
SELECT kind, count(*) AS vencidas,
       timezone('UTC',now()) - min(due_at) AS maior_atraso, max(failures) AS falhas
FROM recovery_schedule
WHERE available_at <= timezone('UTC',now())
GROUP BY kind;
```

Investigar crescimento persistente do atraso, falhas de reserva ou `recovery_queue_unavailable`. Em falha de infraestrutura, a nova verificação usa espera crescente de 5 segundos até 5 minutos. A reserva expira em 30 segundos para o aviso de inatividade e em 2 minutos nas outras tarefas. Enquanto a verificação estiver em andamento, o processo renova a reserva a cada 10 e 40 segundos, respectivamente. A autorização de envio continua sob controle do canal. A confirmação da tarefa exige o mesmo token. Estados de envio incerto seguem a conciliação do canal. Não liberar reservas de envio manualmente.
