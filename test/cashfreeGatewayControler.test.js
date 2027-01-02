const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../controlers/cashfreeGatewayControler.js"), "utf8");

const checkConnection = async (providerStatus) => {
  const context = {
    exports: {},
    require(name) {
      if (name === "crypto") return { randomUUID: () => "12345678-1234-1234-1234-123456789abc" };
      if (name === "../modals/setting") return {
        SettingAdmin: { findOne: () => ({ lean: async () => ({ PaymentGateways: { Cashfree: {} } }) }) },
      };
      if (name === "../utils/cashfreeService") return {
        getCashfreeCredentials: () => ({ mode: "test" }),
        fetchCashfreeOrder: async () => { throw { response: { status: providerStatus } }; },
      };
      throw new Error(`Unexpected module: ${name}`);
    },
  };
  vm.runInNewContext(source, context);
  const res = {
    code: 200,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await context.exports.checkConnection({ query: { mode: "test" } }, res);
  return res;
};

test("Cashfree connection check accepts an authenticated unknown order", async () => {
  const res = await checkConnection(404);
  assert.equal(res.code, 200);
  assert.equal(res.body.status, true);
});

test("Cashfree connection check reports rejected credentials", async () => {
  const res = await checkConnection(401);
  assert.equal(res.code, 422);
  assert.equal(res.body.status, false);
  assert.match(res.body.message, /rejected the saved test credentials/);
});
