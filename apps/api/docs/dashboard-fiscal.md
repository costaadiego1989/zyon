# Parecer sobre as páginas fiscais

Manter as rotas separadas. O nome “Configurar emissão fiscal” no menu Integrações ajudaria a distinguir a preparação do emissor da consulta em Vendas. Preservar os atalhos para corrigir pendências a partir da lista e do detalhe.

| Página                       | Proprietário e administrador                                                                                  | Equipe     | Sem perfil resolvido |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------- | -------------------- |
| Integrações · Emissão fiscal | Conectar, inspecionar e ativar o emissor, preparar e confirmar perfis, verificar fontes de pagamento          | Sem acesso | Sem acesso           |
| Vendas · Notas fiscais       | Consultar e filtrar documentos, abrir um pedido, acessar configuração                                         | Sem acesso | Sem acesso           |
| Detalhe da nota              | Consultar, baixar documento e, conforme estado e ambiente, reconciliar, reprocessar ou solicitar cancelamento | Sem acesso | Sem acesso           |

O ambiente e os avisos de configuração aparecem nas duas áreas para contextualizar a operação. Ativar uma conexão prepara a emissão. O ciclo de cada documento pertence ao fluxo de venda e aparece no detalhe. O acesso ao painel não garante autorização do emissor para executar uma ação.

Verificação local em permissions.ts, DashboardShell, nav-config e nos metadados de proteção dos controladores de configuração e notas. FIS-01 verifica os papéis por rota. A revisão não realizou operações fiscais externas.
