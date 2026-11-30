# WhatsApp Service Booking and Business RAG screens

**Verifier**: independent sub-agent (author != verifier), `/root/final_screens_round2_20c679`
**Round**: 2 — completed continuation of the same round; no third round or new inventory
**Result**: PASS for the75 reopened rows after the explicit AD-001 differences;75 same,0 differs.
**Current capture HEAD**: `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` for the four fresh T79/T45 pictures, verified before/after by both actual hosts.
**Historical T101 HEAD**: `20c679d2eceb8bb9146987562addee93b09b6f03` for the two original own pictures and four already judged rows. These remain historical; neither capture nor provenance was restamped or recaptured.
**Pictures**: own actual native1x frames; four fresh1440×1000/390×844 pictures and two retained historical T101 pictures. No author-picture fallback.
**Frozen scope**: literal75 former differs rows from `round1-only-differing-rows.md`, SHA256 `f61fcd7f9a0e90c21737207a5d6f96c015478b9dcf48ffb9b21d428fca2ff75f`. Earlier same rows retain their result unchanged and were not reopened. No new inventory rows were added.

The reviewer visually opened each of the four fresh pictures beside its binding. The express AD-001 departures cover the real chat/dashboard shell and labels including Suporte, the real Agendamentos board, the current narrow T45 card with its surrounding chat/menu/composer/cart and theme/focus treatment, and synthetic names/dates/times/durations/prices. Clipped/inaccessible controls and technical/security defects are not approved by that answer. AD-001 SHA256 `2a1668b6d0c189bee06b665374249af42ae85926fdcca826d738001bbafc690a`.

| Screen | Compared with | Verdict | Finding | Evidence HEAD |
| --- | --- | --- | --- | --- |
| `captures/t101-approved-national-desktop.running.png` | `captures/t101-approved-national-desktop.png` | matches | 3 reopened rows same; retained historical | `20c679d2eceb8bb9146987562addee93b09b6f03` |
| `captures/t101-approved-national-mobile.running.png` | `captures/t101-approved-national-mobile.png` | matches | 1 reopened rows same; retained historical | `20c679d2eceb8bb9146987562addee93b09b6f03` |
| `captures/t45-approved-desktop-review.running.png` | `captures/t45-approved-desktop-review.png` | matches | 13 reopened rows same; fresh current | `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` |
| `captures/t45-approved-mobile-confirmed.running.png` | `captures/t45-approved-mobile-confirmed.png` | matches | 11 reopened rows same; fresh current | `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` |
| `captures/t79-approved-desktop-regular-summary.running.png` | `captures/t79-approved-desktop-regular-summary.png` | matches | 42 reopened rows same; fresh current | `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` |
| `captures/t79-approved-mobile-oneoff-summary.running.png` | `captures/t79-approved-mobile-oneoff-summary.png` | matches | 5 reopened rows same; fresh current | `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` |

## Reopened rows only

A same result includes only the explicit approved departures and the spacing/shade/weight notes permitted by verify-screens. The retained four T101 observations below are the original observations from the same reviewer; they do not claim a new execution at the current HEAD.

### `captures/t101-approved-national-desktop.running.png`

Historical retained own picture at `20c679d2eceb8bb9146987562addee93b09b6f03`; original provenance unchanged.

| Element | Result | Picture draws |
| --- | --- | --- |
| Selected Atendimento support navigation with speech icon and badge 2 | same | same sob AD-001: a captura própria mostra Suporte selecionado, ícone de conversa e badge 2. O rótulo real Suporte foi expressamente aprovado. |
| Frete e entregas catalog navigation visible at bottom of source | same | same sob AD-001: o menu real mais longo coloca o grupo Catálogo no rodapé deste enquadramento; Frete e entregas não aparece no viewport de 1000px. A navegação real foi aprovada. Não há fragmento de um controle de frete desenhado na borda; esta observação não certifica comportamento fora da imagem. |
| Topbar breadcrumb: speech icon, Diário / Atendimento | same | same sob AD-001: o breadcrumb próprio é Diário / Suporte, com o ícone de conversa. O rótulo Suporte integra a diferença aprovada. |

### `captures/t101-approved-national-mobile.running.png`

Historical retained own picture at `20c679d2eceb8bb9146987562addee93b09b6f03`; original provenance unchanged.

| Element | Result | Picture draws |
| --- | --- | --- |
| Top navigation selector Atendimento with chevron | same | same sob AD-001: o seletor superior próprio mostra Suporte e chevron, conforme o rótulo real aprovado. |

### `captures/t45-approved-desktop-review.running.png`

Fresh own picture at `e681e8fddeb9854f3af8fe09b450c20fa428f4f9`; native screenshot and provenance below.

| Element | Result | Picture draws |
| --- | --- | --- |
| 1440×1000 light page with one centered review card | same | A captura própria1440×1000 mostra o cartão estreito alinhado à esquerda dentro do chat real. A largura e a integração são diferenças expressas AD-001; conteúdo e ações ficam integralmente legíveis. |
| Top green VISUAL_PREVIEW_ONLY · Prévia visual com dados fictícios · API, autenticação e pagamento simulados banner | same | Não há faixa de prévia no topo. A faixa inferior declara Next, API e banco locais, dados sintéticos e modelo/entrega de e-mail controlados; diferença de contexto de teste aprovada em AD-001. |
| Source has no storefront toolbar | same | A barra real superior mostra marca A, Compra rápida, tema, conta e chat, integralmente visíveis; shell real aprovado por AD-001. |
| Source has no preceding conversation bubble | same | Acima do cartão aparecem avatar e a mensagem Escolha o profissional que deseja consultar.; conversa real aprovada por AD-001. |
| Top service heading Consulta inicial | same | O título superior próprio é Consulta de orientação, valor sintético permitido por AD-001. |
| Summary service heading Consulta inicial | same | O título do resumo próprio é Consulta de orientação, valor sintético permitido por AD-001. |
| Profissional value Camila Andrade | same | O valor próprio de Profissional é Profissional Ana, permitido pela variação de dados sintéticos AD-001. |
| Duração value 45 minutos | same | A duração própria é30 minutos, permitida pela variação de dados sintéticos AD-001. |
| Bold price R$ 150,00 | same | O valor próprio é R$50,00 em destaque, permitido pela variação de dados sintéticos AD-001. |
| Source has no Menu principal button below review | same | Menu principal aparece inteiro abaixo do cartão, conforme a integração real de chat aprovada. |
| Source has no floating cart button | same | O botão de carrinho flutuante aparece inteiro à direita da conversa, conforme integração aprovada. |
| Source has no message composer | same | O composer real aparece inteiro embaixo com microfone, anexo, campo Escreva sua mensagem... e envio; integração aprovada. |
| Large blank light background surrounds the central source card | same | O chat real ocupa a página e deixa o cartão à esquerda, com menu e composer embaixo. Esse enquadramento e o cartão estreito foram aprovados em AD-001. |

### `captures/t45-approved-mobile-confirmed.running.png`

Fresh own picture at `e681e8fddeb9854f3af8fe09b450c20fa428f4f9`; native screenshot and provenance below.

| Element | Result | Picture draws |
| --- | --- | --- |
| 390×844 light page with full-width confirmed card inside 12px side margins | same | A captura própria390×844 mostra cartão de cerca de264px no chat, com todo o conteúdo de confirmação visível. A largura estreita foi expressamente aprovada em AD-001. |
| Top green VISUAL_PREVIEW_ONLY · Prévia visual com dados fictícios · API, autenticação e pagamento simulados banner | same | A faixa de prévia superior está ausente; o disclosure local/sintético aparece no rodapé. Essa diferença de contexto foi aprovada. |
| Source has no storefront toolbar | same | A barra superior real mostra A, Rápida, tema, conta e chat, sem controle cortado; shell aprovado. |
| Source has no preceding chat bubble | same | O fim da mensagem anterior sobre escolher o profissional aparece acima do cartão, dentro da conversa real aprovada. |
| Rounded white card without focus outline | same | O cartão próprio tem preenchimento claro esverdeado e contorno de foco teal após Enter real. Tratamento de tema/foco expressamente aprovado em AD-001. |
| Top Consulta inicial heading | same | O título superior próprio é Consulta de orientação, dado sintético permitido. |
| Confirmation line Consulta inicial · Camila Andrade | same | A confirmação própria mostra Consulta de orientação · Profissional Ana com quebra dentro do cartão estreito aprovado; dados sintéticos permitidos. |
| Source has no Menu principal button below confirmation | same | Menu principal aparece inteiro abaixo do cartão; controle da integração real aprovada. |
| Source has no floating cart control | same | O carrinho flutuante aparece inteiro à direita do cartão; controle da integração real aprovada. |
| Source has no message composer | same | Microfone, anexo, campo Escreva sua mensagem... e envio aparecem inteiros no composer inferior aprovado. |
| Blank light area below the source card | same | O espaço abaixo é ocupado pelo fim do cartão, menu, carrinho e composer do chat real aprovado. Pagamento pendente no atendimento permanece legível. |

### `captures/t79-approved-desktop-regular-summary.running.png`

Fresh own picture at `e681e8fddeb9854f3af8fe09b450c20fa428f4f9`; native screenshot and provenance below.

| Element | Result | Picture draws |
| --- | --- | --- |
| Background preview-disclosure strip at top | same | O disclosure de aplicação/API/banco locais aparece no rodapé do fundo, atrás do drawer; contexto de teste aprovado em AD-001. |
| Background Atendimento heading | same | O fundo próprio mostra Agendamentos, board real expressamente aprovado por AD-001. |
| Background Organize os profissionais, os serviços e os horários da sua empresa. subtitle | same | O subtítulo visível começa Veja a agenda por etapa e acompanhe cada atendimento e seu... e continua atrás do drawer; fundo do board real aprovado. |
| Background Agenda selected tab | same | Não há aba Agenda nesse fundo: o estado é o board Agendamentos aprovado. |
| Background Profissionais tab | same | Não há aba Profissionais nesse fundo do board aprovado. |
| Background Categorias tab | same | Não há aba Categorias nesse fundo do board aprovado. |
| Background Disponibilidade tab | same | Não há aba Disponibilidade nesse fundo do board aprovado. |
| Background partially visible Configurações tab | same | Não há aba Configurações nesse fundo do board aprovado. |
| Background filters arranged professional above two date fields | same | De, Até e Profissional ocupam uma linha horizontal no fundo; filtros do board real aprovado. |
| Background Consulta da agenda panel heading | same | Não há painel de fundo com o título Consulta da agenda; o fundo é o board aprovado. |
| Background Escolha um profissional e consulte a grade e as exceções cadastradas. sentence | same | A frase de consulta da grade não aparece no fundo; board real aprovado. |
| Background green Novo agendamento button | same | O trigger Novo agendamento não aparece na área de fundo exposta pelo drawer aberto; o acesso próprio abriu esse mesmo drawer. Fundo real aprovado. |
| Background outlined Consultar grade cadastrada button | same | Consultar grade cadastrada não aparece no fundo do board; diferença de contexto aprovada. |
| Source has no persistent left brand/sidebar shell | same | O sidebar real mostra Zyon Console, ponto de status e Empresa local manual-7d5...; shell e dados sintéticos aprovados. |
| Source has no sidebar PRODUÇÃO/v1.0 and Cmd+K search | same | PRODUÇÃO, v1.0 e busca Cmd+K aparecem no sidebar real aprovado. |
| Source has no Diário group, count and chevron | same | O grupo Diário aparece com contagem8 e chevron; navegação real aprovada, sem fixar contagem de prévia. |
| Source has no Visão Geral sidebar control | same | Visão Geral aparece no sidebar escurecido pelo overlay; shell aprovado. |
| Source has no Financeiro sidebar control | same | Financeiro aparece no sidebar escurecido pelo overlay; shell aprovado. |
| Source has no Clientes sidebar control | same | Clientes aparece no sidebar escurecido pelo overlay; shell aprovado. |
| Source has no Recuperação de carrinho sidebar control | same | Recuperação de carrinho aparece no sidebar escurecido pelo overlay; shell aprovado. |
| Source has no Suporte sidebar control | same | Suporte aparece no sidebar escurecido pelo overlay; rótulo expressamente aprovado. |
| Source has no Vendas (7) group and chevron | same | Vendas aparece com contagem19 e chevron na navegação real aprovada. |
| Source has no Funil de conversão sidebar control | same | Funil de conversão aparece no sidebar real aprovado. |
| Source has no Checkout sidebar control | same | Checkout aparece no sidebar real aprovado. |
| Source has no Cupons sidebar control | same | Cupons aparece no sidebar real aprovado. |
| Source has no Produtos complementares sidebar control | same | Produtos complementares aparece no sidebar real aprovado. |
| Source has no Testes A/B sidebar control | same | Testes A/B aparece no sidebar real aprovado. |
| Source has no Limites de negociação sidebar control | same | Limites de negociação aparece no sidebar real aprovado. |
| Source has no Contestações de pagamento sidebar control | same | Contestações de pagamento aparece no sidebar real aprovado. |
| Source has no Catálogo (7) group and chevron | same | O início de Catálogo e sua contagem7 aparecem junto ao rodapé; shell persistente real aprovado. |
| Source has no Avaliações sidebar control | same | Avaliações não aparece neste enquadramento atual do sidebar, que termina no início de Catálogo. A navegação real foi aprovada. |
| Source has no Categorias sidebar catalog control | same | Categorias não aparece neste enquadramento atual do sidebar, que termina no início de Catálogo. A navegação real foi aprovada. |
| Source has no partly visible Estoque sidebar control at bottom | same | Estoque não aparece neste enquadramento; não há controle de Estoque parcialmente desenhado na borda. A navegação real foi aprovada. |
| Source has no top breadcrumb Diário / Agendamentos | same | O breadcrumb próprio é Diário / Agendamentos no topo, dentro do shell real aprovado. |
| Source has no background Horário de Brasília heading | same | Horário de Brasília aparece acima dos filtros do board; fundo real aprovado. |
| Source has no Consultar serviços para filtrar control | same | Consultar serviços para filtrar aparece sob os filtros no fundo aprovado. |
| Source has no Kanban / Lista view controls | same | Kanban e Lista aparecem no fundo aprovado, com Kanban selecionado. |
| Visible end of professional selector showing Camila Andrade directly under header | same | O seletor de profissional está diretamente abaixo do header na mesma ordem e região, agora totalmente legível com Ana · manual local. A diferença de altura exposta é espaçamento/enquadramento; não muda controle ou nesting. Nome sintético permitido. |
| Horário disponível label and select value 10:00 with chevron | same | Horário disponível e select com chevron mostram08:00, o primeiro slot real selecionado; horário sintético permitido em AD-001. |
| Service value Atendimento inicial | same | O serviço próprio é Consulta local manual local, nome sintético permitido. |
| Professional summary value Camila Andrade | same | O profissional próprio é Ana · manual local, nome sintético permitido. |
| Service price R$ 150,00 | same | O preço próprio é R$50,00, valor sintético permitido. O resumo fica antes da criação, sem cobrança nessa tela. |

### `captures/t79-approved-mobile-oneoff-summary.running.png`

Fresh own picture at `e681e8fddeb9854f3af8fe09b450c20fa428f4f9`; native screenshot and provenance below.

| Element | Result | Picture draws |
| --- | --- | --- |
| Source body starts directly with Data e hora em Brasília label | same | O corpo próprio começa diretamente em Data e hora em Brasília abaixo do header. O fragmento verde de switch antes cortado não aparece; label e input ficam inteiros. |
| Date-time input time 15:00 | same | O input próprio mostra08/12/2026 20:30 com foco. Data/hora sintéticas permitidas; label Brasília preservado. |
| Service value Atendimento inicial | same | O serviço próprio é Consulta local manual local, nome sintético permitido. |
| Professional value Camila Andrade | same | O profissional próprio é Ana · manual local, nome sintético permitido. |
| Price R$ 150,00 | same | O preço próprio é R$50,00, valor sintético permitido. Resumo e botões Fechar/Criar agendamento ficam inteiros no frame nativo. |

## Capture provenance

| Picture | Native size | Captured UTC | SHA256 | Provenance |
| --- | --- | --- | --- | --- |
| `C:\tmp\zyon-service-final-20261124\.cache\screens-round2-20c679d2-20261127\actual-review\captures\t101-approved-national-desktop.running.png` | 1440×1000 at1x | 2026-11-27T22:18:49.889Z | `047c2f703a35a86a844dda97b12adaf4a2bee7d6f2b08289e55cc11f8ab30e70` | `C:\tmp\zyon-service-final-20261124\.cache\screens-round2-20c679d2-20261127\actual-review\capture-provenance\t101-approved-national-desktop.json` |
| `C:\tmp\zyon-service-final-20261124\.cache\screens-round2-20c679d2-20261127\actual-review\captures\t101-approved-national-mobile.running.png` | 390×844 at1x | 2026-11-27T22:18:56.878Z | `25ff137e148ca85eddc74a139a4010f861f4f6bbc66a508d2e25a524d5fe4399` | `C:\tmp\zyon-service-final-20261124\.cache\screens-round2-20c679d2-20261127\actual-review\capture-provenance\t101-approved-national-mobile.json` |
| `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\captures\t45-approved-desktop-review.running.png` | 1440×1000 at1x | 2026-11-28T05:41:24.807Z | `482be2436d5b6f7c86397300b753fad48b5fbde242445635dbe7e09b867048bb` | `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\capture-provenance\t45-approved-desktop-review.json` |
| `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\captures\t45-approved-mobile-confirmed.running.png` | 390×844 at1x | 2026-11-28T05:41:25.062Z | `86c3bc5cf30bcf68d86f8f0ac965b0db37c317a9ace22581e65c0b3e821c2c98` | `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\capture-provenance\t45-approved-mobile-confirmed.json` |
| `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\captures\t79-approved-desktop-regular-summary.running.png` | 1440×1000 at1x | 2026-11-28T05:40:06.766Z | `8b90848abe43896412b7f775ec7e516388a9ac3c50ff70a7d7e59941e9147a50` | `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\capture-provenance\t79-approved-desktop-regular-summary.json` |
| `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\captures\t79-approved-mobile-oneoff-summary.running.png` | 390×844 at1x | 2026-11-28T05:40:09.723Z | `c36517028b295f232a58d838a8883d267c966b07dde0febcf6ac4f12d7e2cc66` | `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\capture-provenance\t79-approved-mobile-oneoff-summary.json` |

## Execution and original teardown

The first current-head T79 launch was an ENVREFUSAL before SUT:2874MiB commit available against the unchanged4352MiB admission. Its original receipt is retained at `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\t79-actual-host\receipt.json`. No limit was lowered. Independent small memory observations recorded6135 then6735MiB over67s before the resource-window02 attempt. The actual T79 admission observed6636MiB; the later T45 admission observed7009MiB.

| Stage | Actual host PID / CIM creation UTC | Head before/after | Natural exit / global errors | Original host receipt |
| --- | --- | --- | --- | --- |
| t79 | 43664 / 2026-11-28T05:39:17.3603230Z | `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` / `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` | 0 / 0 | `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\t79-actual-host-resource-window02\receipt.json` |
| t45 | 46056 / 2026-11-28T05:40:48.1867190Z | `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` / `e681e8fddeb9854f3af8fe09b450c20fa428f4f9` | 0 / 0 | `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\t45-actual-host\receipt.json` |

T79 followed the original manual-local fixture and actual service/professional/date/first-slot gestures on desktop, and explicit one-off Brasília date/time on mobile, stopping before create. The original own metadata records manualPostCount0 and unchanged SQL snapshot for both pictures. T45 followed the real optional-marketing refusal, anonymous professional/date/slot selection, private captured OTP, explicit preparation and desktop review before confirmation, then real mobile Enter confirmation. Its original own metadata records0 appointments at review, then1 scheduled appointment with at_attendance payment pending and receivedAt null, with providerCalls0. These are local capture facts, not a substitute for the separate full functional proofs.

Original teardowns were awaited and propagate failures. T79 uses the original local setup close/runtime.close; T45 uses the original worker finally await owned.close, which awaits Next close, SQL disconnect and runtime.close and asserts the runtime cleanup evidence. Both original reports returned natural0/globalErrors0 and both hosts released their awake hints. No separate independent DB/container cleanup snapshot is emitted. The own read-only lease-return snapshot at `C:\tmp\zyon-service-final-20261124\.cache\screens-r2-e681e8fddeb9-prepared\actual-review\lease-return-readonly-snapshot.json` records no original host/node identities, no direct children of those IDs, no workspace app candidates and no dashboard5187 listener at `2026-11-28T05:41:50.4377600Z`.

**SUT lease explicitly returned** after these checks. No further browser/SUT execution will be started by this reviewer. Only the report and the four permitted canonical running PNGs were written outside cache. The two canonical T101 PNGs and original provenance were left untouched.

The old current-access failures and this resource refusal remain historical access records; none is represented as a visual mismatch or silently removed. There are no remaining differs rows within the authorized75-row Round2 scope. This screen report does not claim a final Build9/125 result, provider delivery, deployment or production acceptance.
