# Lembretes visuais de carrinho

A seleção de modelos continua seguindo a revisão aprovada por loja e etapa. Cada revisão de texto pode ter uma versão com imagem na mesma conta da Meta. O envio usa uma única mensagem. As etapas que compartilham o mesmo texto aprovado podem usar o mesmo modelo visual.

## Preparação

1. Em apps/api, execute `node --loader ./tests/ready-prod-loader.mjs scripts/prepare-recovery-visual.mjs revisions.json`. A entrada é uma lista de revisões com name (nome do modelo Meta já aprovado), body (texto com variáveis semânticas) e meta_body (texto posicional aprovado).
2. Revise o rascunho. O modelo usa a categoria MARKETING, idioma pt_BR, cabeçalho IMAGE e corpo com a lista dos produtos e o subtotal antes da mensagem original. O script não faz chamadas externas.
3. Com autorização do responsável, cadastre o modelo na conta da loja usando exatamente o nome e o texto gerados. No gerenciador da Meta anexe uma imagem de produto como amostra. Para cadastro por API, o exemplo header_handle precisa receber o identificador de upload dessa amostra. Nunca use dados de clientes como exemplo.
4. Aguarde a aprovação. A leitura normal dos modelos confere nome, idioma, categoria, conteúdo e tipo de cabeçalho. Não é preciso substituir o modelo de texto. Uma alteração de revisão requer a versão visual correspondente.
5. Para voltar ao texto, pause apenas a versão visual na Meta. O sistema também mantém o texto se não encontrar fotos válidas ou se o upload falhar antes do disparo. Uma resposta incerta após o disparo impede nova tentativa por outro canal.

A composição usa no máximo três fotos. O subtotal soma todas as linhas em centavos, antes do frete e de descontos gerais. O link abre a compra atual, com os valores recalculados no checkout.

## Inatividade no WhatsApp

A figurinha idle-v1.webp acompanha a mensagem de inatividade após a aceitação do texto. A automação verifica novamente a sessão antes de enviar a figurinha. A exportação GIF é para prévia. Para gerar os formatos novamente, execute `node assets/whatsapp/idle-source/render.mjs` com FFmpeg no PATH. Mudanças visuais requerem um novo nome versionado por causa do cache.
