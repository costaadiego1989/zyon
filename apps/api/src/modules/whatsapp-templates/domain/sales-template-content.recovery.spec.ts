import test from "node:test";
import assert from "node:assert/strict";
import { prepareSalesWhatsApp, validateRecoveryChannel, validateSalesEdit } from "./sales-template-content.js";

const email = { subject: "A".repeat(150), body: "{{link}}".padEnd(10_000, "a") };
const whatsapp = { body: "A".repeat(1016) + "{{link}}" };

test("Zyon_TPL_05", () => {
  const atLimit = { body: "a".repeat(1014) + "🛍{{link}}!" };
  const longEmail = { subject: "🛍".repeat(150), body: "🛍".repeat(9992) + "{{link}}" };
  assert.deepEqual(validateRecoveryChannel("whatsapp", atLimit), atLimit);
  assert.throws(() => validateRecoveryChannel("whatsapp", { body: atLimit.body + "x" }), /whatsapp_body_too_long/);
  assert.deepEqual(validateRecoveryChannel("email", longEmail), longEmail);
  assert.throws(() => validateRecoveryChannel("email", { ...longEmail, subject: longEmail.subject + "x" }), /email_subject_too_long/);
  assert.throws(() => validateRecoveryChannel("email", { ...longEmail, body: longEmail.body + "x" }), /email_body_too_long/);
  assert.deepEqual(validateRecoveryChannel("email", email), email);
  assert.deepEqual(validateRecoveryChannel("whatsapp", whatsapp), whatsapp);
  assert.throws(() => validateRecoveryChannel("email", { ...email, subject: email.subject + "x" }), /email_subject_too_long/);
  assert.throws(() => validateRecoveryChannel("email", { ...email, body: email.body + "x" }), /email_body_too_long/);
  assert.throws(() => validateRecoveryChannel("whatsapp", { body: whatsapp.body + "x" }), /whatsapp_body_too_long/);
  for (const channel of ["whatsapp", "email"]) {
    assert.throws(() => validateRecoveryChannel(channel, { subject: "{{link}}", body: "Olá {{buyerName}}" }), /recovery_link_required/);
    for (const variable of ["{{1}}", "{{coupon}}", "{{ buyerName }}", "{{Link}}", "{link}", "{{constructor}}"]) {
      assert.throws(() => validateRecoveryChannel(channel, { subject: "Oi", body: variable + " {{link}}" }), /unsupported_template_variable/);
      assert.throws(() => validateRecoveryChannel("email", { ...email, subject: variable }), /unsupported_template_variable/);
    }
  }
});

test("independent edits trim content, preserve allowed variables and map repeated WhatsApp positions once", () => {
  const body = "Oi {{buyerName}}, {{storeName}} lembra {{link}}. Abra {{link}} aqui.";
  assert.deepEqual(validateRecoveryChannel("whatsapp", { body: " " + body }), { body });
  assert.deepEqual(validateRecoveryChannel("email", { subject: " {{storeName}} ", body }), { subject: "{{storeName}}", body });
  const prepared = prepareSalesWhatsApp("cart_recovery", body);
  assert.deepEqual(prepared.variableMap, { 1: "buyerName", 2: "storeName", 3: "link" });
  assert.equal(prepared.metaBody, "Oi {{1}}, {{2}} lembra {{3}}. Abra {{3}} aqui.");
  assert.deepEqual(validateSalesEdit("cart_recovery", { email, whatsapp: { body, revision: 1 } }), { email, whatsapp: { body, revision: 1 } });
});

test("invalid channel, missing text and multiline subjects are never accepted", () => {
  assert.throws(() => validateRecoveryChannel("sms", email), /invalid_template_channel/);
  for (const bad of [null, undefined, " ", 42, {}, ["{{link}}"]]) {
    assert.throws(() => validateRecoveryChannel("email", { ...email, subject: bad }), /invalid_template_text/);
    assert.throws(() => validateRecoveryChannel("whatsapp", { body: bad }), /invalid_template_text/);
  }
  assert.throws(() => validateRecoveryChannel("email", { ...email, subject: "Assunto\r\nBcc: outra" }), /invalid_email_subject/);
});
