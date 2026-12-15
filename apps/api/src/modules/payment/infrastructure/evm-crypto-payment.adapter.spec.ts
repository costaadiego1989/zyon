import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryMerchantRepository } from "../../merchant/infrastructure/in-memory-merchant.repository.js";
import {
  buildCryptoQuote,
  EvmCryptoPaymentAdapter,
} from "./evm-crypto-payment.adapter.js";
import type { CryptoQuoteService } from "./crypto-quote.service.js";

const MERCHANT_TREASURY = "0x1111111111111111111111111111111111111111";
const ZYON_TREASURY = "0x2222222222222222222222222222222222222222";

// Deterministic quote stub: echoes the merchant's configured fallback so tests
// stay offline and the atomic amounts remain stable.
const stubQuote = {
  getUsdcBrl: async (fallback?: number) => ({
    brlPerUsdc: fallback ?? 5,
    source: "fallback" as const,
    cachedAt: new Date(0).toISOString(),
  }),
} as unknown as CryptoQuoteService;

test("EvmCryptoPaymentAdapter splits merchant amount and Zyon platform fee", async () => {
  const previous = process.env.ZYON_CRYPTO_TREASURY_ADDRESS;
  process.env.ZYON_CRYPTO_TREASURY_ADDRESS = ZYON_TREASURY;
  try {
    const merchants = new InMemoryMerchantRepository();
    merchants.seedRules("mrc_crypto", {
      cryptoPayments: {
        enabled: true,
        chain: "polygon",
        network: "testnet",
        treasuryAddress: MERCHANT_TREASURY,
        token: "USDC",
        brlPerUsdc: 5,
        quoteTtlSeconds: 900,
      },
    });
    const adapter = new EvmCryptoPaymentAdapter(merchants, stubQuote);

    const payment = await adapter.createPayment({
      merchantId: "mrc_crypto",
      sessionId: "chk_crypto",
      intentId: "pi_crypto_split",
      amountCents: 10_000,
      platformFeeCents: 199,
      currency: "BRL",
      method: "crypto",
    });

    const transfers = payment.buyerFacingPayload.transfers;
    assert.equal(payment.status, "requires_action");
    assert.equal(transfers?.length, 2);
    assert.equal(transfers?.[0]?.kind, "merchant");
    assert.equal(transfers?.[0]?.destinationAddress, MERCHANT_TREASURY);
    assert.equal(transfers?.[1]?.kind, "platform_fee");
    assert.equal(transfers?.[1]?.destinationAddress, ZYON_TREASURY);
    assert.notEqual(transfers?.[0]?.amountAtomic, transfers?.[1]?.amountAtomic);
  } finally {
    if (previous === undefined) delete process.env.ZYON_CRYPTO_TREASURY_ADDRESS;
    else process.env.ZYON_CRYPTO_TREASURY_ADDRESS = previous;
  }
});

test("EvmCryptoPaymentAdapter refuses fee-bearing crypto when Zyon treasury is missing", async () => {
  const previous = process.env.ZYON_CRYPTO_TREASURY_ADDRESS;
  delete process.env.ZYON_CRYPTO_TREASURY_ADDRESS;
  try {
    const merchants = new InMemoryMerchantRepository();
    merchants.seedRules("mrc_crypto", {
      cryptoPayments: {
        enabled: true,
        chain: "polygon",
        network: "testnet",
        treasuryAddress: MERCHANT_TREASURY,
        token: "USDC",
        brlPerUsdc: 5,
        quoteTtlSeconds: 900,
      },
    });
    const adapter = new EvmCryptoPaymentAdapter(merchants, stubQuote);

    await assert.rejects(
      () =>
        adapter.createPayment({
          merchantId: "mrc_crypto",
          sessionId: "chk_crypto",
          intentId: "pi_crypto_split",
          amountCents: 10_000,
          platformFeeCents: 199,
          currency: "BRL",
          method: "crypto",
        }),
      /zyon_crypto_treasury_required/
    );
  } finally {
    if (previous === undefined) delete process.env.ZYON_CRYPTO_TREASURY_ADDRESS;
    else process.env.ZYON_CRYPTO_TREASURY_ADDRESS = previous;
  }
});

for (const [chain, network, chainId, address] of [
  ["polygon", "mainnet", 137, "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359"],
  ["polygon", "testnet", 80002, "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582"],
  ["base", "mainnet", 8453, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"],
  ["base", "testnet", 84532, "0x036CbD53842c5426634e7929541eC2318f3dCF7e"],
] as const)
  test(`PAY-01 ${chain} ${network} matches dashboard USDC configuration`, () => {
    const before = Date.now();
    const quote = buildCryptoQuote(500, {
      enabled: true,
      chain,
      network,
      treasuryAddress: MERCHANT_TREASURY,
      token: "USDC",
      brlPerUsdc: 5,
      quoteTtlSeconds: 900,
    });
    assert.equal(quote.chainId, chainId);
    assert.equal(quote.tokenAddress.toLowerCase(), address.toLowerCase());
    assert.equal(quote.destinationAddress, MERCHANT_TREASURY);
    assert.equal(quote.tokenSymbol, "USDC");
    assert.equal(quote.amountAtomic, "1000000");
    assert.equal(quote.transfers?.[0].amountAtomic, quote.amountAtomic);
    const expiry = Date.parse(quote.quoteExpiresAt);
    assert.ok(expiry >= before + 900000 && expiry <= Date.now() + 900000);
  });
