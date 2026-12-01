# Spec state

## Handoff

- Feature: llm-contextual-review. Local implementation in C:/tmp/zyon-llm-semantic-validation-20261130 on feat/llm-semantic-validation-20261130; all fourteen task implementations have focused commits.
- Scope: structured generation and contextual review in audited storefront, checkout, support, recovery, post-sale, hypotheses, publication and prompt preparation. Backend authority and human approval remain separate. Runtime review budgets and tenant registration are included.
- Evidence: expanded affected regression 459/459, owned PostgreSQL publication 25/25, revision 4/4 and runtime budget 11/11, zero skips. Contracts/engine and scoped strict API types passed. No whole API build/lint or historical production migration replay is inferred.
- Final status is determined by .specs/features/llm-contextual-review/proofs.md, verification.md and mutations.json at HEAD, followed by validate_verification. Those feature artifacts contain the independent review and any closing commits.
- Original AACP/concurrent work preserved. Local code/tests/commits only; no push, deployment, remote DB operation, customer message or paid model call. The original nine-case corpus is controlled evidence; real-model accuracy remains unmeasured.
- Owned PostgreSQL15571/Redis15572 and synthetic fixture databases are documented in the feature artifacts. The working DB uses canonical schema plus exact budget/identity guards, not historical replay. Decisions below remain unchanged.
- Previous copied-worktree handoff is preserved at .specs/features/llm-contextual-review/prior-state-handoff.md.

## Decisions

### AD-001 - Real-interface integration refinements - active

Question (actual event `["request_user_input_async","call_b1ac1c5f336f403eb49da8b27cdd76fe",0]`): Aprova manter as telas integradas ao chat e ao painel reais, com cabeçalho, menus e abas padrão — incluindo “Suporte” — e dados fictícios diferentes das prévias? Para o cartão do agendamento mostrado nos prints, escolha se mantemos a largura atual ou ampliamos dentro do próprio chat. Os controles cortados serão corrigidos separadamente.

**Approved**: 2026-11-27 - user: "Manter integração e cartão atuais (Recomendado)". Keep the real chat/dashboard header, menus, standard tabs including Suporte, synthetic fixture differences and current appointment-card width. Clipped/inaccessible controls, technical/security defects, completion and deployment are excluded. Same actual approval authority: `C:/tmp/zyon-service-business-20261114/.cache/actual-ui-integration-approval-20261127/actual-user-approval-unicode-preserved.json`, SHA256 `2a1668b6d0c189bee06b665374249af42ae85926fdcca826d738001bbafc690a`; predecessor68c5 is encoding-damaged history.

## Preserved live handoff before service integration

- Active feature: admin-company-prospecting. All70 authorized tasks implemented and locally committed on feat/admin-company-prospecting-20261120 in C:/tmp/zyon-company-prospecting-20261120, consolidated base0cfec38a. All nine sequential authors have returned. Batch9 final application checkpoint e13e52d5b0326216ee027b29463862f34304cdbd; focused histories/contracts are in batch1-result.md through batch9-result.md.
- User22Nov C17 phone masks without visible+55 and contextual side-modal lead editing are implemented in36b1024f and preserved in the production Control renderer. Original114 criteria plus C115-C117 total117 across32 groups. Local gates settle117 assignments. No final global verification is inferred from these local gates.
- Final Phase9 evidence:152 API including3 Node client,48 Control,9 Chromium,13 fiscal,53 billing,21 onboarding,8 verified opt-out; all8 build/typecheck/lint commands exit0. Supplemental legacy37/39 has exactly the same2 baseline failures. The generic compiled legacy runner remains separately limited; use the actual dedicated test:prospecting CLI and registered workflow. No remote CI was dispatched.
- Root normal-Control walk completed22Nov at1440/390/320. See final-walk.md, root-browser-walk.json, preserved initial harness attempt and root-*.png. Real local API/PG/Neo4j/Redis, controlled external ports, actual UI writes, account binding and complete protected data flow. Cosmetic singular company count passed5 existing tests/typecheck/lint and live capture. Three trailing blank lines were removed without semantic source change.
- Final completion authority is the current-HEAD proofs.md, verification.md, mutations.json and validate_verification result under .specs/features/admin-company-prospecting. Root must run global proofs, dispatch a fresh independent Verifier with3 mutations, close findings and pass the final gate. These artifacts, rather than this checkpoint snapshot, determine the later verification result. Never mark complete from the author gates alone.
- Dedicated owned services are PostgreSQL15438, Neo4j17690/17490 and Redis16389. Preserve reusable preview DB prospecting_test_95689b92be4b40269662d54fe68e983e, original2 graph nodes and new owned review projection. Privacy walk intentionally preserves suppression on the shared synthetic source phone. Outro Mercado remains editable. Use ownership-checked preview.ps1 start/stop for3019/5179/5180/5181; stop before disposable browser proofs. See runbook/access in final-walk.md and batch9-result.md.
- Source batch memory is bounded by conservative decoded payload estimates and durable row-offset/hash resume; this is not measured RSS or national-load evidence. Official live probe verified CNAE domains/metadata only,0 company records. Production runtime has actual Prisma/Neo4j, private own-Zyon sender, canonical billing ingress, durable workers and recovery; no in-memory CRM fallback.
- Default module/worker/Meta/model/ingestion/paid flags remain off. No push, deployment, remote DB change, actual customer message, real Meta grant, paid model call or actual charge is authorized/proven. The original dirty AACP application workspace and its global STATE are preserved; copy only owned feature artifacts/pointer there.
- Historical ZIP C:/Users/Admin/AppData/Local/Temp/zyon-cnpj-eSZcjm/resource.zip remains after automatic approval review rejected both scoped cleanup attempts with reason blocked by policy. Do not retry through another tool. Final disclosure is required; see cleanup-policy-block.md.

## Ads workspace integrated release - 2026-11-23

- User explicitly authorized: "suba para homolog e prod mas temos novas atualiza??es entao incorpore antes de subir".
- Integrate the settled production source 602e98accb18b19a670dc900bbc1ac5cdf4d23b5, including f578d2af WhatsApp recovery, with verified Ads workspace source 6bfa95d083c6535f2d6f0b1d19b985e30e4f178d. Preserve all upstream application files and unrelated worktrees.
- Feature evidence remains in C:/tmp/zyon-ads-workspace-20261122/.specs/features/ads-campaign-workspace; 65 proofs pass, 3 mutations killed, independent findings closed. Release integration and live validation are recorded separately under the integrated release audit.
- Deployment authorization covers homologation then production. Every new ad still requires exact administrative approval; no actual advertisement activation, budget change or customer notification is authorized by this release. Never seed production.
