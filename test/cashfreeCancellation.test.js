const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const cashfreeService = require("../utils/cashfreeService");

const controllerSource = fs.readFileSync(path.join(__dirname, "../controlers/orderControler.js"), "utf8");
const serviceSource = fs.readFileSync(path.join(__dirname, "../utils/cashfreeService.js"), "utf8");
const tempOrderId = "0123456789abcdef01234567";
const cashfreeOrderId = `fivlia_${tempOrderId}`;

const runCancellation = async ({ statuses, attempts = ["USER_DROPPED"], owner = "customer-1", amount = 125.5 }) => {
  let reads = 0;
  let terminationCalls = 0;
  const updates = [];
  const tempOrder = {
    _id: tempOrderId,
    userId: owner,
    paymentGateway: "cashfree",
    paymentGatewayMode: "test",
    cashfreeOrderId,
    totalPrice: 125.5,
  };
  const modules = {
    "../utils/cashfreeService": {
      ...cashfreeService,
      getCashfreeCredentials: () => ({ mode: "test" }),
      fetchCashfreeOrder: async () => ({
        order_id: cashfreeOrderId,
        order_status: statuses[Math.min(reads++, statuses.length - 1)],
        order_currency: "INR",
        order_amount: amount,
      }),
      fetchCashfreePayments: async () => attempts.map((payment_status) => ({ payment_status })),
      terminateCashfreeOrder: async () => { terminationCalls += 1; },
    },
    "../modals/order": {
      TempOrder: {
        findById: async () => tempOrder,
        updateOne: async (_filter, update) => { updates.push(update); },
      },
      Order: { findOne: async () => null },
    },
    "../modals/setting": {
      SettingAdmin: { findOne: () => ({ lean: async () => ({ PaymentGateways: {} }) }) },
    },
  };
  const context = {
    exports: {},
    console: { log() {}, warn() {}, error() {} },
    process: { env: {} },
    require: (name) => modules[name] || {},
  };
  vm.runInNewContext(controllerSource, context);
  const response = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await context.exports.cancelCashfreePayment({
    body: { tempOrderId, cashfreeOrderId },
    user: { _id: "customer-1" },
  }, response);
  return { response, terminationCalls, updates };
};

test("Cashfree cancellation closes an unpaid order after provider confirmation", async () => {
  const result = await runCancellation({ statuses: ["ACTIVE", "TERMINATED"] });
  assert.equal(result.response.code, 200);
  assert.equal(result.response.body.cancelled, true);
  assert.equal(result.terminationCalls, 1);
  assert.equal(result.updates.length, 1);
  assert.equal(result.updates[0].$set.cashfreeStatus, "TERMINATED");
});

test("Cashfree cancellation stays pending while a payment attempt is unresolved", async () => {
  const result = await runCancellation({ statuses: ["ACTIVE", "TERMINATION_REQUESTED"], attempts: ["PENDING"] });
  assert.equal(result.response.code, 202);
  assert.equal(result.response.body.cancelled, false);
  assert.equal(result.response.body.cancellationPending, true);
  assert.equal(result.terminationCalls, 1);
  assert.equal(result.updates.length, 0);
});

test("Cashfree cancellation does not repeat a pending termination", async () => {
  const result = await runCancellation({ statuses: ["TERMINATION_REQUESTED"], attempts: ["PENDING"] });
  assert.equal(result.response.code, 202);
  assert.equal(result.terminationCalls, 0);
});

test("Cashfree cancellation does not unlock an expired order with a pending payment", async () => {
  const pending = await runCancellation({ statuses: ["EXPIRED"], attempts: ["PENDING"] });
  const dropped = await runCancellation({ statuses: ["EXPIRED"], attempts: ["USER_DROPPED"] });
  assert.equal(pending.response.code, 202);
  assert.equal(pending.response.body.cancelled, false);
  assert.equal(pending.updates.length, 0);
  assert.equal(dropped.response.code, 200);
  assert.equal(dropped.response.body.cancelled, true);
});

test("Cashfree cancellation refuses paid, mismatched, and other customers' orders", async () => {
  const paid = await runCancellation({ statuses: ["PAID"] });
  const mismatched = await runCancellation({ statuses: ["ACTIVE"], amount: 120 });
  const foreign = await runCancellation({ statuses: ["ACTIVE"], owner: "another-customer" });
  assert.equal(paid.response.code, 409);
  assert.equal(mismatched.response.code, 502);
  assert.equal(foreign.response.code, 403);
  assert.equal(paid.terminationCalls + mismatched.terminationCalls + foreign.terminationCalls, 0);
});

test("Cashfree termination uses the sandbox order endpoint and an idempotency key", async () => {
  let request;
  const context = {
    module: { exports: {} },
    process: { env: {} },
    require(name) {
      if (name === "crypto") return require("node:crypto");
      if (name === "axios") return {
        patch: async (url, body, options) => {
          request = { url, body, options };
          return { data: { order_status: "TERMINATION_REQUESTED" } };
        },
      };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  };
  vm.runInNewContext(serviceSource, context);
  await context.module.exports.terminateCashfreeOrder(
    { mode: "test", clientId: "test-id", clientSecret: "test-secret" },
    cashfreeOrderId,
  );
  assert.equal(request.url, `https://sandbox.cashfree.com/pg/orders/${cashfreeOrderId}`);
  assert.equal(request.body.order_status, "TERMINATED");
  assert.match(request.options.headers["x-idempotency-key"], /^[0-9a-f]{8}-/);
});
