# SEO e GEO da Zyon — implementação isolada

Data de referência: 29/11/2026, America/Sao_Paulo.

## Ambiente e origem

Trabalho realizado em `C:\tmp\zyon-web-seo-geo-20261129`, branch `feat/web-seo-geo-20261129`. O checkout principal não foi usado para alterações.

A branch partiu de `origin/master` em `470075802e2331248b3c28096775ae23aa441fcb`. Como o Git remoto continha uma versão anterior da landing, os arquivos atuais de `apps/web` do workspace principal foram capturados em uma cópia estável e registrados no commit `656e23e1`. Esse commit é a base de comparação das melhorias; não representa uma publicação feita por esta tarefa.

A cópia excluiu credenciais, `.vercel`, uploads e ferramentas locais. O manifesto da origem está em `../../.task/baseline-manifest.json`. A implementação e seus arquivos de publicação ficam em `apps/web`; nenhuma mudança de API, dashboard, billing ou CI do monorepo é necessária para compilar o site.

## O que mudou

- Oferta de teste alinhada em português, inglês e espanhol, nos guias, metadados, schema e arquivos de descoberta: **7 dias**, seguidos de Starter, Growth ou Scale.
- Página `/planos` com preços, pagamento anual, taxas separadas e capacidade dos planos. As ofertas estruturadas apontam para destinos e fragmentos existentes.
- Páginas `/sobre` e `/como-funciona` com identidade da empresa, contato, método editorial, etapas do produto e exemplo didático de margem.
- Nove guias com resposta direta à consulta, fontes visíveis, autoria organizacional vinculada, data de atualização e ligações ao funcionamento e às condições do produto. Exemplos não são apresentados como resultados de clientes.
- Grafos JSON-LD consistentes de Organization, WebSite, WebPage, Article e BreadcrumbList, com IDs estáveis. Não foram criadas avaliações, estrelas, estatísticas ou certificações fictícias.
- Títulos dos guias revisados para descrever melhor a intenção de cada página; descriptions e títulos sociais acompanham o conteúdo.
- Navegação conectada às 20 páginas canônicas; política de cookies e informações institucionais passaram a ter links internos. Corrigido o destino inexistente `#painel`.
- Textos visíveis, nomes acessíveis e respostas dinâmicas em inglês e espanhol. Mensal/anual, simulação de margem, painel e categorias de integração preservam o idioma escolhido.
- Favicon, marca Meta e arte da marca otimizados. Os três arquivos novos somam cerca de 20 KB, contra aproximadamente 1 MB transferido pelos recursos que substituem na primeira coleta.
- Trabalho de animação abaixo da primeira tela adiado; títulos preparados perto da região visível. O canvas pausa fora da tela e, no toque, em repouso após a abertura. A primeira fonte crítica é pré-carregada.
- Nomes acessíveis de controles e links corrigidos. A chamada de voz não é enfileirada sem ativação do usuário.
- Build independente do antigo `attention.html` externo ao projeto. `dist/` contém só o site publicável, sem fontes de geração, credenciais ou a página legada de `public/`.
- Cache longo apenas para arquivos com fingerprint; URLs HTML sem `.html` e sem barra final; arquivo de preços em texto declara a página canônica por HTTP Link na configuração da Vercel.

## Fonte dos dados e geração

`content/site.json` contém a identidade pública, os valores e as condições numéricas de referência. Os valores foram extraídos da versão atual do site: Starter R$ 179/mês, Growth R$ 449/mês, Scale R$ 749/mês; desconto anual de 15%; taxas da loja de R$ 1,99, R$ 1,49 e R$ 0,99 por compra confirmada; serviço ao comprador de R$ 0,99 por compra. Isso é um catálogo editorial versionado, não uma consulta em tempo real ao Stripe ou a outro provedor.

Ao alterar condições comerciais, confira também a regra vigente no sistema de cobrança e revise as descrições e traduções. O build sincroniza catálogo de preços, cards, schema, página de planos e arquivos de descoberta, mas não altera uma assinatura nem a configuração de um provedor.

Arquivos principais:

- `templates/home.html`: estrutura e identidade visual da landing.
- `locales/marketing.json`, `locales/en.json`, `locales/es.json` e `locales/attention.*.json`: traduções. Textos completos são substituídos uma vez, sem trocas parciais que corrompem palavras.
- `assets/attention-runtime.js`: comportamento e animações. O build cria o nome com fingerprint e atualiza as páginas.
- `content/guides.json`: consultas, respostas diretas, metadados e referências dos guias.
- `content/pages.mjs`: conteúdo das novas páginas institucionais e comerciais.
- `scripts/build-site.mjs`: geração das páginas, sitemap, `llms.txt`, `pricing.md`, cópia para `dist/` e execução do gate SEO.
- `scripts/check-seo.mjs`: validação do resultado efetivamente emitido.

O build é determinístico para a mesma fonte e configuração. As datas vêm de `content/site.json`; nenhuma data muda apenas porque um novo build foi executado. Datas de publicação originais dos artigos são preservadas. O arquivo `.gitattributes` e a normalização dos scripts evitam fingerprints diferentes apenas por quebras de linha de Windows/Linux.

## Como compilar e conferir

Sem instalar dependências para o build estático:

```powershell
cd C:\tmp\zyon-web-seo-geo-20261129\apps\web
node scripts/build-site.mjs
node scripts/check-seo.mjs
node scripts/sync-billing-plans.mjs --check
node scripts/preview.mjs
```

A prévia fica em `http://127.0.0.1:43829`; outro porto pode ser passado como argumento a `preview.mjs`. O servidor é local e serve somente o diretório compilado.

A Vercel deve usar a raiz `apps/web`, comando `node scripts/build-site.mjs`, instalação vazia e diretório de saída `dist`, conforme `vercel.json`. A publicação não foi executada por esta tarefa.

O verificador examina as 20 URLs do sitemap e o conteúdo estático: canonicals, H1, duplicação de título/description, links e fragmentos, recursos, fingerprint dos scripts, reciprocidade de idioma, campos dos artigos, preços no HTML e no schema, ofertas com destinos reais, condições nos arquivos de descoberta e ausência de fontes/credenciais no diretório publicável. Um erro interrompe o build.

## Evidências de validação

Os resultados completos ficam na pasta local `../../.task/evidence/`, junto do relatório de origem e de preservação. As evidências de navegador são leituras e interações locais; não criam compras nem enviam mensagens.

- Build e gate: 20 páginas emitidas, 20 alcançáveis por links internos, sem erros de validação.
- Navegador: 28 cenários, cobrindo 20 páginas desktop, sete móveis e a home sem JavaScript. Nos três idiomas foram exercitados limites da margem por teclado, mensal/anual, destino dos links de contratação, categorias de integração e abertura/fechamento do painel.
- Capturas da home e das novas páginas em desktop e mobile, com verificação de transbordamento horizontal.
- Duas gerações consecutivas comparadas por hash para verificar determinismo.
- Manifesto final comparado com a origem para verificar que os arquivos do checkout principal não foram modificados por esta tarefa.

Comparação Lighthouse 13.6.0 em Edge, móvel, CPU 4× e rede simulada, na mesma máquina e em previews locais isolados:

| Indicador | Fonte anterior | Implementação medida |
|---|---:|---:|
| Desempenho | 61/100 | 86/100 |
| SEO básico | 100/100 | 100/100 |
| Acessibilidade automatizada | 94/100 | 97/100 |
| Boas práticas automatizadas | 81/100 | 100/100 |
| LCP | 3,7 s | 1,4 s |
| Total Blocking Time | 1.530 ms | 540 ms |
| Speed Index | 3,5 s | 2,4 s |
| CLS | 0,001 | 0, arredondado |

Uma medição intermediária da implementação marcou 74/100, antes de impedir o desenho do canvas fora da tela. Todos os relatórios foram mantidos. São medições de laboratório sujeitas a variação, não Core Web Vitals de usuários reais. Os números de produção da auditoria original usam condições diferentes e não foram misturados nessa comparação.

A nota 97 de acessibilidade não representa uma auditoria WCAG completa. O Lighthouse ainda sinaliza contraste em alguns botões; o botão do cabeçalho, inspecionado no estado final, apresenta texto escuro sobre o verde da marca. Esse alerta deve ser separado dos erros de nome acessível que foram corrigidos e de qualquer conclusão sobre conformidade geral.

## GEO: o que foi implementado e como medir

O trabalho facilita encontrar, ler e citar informações corretas: respostas diretas nos guias, uma entidade empresarial consistente, páginas de funcionamento e preços, fontes identificadas e informações comerciais iguais nos formatos HTML e texto. `llms.txt` e `pricing.md` são formatos suplementares de consulta; não são requisitos do Google nem garantem citações.

A política existente de `robots.txt` foi preservada: permite rastreamento por wildcard e bloqueia a área legada `/public/`. Não foram adicionadas listas de bots que substituam acidentalmente as regras gerais nem alterações na escolha de permitir crawlers de treinamento.

Não há alegação de que ChatGPT, Gemini, Perplexity ou outro produto já passou a recomendar a Zyon. Após a publicação, a medição deve registrar:

1. URL e estado de indexação no Search Console; se necessário, inspeção da URL e dados do Bing Webmaster Tools.
2. Cliques, impressões e pares consulta/página com linha de base e período de comparação.
3. Perguntas fixas em cada mecanismo de IA, com data, idioma, superfície usada, resposta, URLs citadas e exatidão de preço/condição.
4. Separadamente: citação da página, menção da marca, inclusão em lista de opções e recomendação. Uma não comprova as outras.

Perguntas iniciais para a medição:

| Idioma | Pergunta | Fonte esperada para conferir a resposta |
|---|---|---|
| PT | O que é a Zyon e para quem ela serve? | `/sobre` |
| PT | Quanto custa a Zyon e quais são as taxas? | `/planos` |
| PT | A Zyon tem plano gratuito permanente? | `/planos#teste` |
| PT | Como a Zyon protege a margem de uma loja? | `/como-funciona#regras` |
| PT | A integração com WhatsApp precisa de habilitação? | `/integrar-whatsapp-loja-virtual` |
| EN | What is Zyon and how does its free trial work? | `/en`, `/planos` |
| EN | Does Zyon let AI offer any discount? | `/en`, `/como-funciona#regras` |
| ES | ¿Cuánto dura la prueba de Zyon y qué planes ofrece? | `/es`, `/planos` |
| ES | ¿Cómo se conectan el catálogo, la IA y el checkout en Zyon? | `/es`, `/como-funciona` |

As perguntas são um plano de verificação, não resultados observados. Não foram programadas consultas recorrentes, submissões ao índice ou comunicações externas.

## Referências utilizadas

- [Google: recursos de IA e seu site](https://developers.google.com/search/docs/appearance/ai-features) — fundamentos SEO, conteúdo textual e coerência de dados estruturados; sem necessidade de arquivo ou schema especial para AI Overviews.
- [Google: versões localizadas](https://developers.google.com/search/docs/specialty/international/localized-versions) — relações de idioma e retorno entre versões.
- [Google: diretrizes de dados estruturados](https://developers.google.com/search/docs/appearance/structured-data/sd-policies) — marcação coerente com o conteúdo visível.
- [Google: mudanças de URL e migrações](https://developers.google.com/search/docs/crawling-indexing/site-move-with-url-changes) — fonte do guia de migração.
- [OpenAI: crawlers](https://developers.openai.com/api/docs/bots) — distinção entre busca, recuperação pelo usuário e treinamento.
- [Meta: WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform) — referência dos guias sobre o canal.
- [Vercel: configuração estática](https://vercel.com/docs/project-configuration/vercel-json) — build, saída estática, headers e URLs.

Elegibilidade a resultados enriquecidos, indexação, crescimento de tráfego, autorização de conta Meta e funcionamento de uma compra real continuam sendo evidências distintas das verificações locais desta entrega.
