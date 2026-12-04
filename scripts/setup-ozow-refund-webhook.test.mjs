import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildWebhookBody,
  createSafePrinter,
  findRefundWebhook,
  REFUND_WEBHOOK_ENDPOINT,
  webhookItems,
} from "./setup-ozow-refund-webhook.mjs";

test("the create body names the production refund address and refund.complete", () => {
  assert.deepEqual(buildWebhookBody(), {
    endpoint: "https://verifymzansi.com/api/webhooks/ozow/refunds",
    eventType: "refund.complete",
    messageType: "thin",
  });
});

test("webhook items come from Ozow's results wrapper or a bare array", () => {
  assert.deepEqual(webhookItems({ results: [{ id: "a" }], meta: {} }), [{ id: "a" }]);
  assert.deepEqual(webhookItems([{ id: "b" }]), [{ id: "b" }]);
  assert.deepEqual(webhookItems({}), []);
  assert.deepEqual(webhookItems(null), []);
});

test("finds only a refund.complete webhook for the same address", () => {
  const payment = {
    id: "1",
    eventType: "transaction.complete",
    endpoint: "https://verifymzansi.com/api/webhooks/ozow",
  };
  const wrongEvent = {
    id: "2",
    eventType: "transaction.complete",
    endpoint: REFUND_WEBHOOK_ENDPOINT,
  };
  const otherHost = {
    id: "3",
    eventType: "refund.complete",
    endpoint: "https://example.com/api/webhooks/ozow/refunds",
  };
  const match = {
    id: "4",
    eventType: "refund.complete",
    endpoint: "https://VerifyMzansi.com/api/webhooks/ozow/refunds/",
  };
  assert.equal(findRefundWebhook([payment, wrongEvent, otherHost]), null);
  assert.equal(findRefundWebhook([payment, wrongEvent, otherHost, match]), match);
  assert.equal(
    findRefundWebhook([{ eventType: "refund.complete", endpoint: REFUND_WEBHOOK_ENDPOINT }]),
    null
  );
  assert.equal(
    findRefundWebhook([{ id: "5", eventType: "refund.complete", endpoint: "not a url" }]),
    null
  );
});

test("the printer refuses any line holding a hidden value", () => {
  const lines = [];
  const out = createSafePrinter((line) => lines.push(line));
  out.hide("whsec_c2VjcmV0LXZhbHVl");
  out.hide("client-secret-value");
  out.say("Created webhook 4.");
  assert.throws(() => out.say("secret: whsec_c2VjcmV0LXZhbHVl"), /Refused to print/);
  assert.throws(() => out.say("key client-secret-value!"), /Refused to print/);
  assert.deepEqual(lines, ["Created webhook 4."]);
});
