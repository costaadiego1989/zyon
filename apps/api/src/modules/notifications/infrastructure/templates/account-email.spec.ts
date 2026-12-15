import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { renderDigitalDeliveryEmail } from "../../application/templates/digital-delivery.template.js";
import { renderAccountWelcomeEmail } from "../../application/templates/account-welcome.template.js";
import { applyMerchantEmailBranding } from "../../../../shared/email/merchant-email-branding.js";
import { AccountWelcomeListener } from "../../presentation/listeners/account-welcome.listener.js";
import { RegisterBuyerUseCase } from "../../../buyer-account/application/use-cases/register-buyer.use-case.js";
import { RegisterMerchantUseCase } from "../../../auth/application/register-merchant.use-case.js";
import { OAuthCallbackUseCase } from "../../../auth/application/oauth-callback.use-case.js";
import { InMemoryAuthRepository } from "../../../auth/infrastructure/in-memory-auth.repository.js";
import { JwtService } from "../../../auth/domain/services/jwt.service.js";

const link = "https://sandbox.example.test/v1/digital-downloads?token=signed.token";
test("digital email preserves signed access, expiry, brand slots and a plain-text alternative", () => {
  const content = renderDigitalDeliveryEmail({ productName: 'Guia <img src=x onerror=alert(1)>', buyerName: '<script>buyer</script>', orderId: 'pi_TEST12345678', link, expiresAt: new Date('2026-12-21T22:00:00Z') });
  const html = applyMerchantEmailBranding(content.html, { merchantName: 'Loja <teste>', logoUrl: 'https://example.test/logo.png' });
  assert.match(html, /<!doctype html>/); assert.match(html, /&lt;script&gt;buyer/);
  assert.doesNotMatch(html, /<script>|<img src=x/); assert.ok(html.includes(link));
  assert.match(html, /21 de dezembro de 2026/); assert.match(html, /Horário de Brasília/);
  assert.match(html, /Loja &lt;teste&gt;/); assert.match(html, /logo.png/);
  assert.match(content.text, /signed.token/); assert.match(content.text, /Pedido: #12345678/);
});
test("transactional emails reject unsafe action addresses", () => {
  for (const url of ['javascript:alert(1)', 'http://example.test/file', 'https://user:password@example.test/file']) {
    assert.throws(() => renderAccountWelcomeEmail({ audience: 'buyer', link: url }));
  }
});
test("buyer and merchant welcomes have distinct next steps and do not claim downloads are in the account", () => {
  const buyer = renderAccountWelcomeEmail({ audience: 'buyer', name: 'Diego', merchantName: 'Loja', link: 'https://store.example.test/store/loja' });
  const merchant = renderAccountWelcomeEmail({ audience: 'merchant', link: 'https://dashboard.example.test/#onboarding' });
  assert.match(buyer.subject, /Loja/); assert.match(buyer.html, /Voltar à loja/);
  assert.doesNotMatch(buyer.html, /Configure os recebimentos|Baixar/);
  assert.match(merchant.html, /Configurar minha loja/); assert.match(merchant.text, /recebimentos/);
});
function listenerFixture(status = 'sent') {
  let handler: (event: any) => Promise<void>;
  const sent: any[] = [];
  const bus = { subscribe: (_: string, fn: typeof handler) => { handler = fn; } };
  const db = { buyerAccount: { findUnique: async () => ({ email: 'buyer@example.test', displayName: '<Buyer>' }) }, merchant: { findUnique: async () => ({ name: 'Minha loja', storeSlug: 'loja' }) } };
  const listener = new AccountWelcomeListener(bus as never, db as never, { send: async (input: any) => { sent.push(input); return { status, messageId: status === 'sent' ? 'provider-id' : '' }; } } as never);
  listener.onModuleInit();
  return { sent, run: (event: any) => handler(event) };
}
const event = { eventId: 'welcome_test', merchantId: 'merchant', payload: { audience: 'buyer', accountId: 'buyer', merchantId: 'merchant' } };
test("welcome dispatch resolves the recipient from the account and requires real provider acceptance", async () => {
  const previous = process.env.PUBLIC_STOREFRONT_URL; process.env.PUBLIC_STOREFRONT_URL = 'https://store.example.test';
  try { const f = listenerFixture(); await f.run(event); assert.equal(f.sent[0].to, 'buyer@example.test'); assert.equal(f.sent[0].idempotencyKey, 'welcome_test'); assert.equal(f.sent[0].requireDelivery, true); assert.equal(f.sent[0].merchantId, 'merchant');
    await assert.rejects(listenerFixture('skipped').run(event), /delivery_blocked/);
  } finally { if (previous === undefined) delete process.env.PUBLIC_STOREFRONT_URL; else process.env.PUBLIC_STOREFRONT_URL = previous; }
});
test("welcome rejects mismatched tenant envelopes before account lookup or dispatch", async () => {
  const f = listenerFixture(); await assert.rejects(f.run({ ...event, merchantId: 'another-merchant' }), /event_invalid/); assert.equal(f.sent.length, 0);
});
test("a successful buyer registration queues one welcome; existing accounts do not queue another", async () => {
  let account: any; const queued: any[] = [];
  const repo = { findByEmail: async () => account || null, save: async (value: any) => { account = value; } };
  const useCase = new RegisterBuyerUseCase(repo as never, { hash: async () => 'hash' } as never, { sign: () => 'buyer-token', expiresIn: () => 3600 } as never, undefined, { enqueue: async (value: any) => { queued.push(value); } } as never);
  const input = { email: 'buyer@example.test', displayName: 'Diego Teste', merchantId: 'merchant' };
  await useCase.execute(input); assert.equal(queued.length, 1); assert.equal(queued[0].accountId, account.globalUserId); assert.equal(queued[0].merchantId, 'merchant');
  await assert.rejects(useCase.execute(input)); assert.equal(queued.length, 1);
});
test("merchant signup queues a welcome only after the account exists", async () => {
  const repo = new InMemoryAuthRepository(); const queued: any[] = [];
  const welcome = { enqueue: async (request: any) => { assert.ok(await repo.findUserByEmail('owner@example.test')); queued.push(request); } };
  const signup = new RegisterMerchantUseCase(repo, { hash: async () => 'hash' } as never, new JwtService('test-welcome-secret', 3600, repo), { generate: () => 'merchant-welcome-test' }, undefined, welcome as never);
  await signup.execute({ merchant_name: 'Loja Teste', email: 'owner@example.test', password: 'StrongPassword!123', business_mode: 'products' });
  assert.equal(queued.length, 1); assert.equal(queued[0].audience, 'merchant'); assert.equal(queued[0].merchantId, 'merchant-welcome-test');
  await assert.rejects(signup.execute({ merchant_name: 'Loja Teste', email: 'owner@example.test', password: 'StrongPassword!123', business_mode: 'products' })); assert.equal(queued.length, 1);
});
test("social signup queues one welcome and later social logins do not resend", async () => {
  const repo = new InMemoryAuthRepository(); const queued: any[] = [];
  const oauth = new OAuthCallbackUseCase({ exchangeCodeForProfile: async () => ({ email: 'social@example.test', name: 'Ana Teste', providerId: 'social-welcome-test', emailVerified: true }) } as never,
    repo, { generate: () => 'merchant-social-welcome' }, new JwtService('test-welcome-secret', 3600, repo), undefined, { enqueue: async (request: any) => { queued.push(request); } } as never);
  await oauth.execute({ provider: 'google', code: 'first', state: 'state' });
  await oauth.execute({ provider: 'google', code: 'second', state: 'state' });
  assert.equal(queued.length, 1); assert.equal(queued[0].merchantId, 'merchant-social-welcome');
});
