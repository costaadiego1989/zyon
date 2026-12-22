import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { CheckoutSettingsEditorPatchDto, CheckoutSettingsPatchDto } from "./checkout-settings.dto.js";

const validateEditor = (body: unknown) => validate(plainToInstance(CheckoutSettingsEditorPatchDto, body), {
  whitelist: true, forbidNonWhitelisted: true,
});
const fixed = { channel: "storefront", mode: "fixed", text: "Olá!", expectedRevision: 0 };
const ai = { channel: "whatsapp", mode: "ai", tone: "inherit", expectedRevision: 2 };

test("editor accepts inheritance, seven styles, and trimmed fixed messages with the shared duration", async () => {
  for (const tone of ["inherit", "consultative", "friendly", "commercial", "premium", "direct", "technical", "custom"]) {
    const idlePolicy = { ...ai, tone, ...(tone === "custom" ? { customTone: "x".repeat(200) } : {}) };
    assert.deepEqual(await validateEditor({ idlePolicy }), []);
  }
  for (const idleSeconds of [10, 3600]) {
    assert.deepEqual(await validateEditor({
      idlePolicy: { ...fixed, text: "  " + "a".repeat(300) + " " }, interventionPolicy: { idleSeconds },
    }), []);
  }
});

test("editor rejects ambiguous content, unknown fields, invalid revisions, channels, modes and clocks", async () => {
  for (const idlePolicy of [
    null, [], [ai], true, {}, { ...fixed, channel: "email" }, { ...fixed, merchantId: "store-b" },
    { ...ai, mode: "legacy" }, { ...ai, tone: "cheerful" }, { ...ai, tone: null }, { ...ai, tone: "custom" },
    { ...ai, tone: "custom", customTone: " " }, { ...ai, tone: "custom", customTone: "a".repeat(201) },
    { ...ai, text: "ambiguous" }, { ...fixed, tone: "direct" }, { ...fixed, text: " " },
    { ...fixed, text: "a".repeat(301) }, { ...fixed, text: null }, { ...fixed, text: 1 },
    ...[-1, 0.5, "0", null, undefined, Number.MAX_SAFE_INTEGER].map(expectedRevision => ({ ...ai, expectedRevision })),
  ]) assert.ok((await validateEditor({ idlePolicy })).length > 0, JSON.stringify(idlePolicy));
  for (const interventionPolicy of [
    { idlePolicies: { whatsapp: ai } }, { idleSeconds: null }, { idleSeconds: 10.5 }, { idleSeconds: "180" },
  ]) assert.ok((await validateEditor({ interventionPolicy })).length > 0);
  assert.ok((await validateEditor({ merchantId: "store-b", idlePolicy: ai })).length > 0);
});

test("the existing public v1 contract cannot bypass the editor by supplying an idle policy", async () => {
  const dto = plainToInstance(CheckoutSettingsPatchDto, { idlePolicy: fixed });
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  assert.equal(errors[0]?.property, "idlePolicy");
  assert.ok(errors[0]?.constraints?.whitelistValidation);
});
