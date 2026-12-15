import assert from "node:assert/strict";
import test from "node:test";
import { EvmCryptoVerifier } from "./evm-crypto-verifier.js";
import { buildCryptoQuote } from "./evm-crypto-payment.adapter.js";
for (const mode of ["pending", "reverted", "expired", "insufficient"] as const)
  test("PAY-02 " + mode + " cannot confirm", async (t) => {
    const walletAddress = "0x" + "1".repeat(40),
      txHash = "0x" + "2".repeat(64);
    const buyerFacing = buildCryptoQuote(500, {
      enabled: true,
      chain: "base",
      network: "testnet",
      treasuryAddress: walletAddress,
      token: "USDC",
      brlPerUsdc: 5,
      quoteTtlSeconds: 900,
    });
    const old = process.env.BASE_SEPOLIA_RPC_URL;
    process.env.BASE_SEPOLIA_RPC_URL = "https://synthetic-rpc.example.test";
    t.after(() => {
      if (old === undefined) delete process.env.BASE_SEPOLIA_RPC_URL;
      else process.env.BASE_SEPOLIA_RPC_URL = old;
    });
    const blockHash = "0x" + "3".repeat(64);
    const rpc = t.mock.method(
      globalThis,
      "fetch",
      async (_: unknown, init: RequestInit) => {
        const { method, id } = JSON.parse(String(init.body));
        const result =
          method === "eth_getTransactionReceipt"
            ? mode === "pending"
              ? null
              : {
                  transactionHash: txHash,
                  status: mode === "reverted" ? "0x0" : "0x1",
                  blockHash,
                  blockNumber: "0x10",
                  logs: [],
                  type: "0x2",
                }
            : method === "eth_blockNumber"
            ? mode === "insufficient"
              ? "0xf"
              : "0x10"
            : {
                hash: blockHash,
                number: "0x10",
                timestamp: "0x6b000000",
                transactions: [],
              };
        return Response.json({ jsonrpc: "2.0", id, result });
      }
    );
    await assert.rejects(
      new EvmCryptoVerifier().verifyTransfer({
        walletAddress,
        txHash,
        buyerFacing:
          mode === "expired"
            ? { ...buyerFacing, quoteExpiresAt: new Date(0).toISOString() }
            : buyerFacing,
      }),
      {
        pending: /not found|could not be found/i,
        reverted: /crypto_tx_not_successful/,
        expired: /crypto_quote_expired/,
        insufficient: /crypto_insufficient_confirmations/,
      }[mode]
    );
    assert.equal(rpc.mock.callCount() === 0, mode === "expired");
  });
