const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const loadService = (activeMode = "test") => {
  const clients = [];
  class Razorpay {
    constructor(credentials) {
      clients.push(credentials);
      this.orders = {
        create: async (options) => ({ id: "order_123", amount: options.amount }),
        fetchPayments: async () => ({ items: [{ id: "pay_123", status: "captured" }] }),
      };
      this.payments = {
        fetch: async () => ({ id: "pay_123", status: "captured" }),
      };
    }
  }
  const context = {
    module: { exports: {} },
    console: { error() {} },
    require(name) {
      if (name === "razorpay") return Razorpay;
      if (name === "../modals/setting") return {
        SettingAdmin: {
          findOne: () => ({ lean: async () => ({
            PaymentGateways: { RazorPayKey: {
              test: "test_key", live: "live_key", secretKey: "secret", activeMode,
            } },
          }) }),
        },
      };
      if (name === "./telegram_logs") return async () => {};
      return {};
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../utils/razorpayService.js"), "utf8"), context);
  return { service: context.module.exports, clients };
};

test("Razorpay creates an order with the selected test key and paise amount", async () => {
  const { service, clients } = loadService("test");
  const order = await service.createRazorpayOrder(125.5, "INR", "receipt_1");
  assert.equal(order.id, "order_123");
  assert.equal(order.amount, 12550);
  assert.equal(clients[0].key_id, "test_key");
});

test("Razorpay verifies an existing live order with its original mode after mode changes", async () => {
  const { service, clients } = loadService("test");
  const result = await service.verifyRazorpayPayment("pay_123", "order_123", "live");
  assert.equal(result.success, true);
  assert.equal(clients[0].key_id, "live_key");
});
