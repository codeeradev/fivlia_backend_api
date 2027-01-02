const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const cashfreeService = require("../utils/cashfreeService");
const {
  CASHFREE_API_VERSION,
  buildCashfreeOrderPayload,
  canRetryCashfreeOrder,
  hasUnresolvedCashfreePayment,
  getCashfreeBaseUrl,
  getCashfreeCredentials,
  isCashfreeOrderPaid,
  normalizeCashfreePhone,
  stableIdempotencyKey,
  verifyCashfreeWebhookSignature,
} = require("../utils/cashfreeService");

test("standard Cashfree checkout creates a payment order without vendor splits", () => {
  const payload = buildCashfreeOrderPayload({
    orderId: "fivlia_test_1",
    amount: 125.5,
    customerId: "customer-1",
    customerName: "Test Customer",
    customerPhone: "9876543210",
    returnUrl: "https://example.com/OrderCheckout",
    notifyUrl: "https://api.example.com/cashfree-webhook",
    orderNote: "Fivlia test order",
  });
  assert.equal(payload.order_amount, 125.5);
  assert.equal(payload.order_currency, "INR");
  assert.equal(payload.customer_details.customer_phone, "9876543210");
  assert.equal(payload.order_meta.return_url, "https://example.com/OrderCheckout");
  assert.equal(payload.order_splits, undefined);
  assert.throws(() => buildCashfreeOrderPayload({ amount: 0 }), /at least/);
  assert.throws(() => buildCashfreeOrderPayload({ amount: 0.99 }), /at least/);
});

test("Cashfree credentials and API environment follow the selected mode", () => {
  const config = {
    Cashfree: {
      test: { clientId: "test-id", clientSecret: "test-secret" },
      live: { clientId: "live-id", clientSecret: "live-secret" },
    },
  };

  assert.deepEqual(getCashfreeCredentials(config, "test"), {
    clientId: "test-id",
    clientSecret: "test-secret",
    mode: "test",
  });
  assert.equal(getCashfreeBaseUrl("test"), "https://sandbox.cashfree.com/pg");
  assert.equal(getCashfreeBaseUrl("live"), "https://api.cashfree.com/pg");
  assert.equal(CASHFREE_API_VERSION, "2026-01-01");
  assert.throws(() => getCashfreeCredentials({}, "test"), /not configured/);
});

test("Cashfree idempotency keys are stable UUIDs for retried operations", () => {
  const first = stableIdempotencyKey("order-123");
  assert.equal(first, stableIdempotencyKey("order-123"));
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, stableIdempotencyKey("order-124"));
});

test("Cashfree only confirms a paid INR order with the exact backend amount", () => {
  const paidOrder = {
    order_id: "fivlia_order_1",
    order_status: "PAID",
    order_currency: "INR",
    order_amount: 1137,
  };

  assert.equal(isCashfreeOrderPaid(paidOrder, 1137), true);
  assert.equal(isCashfreeOrderPaid(paidOrder, 1137, "fivlia_order_1"), true);
  assert.equal(isCashfreeOrderPaid(paidOrder, 1137, "different_order"), false);
  assert.equal(isCashfreeOrderPaid({ ...paidOrder, order_amount: 1136 }, 1137), false);
  assert.equal(isCashfreeOrderPaid({ ...paidOrder, order_status: "ACTIVE" }, 1137), false);
  assert.equal(isCashfreeOrderPaid({ ...paidOrder, order_currency: "USD" }, 1137), false);
});

test("Cashfree only retries the same order after every attempt is terminal", () => {
  assert.equal(canRetryCashfreeOrder([{ payment_status: "FAILED" }]), true);
  assert.equal(canRetryCashfreeOrder([{ payment_status: "USER_DROPPED" }, { payment_status: "FAILED" }]), true);
  assert.equal(canRetryCashfreeOrder([{ payment_status: "FAILED" }, { payment_status: "PENDING" }]), false);
  assert.equal(canRetryCashfreeOrder([{ payment_status: "SUCCESS" }]), false);
  assert.equal(canRetryCashfreeOrder([]), false);
});

test("Cashfree webhook signature checks the timestamp and exact raw body", () => {
  const rawBody = Buffer.from('{"type":"PAYMENT_SUCCESS_WEBHOOK"}');
  const timestamp = "1728655000000";
  const secret = "cashfree-test-secret";
  const signature = crypto
    .createHmac("sha256", secret)
    .update(Buffer.concat([Buffer.from(timestamp), rawBody]))
    .digest("base64");

  assert.equal(
    verifyCashfreeWebhookSignature({ rawBody, timestamp, signature, secret }),
    true,
  );
  assert.equal(
    verifyCashfreeWebhookSignature({
      rawBody: Buffer.from(`${rawBody.toString()} `),
      timestamp,
      signature,
      secret,
    }),
    false,
  );
});

test("Cashfree customer phone uses the 10-digit Indian number", () => {
  assert.equal(normalizeCashfreePhone("+91 98765-43210"), "9876543210");
  assert.equal(normalizeCashfreePhone("9876543210"), "9876543210");
  assert.equal(normalizeCashfreePhone("12345"), "");
  assert.equal(normalizeCashfreePhone("+1 234 567 8900"), "");
});

const source = fs.readFileSync(path.join(__dirname, "../controlers/orderControler.js"), "utf8");
const tempOrder = {
  _id: "0123456789abcdef01234567",
  userId: "customer-1",
  orderId: "order-1",
  items: [],
  cartIds: [],
  totalPrice: 125.5,
  cashfreeOrderId: "fivlia_0123456789abcdef01234567",
  paymentGateway: "cashfree",
  paymentGatewayMode: "test",
};

async function verifyCashfreeOrder(providerOrder, existingOrder = null, attempts = []) {
  const updates = [];
  let created = 0;
  const modules = {
    "../utils/platformFee": { roundPlatformFeeAmount: Number },
    "../utils/money": { roundMoney: Number },
    "../utils/cashfreeService": {
      ...cashfreeService,
      getCashfreeCredentials: () => ({ mode: "test" }),
      fetchCashfreeOrder: async () => providerOrder,
      fetchCashfreePayments: async () => attempts,
    },
    "../modals/order": {
      TempOrder: {
        findById: async () => tempOrder,
        findByIdAndUpdate: async (_id, update) => { updates.push(update); return { ...tempOrder, ...update }; },
      },
      Order: {
        findOne: async () => existingOrder,
        create: async (data) => { created += 1; return data; },
      },
    },
    "../modals/setting": { SettingAdmin: { findOne: () => ({ lean: async () => ({ PaymentGateways: {} }) }) } },
    "../modals/cart": { Cart: { deleteMany: async () => {} } },
    "../modals/store": { findById: async () => null },
    "../utils/telegram_logs": async () => {},
  };
  const context = {
    exports: {},
    console: { log() {}, warn() {}, error() {} },
    process: { env: {} },
    require: (name) => modules[name] || {},
  };
  vm.runInNewContext(source, context);
  const response = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await context.exports.verifyPayment(
    { body: { tempOrderId: tempOrder._id, cashfreeOrderId: tempOrder.cashfreeOrderId }, user: { _id: tempOrder.userId } },
    response,
  );
  return { response, updates, created };
}

test("Cashfree does not place an order before PAID confirmation", async () => {
  const result = await verifyCashfreeOrder({ order_id: tempOrder.cashfreeOrderId, order_status: "ACTIVE", order_amount: 125.5, order_currency: "INR" });
  assert.equal(result.response.code, 200);
  assert.equal(result.response.body.paymentStatus, "Verification Pending");
  assert.equal(result.created, 0);
});

test("an expired Cashfree order stays pending while its payment attempt is unresolved", async () => {
  const expiredOrder = { order_id: tempOrder.cashfreeOrderId, order_status: "EXPIRED", order_amount: 125.5, order_currency: "INR" };
  const pending = await verifyCashfreeOrder(expiredOrder, null, [{ payment_status: "PENDING" }]);
  const dropped = await verifyCashfreeOrder(expiredOrder, null, [{ payment_status: "USER_DROPPED" }]);
  assert.equal(hasUnresolvedCashfreePayment([{ payment_status: "PENDING" }]), true);
  assert.equal(pending.response.body.paymentStatus, "Verification Pending");
  assert.equal(pending.created, 0);
  assert.equal(dropped.response.body.paymentStatus, "Failed");
  assert.equal(dropped.created, 0);
});

test("Cashfree rejects a PAID response for a different order", async () => {
  const result = await verifyCashfreeOrder({ order_id: "different", order_status: "PAID", order_amount: 125.5, order_currency: "INR" });
  assert.equal(result.response.body.status, false);
  assert.equal(result.created, 0);
});

test("Cashfree returns an existing paid order without creating it again", async () => {
  const previous = { ...tempOrder, paymentStatus: "Successful", transactionId: tempOrder.cashfreeOrderId };
  const result = await verifyCashfreeOrder({ order_id: tempOrder.cashfreeOrderId, order_status: "PAID", order_amount: 125.5, order_currency: "INR" }, previous);
  assert.equal(result.response.body.status, true);
  assert.equal(result.created, 0);
});

async function deliverSuccessWebhook(paymentConfirmed, beforeOrderIdSaved = false) {
  const saved = [];
  let recoveredOrderId = false;
  const event = {
    _id: "event-1",
    processingStatus: "PROCESSING",
    async save() { saved.push(this.processingStatus); },
  };
  const modules = {
    "../utils/cashfreeService": {
      ...cashfreeService,
      getCashfreeCredentials: () => ({ clientSecret: "secret", mode: "test" }),
      verifyCashfreeWebhookSignature: () => true,
    },
    "../modals/order": {
      TempOrder: {
        findOne: async () => beforeOrderIdSaved ? null : tempOrder,
        findById: async () => beforeOrderIdSaved ? { ...tempOrder, cashfreeOrderId: undefined } : tempOrder,
        findByIdAndUpdate: async () => { recoveredOrderId = true; return tempOrder; },
      },
      Order: { findOne: async () => null },
    },
    "../modals/setting": { SettingAdmin: { findOne: () => ({ lean: async () => ({ PaymentGateways: {} }) }) } },
    "../modals/cashfreeWebhookEvent": {
      findOne: async () => null,
      create: async () => event,
      findByIdAndUpdate: async (_id, update) => { saved.push(update.processingStatus); },
    },
    "./cashfreeEasySplitControler": {
      applyCashfreeRefundWebhook: async () => false,
      cashfreeWebhookEventKey: () => "event-key",
    },
  };
  const context = {
    exports: {}, Buffer,
    console: { log() {}, warn() {}, error() {} },
    process: { env: {} },
    require: (name) => modules[name] || {},
  };
  vm.runInNewContext(source, context);
  context.exports.verifyPayment = async (_req, res) => res.status(200).json({ status: paymentConfirmed });
  const response = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await context.exports.cashfreeWebhook({
    body: Buffer.from(JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: tempOrder.cashfreeOrderId } } })),
    headers: { "x-webhook-timestamp": "123", "x-webhook-signature": "signed" },
  }, response);
  return { response, saved, recoveredOrderId };
}

test("Cashfree success webhook requests a retry until provider status confirms payment", async () => {
  const result = await deliverSuccessWebhook(false);
  assert.equal(result.response.code, 500);
  assert.deepEqual(result.saved, ["FAILED"]);
});

test("Cashfree success webhook acknowledges a confirmed payment", async () => {
  const result = await deliverSuccessWebhook(true);
  assert.equal(result.response.code, 200);
  assert.deepEqual(result.saved, ["PROCESSED"]);
});

test("Cashfree webhook recovers an order arriving before its provider ID was saved", async () => {
  const result = await deliverSuccessWebhook(true, true);
  assert.equal(result.response.code, 200);
  assert.equal(result.recoveredOrderId, true);
});
