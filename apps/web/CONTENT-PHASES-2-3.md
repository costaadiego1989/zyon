# Conteúdo, ferramentas e fontes: fases 2 e 3

Referência editorial: 29/11/2026, America/Sao_Paulo.

Implementação em `C:\tmp\zyon-web-content-phase2-3-20261129`, branch `feat/web-authority-content-20261129`, a partir da versão publicada `a5abe02f`. O código final está no commit `90c08535784072b67c5cb21d6a37dde041ba6d31`. Foram acrescentadas 11 páginas: três ferramentas/referências e oito artigos. O artigo principal existente passou a reunir dez guias, incluindo dois anteriores.

## Entregas públicas

| Entrega | URL |
|---|---|
| Calculadora de custo do WhatsApp Business | https://www.zyon-payments.com.br/calculadora-custo-whatsapp-business |
| Oito estatísticas de WhatsApp e IA em 2026 | https://www.zyon-payments.com.br/estatisticas-whatsapp-ia-2026 |
| Glossário com 24 termos | https://www.zyon-payments.com.br/glossario-ecommerce-agentico |
| Página principal com dez guias relacionados | https://www.zyon-payments.com.br/como-vender-pelo-whatsapp-com-ia |
| Meta Business Agent ou agente da loja | https://www.zyon-payments.com.br/meta-business-agent-ou-agente-da-loja |
| Zyon ou Nuvemshop | https://www.zyon-payments.com.br/zyon-ou-nuvemshop |

Os outros seis artigos novos abordam custo total, catálogo, recuperação de carrinho, checkout e pagamento, transferência humana e métricas. Os dois guias anteriores de chatbot e integração receberam ligações de retorno à página principal. A Biblioteca, o sitemap e `llms.txt` dão acesso ao conjunto.

## Calculadora e evidência tarifária

A origem é a [documentação técnica da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), com tabela vigente desde 01/10/2026, consultada em 29/11/2026. Quatro arquivos ligados diretamente pela documentação foram obtidos: listas e faixas de volume em BRL e USD. Os hashes SHA-256 e as URLs originais estão em `content/whatsapp-rates.json`. A extensão dos links era CSV, mas os conteúdos recebidos eram planilhas XLSX; foram lidos os valores reais das células do Brasil e das seis faixas subsequentes.

| Categoria | BRL por mensagem | USD por mensagem |
|---|---:|---:|
| Marketing | 0,3217 | 0,0625 |
| Utilidade, tarifa inicial | 0,0350 | 0,0068 |
| Autenticação, tarifa inicial | 0,0350 | 0,0068 |
| Serviço | 0,0350 | 0,0068 |

Utilidade e autenticação aplicam faixas progressivas diferentes, sobre os totais mensais do portfólio no Brasil. A parcela de serviço simula um número comercial e permite informar a franquia efetivamente disponível, até 1.000 mensagens. Isenções FEP são informadas pelo usuário; a ferramenta não determina a elegibilidade nem reconstrói a cronologia da conta. A franquia disponível precisa corresponder ao volume restante que está sendo simulado.

A modalidade Meta Business Agent Platform é calculada separadamente: US$ 2 por milhão de tokens de entrada e saída, com processamento e entrega incluídos. A ferramenta não soma novamente serviço para essas respostas. O consumo por resposta e o câmbio são hipóteses editáveis; o valor inicial de R$ 5 por dólar não é cotação atual. O app WhatsApp Business e as outras modalidades de agente da Meta não devem ser confundidos com essa cobrança da plataforma.

A calculadora também aceita mensalidade do provedor, acréscimo sobre as mensagens tradicionais e outra IA adicional. Exibe a base de cálculo, detalhes por faixa, exemplo estático sem JavaScript, CSV e link com parâmetros no fragmento da URL. O CSV final conserva todos os parâmetros, inclusive isenções e franquia, e usa seis colunas regulares. Usa ponto como separador decimal e ponto e vírgula entre colunas.

O exemplo padrão soma R$ 461,70: marketing R$ 321,70, utilidade R$ 70 e serviço R$ 70. É uma simulação antes de impostos e parcelas adicionais. Não inclui mídia, chamadas, processamento de pagamentos, contratos específicos nem o preço variável do recurso de preço máximo da Marketing Messages API. Não é cotação de fatura de uma conta conectada.

Uma página comercial da Meta ainda apresentava regras anteriores de gratuidade e 72 horas. Foram usadas as regras da documentação técnica que explicitamente registra a vigência de outubro de 2026, incluindo serviço, utilidade e FEP de até sete dias em uma entrada elegível. Essa diferença é relevante para uma futura revisão: conferir a versão técnica, e não copiar uma página comercial sem verificar a data.

## Estatísticas e comparativos

Os dados são de dois levantamentos originais:

- [Super Panorama Mobile Time/Opinion Box, junho de 2026](https://pesquisas.mobiletime.com.br/download/36289/): coleta de 4 a 24 de março, amostra geral de 4.138 pessoas com smartphone, 16 anos ou mais. As bases específicas e a página do PDF acompanham cada indicador.
- [Pesquisa própria do Opinion Box sobre WhatsApp em 2026](https://blog.opinionbox.com/pesquisa-whatsapp-no-brasil/): coleta em julho, amostra geral de 1.000 usuários maiores de 18 anos, publicação em outubro.

A página não mistura bases nem transforma contato com empresa ou uso de IA em conversão de vendas. Os oito registros incluem definição, percentual, público, coleta, fonte e limite de interpretação. CSV e JSON preservam esses campos. A autoria dos levantamentos continua com seus responsáveis; a Zyon assina a compilação editorial.

Os comparativos reconhecem os recursos anunciados pelo [Meta Business Agent](https://about.fb.com/news/2026/06/meta-business-agent/) e pelo [Nuvem Chat](https://www.nuvemshop.com.br/solucoes/nuvem-chat). O texto declara a autoria da Zyon, apresenta condições em que vale manter a Nuvemshop ou usar uma oferta nativa e não inventa ausência de recurso em concorrentes. Não foi executado benchmark de conversão.

A página de planos da Nuvemshop apresentava quadros com referências diferentes à unidade de cobrança da IA. Para descrever a unidade atual, foi usada a página específica do Nuvem Chat, que explicita mensagem de IA e adicional do WhatsApp. As datas de consulta são visíveis. As assinaturas públicas, as taxas por compra e as tarifas por mensagem não foram tratadas como unidades equivalentes.

O glossário usa as especificações de [UCP](https://ucp.dev/documentation/core-concepts/), [ACP](https://www.agenticcommerce.dev/docs/concepts/architecture), [AP2](https://ap2-protocol.org/) e [MCP](https://modelcontextprotocol.io/docs/getting-started/intro). Não declara certificação nem habilitação da Zyon nesses canais por apenas explicar os protocolos.

## Compilação e verificações

```powershell
cd C:\tmp\zyon-web-content-phase2-3-20261129\apps\web
node scripts/build-site.mjs
node --test scripts/whatsapp-cost.test.mjs
node scripts/check-seo.mjs
node scripts/preview.mjs 43839
```

O build estático continua sem instalação de dependências. Uma cópia obtida por `git archive` compilou sem acesso ao checkout principal. Dois builds consecutivos produziram os mesmos 159 arquivos. Apenas o diretório `dist` é publicado; conteúdo de geração, scripts, credenciais e ferramentas locais são excluídos.

- Dez testes da calculadora: valores oficiais, exemplo trabalhado, zero, limites da franquia, FEP, faixas progressivas, tokens sem cobrança duplicada, provedor, entradas inválidas e CSV reproduzível.
- Gate SEO: 31 páginas canônicas e alcançáveis, metadados, links e fragmentos, artigos, fontes, catálogo existente e formatos de dados coerentes.
- Navegador: 51 cenários de páginas em desktop/mobile, idiomas e home sem JavaScript; 28 cenários das ferramentas em desktop, celular e largura de 320 px, incluindo CSV, compartilhamento, estado inválido, restauração, filtro do glossário e leitura sem JavaScript.
- Dados estruturados: Article e relações com a página principal, WebApplication para a calculadora, Dataset e distribuições para a compilação, DefinedTermSet e 24 DefinedTerm para o glossário. A marcação corresponde ao conteúdo visível.
- Inspeção visual e ausência de transbordamento horizontal nos tamanhos verificados. A calculadora mantém a estimativa acessível no celular por um resumo fixo com link para o resultado.

A publicação inicial do conjunto recebeu 44 verificações HTTP e 51 cenários públicos de navegação. O ajuste final do CSV alterou somente `assets/whatsapp-cost-core.mjs`; os 31 HTMLs e todos os outros recursos públicos permaneceram idênticos por comparação de bytes. As ferramentas foram revalidadas depois desse ajuste. As evidências detalhadas ficam em `../../.task/evidence/`.

Na implantação final, as 44 verificações HTTP passaram novamente, com correspondência dos arquivos servidos ao artefato e resposta 404 das fontes privadas. Os 28 cenários das ferramentas também passaram, incluindo a presença dos parâmetros no CSV final. A Vercel confirmou a implantação `READY` e o domínio apontando para essa revisão.

## Publicação e isolamento

Projeto Vercel: `zyon-agentic-checkout`, raiz `apps/web`. Implantação final: `dpl_FCt2bffx3QdAWmCstV5FyrDf9eCU`, promovida para `https://www.zyon-payments.com.br`. Código servido: `90c08535784072b67c5cb21d6a37dde041ba6d31`.

O trabalho ocorreu em worktree próprio. A comparação de 157 arquivos do web original não encontrou alterações. Nenhuma implantação de API, painel ou storefront, mudança de banco ou envio de WhatsApp foi iniciada nesta tarefa. Também não houve submissão ao índice, contato com jornalistas ou programação de consultas a mecanismos de IA.

Não há alegação de que as novas páginas já estejam indexadas, citadas por uma IA ou publicadas em um veículo. Esses resultados dependem de observação posterior. A entrega fornece páginas acessíveis, conteúdo e cálculos verificáveis, fontes, arquivos de dados e referências para citação.

## Sugestão de pauta para apresentação editorial

**Tema:** Quanto custa atender e vender pelo WhatsApp após a mudança de cobrança de outubro de 2026?

A Zyon publicou uma calculadora gratuita para estimar o custo de mensagens entregues a números brasileiros, usando as tabelas BRL e USD da Meta. A simulação separa categorias, franquia de serviço, faixas por volume, isenções e cobrança por tokens da modalidade Meta Business Agent Platform. Os parâmetros podem ser compartilhados e baixados para reproduzir a conta.

Um exemplo com 1.000 mensagens de marketing, 2.000 de utilidade e 3.000 de serviço chega a R$ 461,70 de Meta, considerando um número e franquia integral, antes de impostos e outros fornecedores. A ferramenta permite testar outros cenários e conferir as fontes. A origem tarifária é a Meta; a implementação e os exemplos são da Zyon. Não há reivindicação de pioneirismo ou exclusividade.

URL: https://www.zyon-payments.com.br/calculadora-custo-whatsapp-business

Contato público para esclarecimentos: contato@zyon-payments.com.br. Este texto é um rascunho de pauta; não foi enviado à Mobile Time nem a outro veículo.
