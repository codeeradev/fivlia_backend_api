const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RETURN_POLICY,
  parseReturnPolicyInput,
  resolveReturnPolicy,
  resolveProductReturnPolicy,
  resolveProductReturnPolicyForProduct,
  withReturnPolicy,
  getReturnItemEligibility,
  getReturnEligibility,
} = require("../utils/returnPolicy");

test("normalizes the four supported product return policies", () => {
  assert.equal(parseReturnPolicyInput("No Return").title, RETURN_POLICY.NO_RETURN);
  assert.equal(parseReturnPolicyInput('{"title":"No Exchange"}').title, RETURN_POLICY.NO_EXCHANGE);
  assert.equal(parseReturnPolicyInput("3 days return").title, RETURN_POLICY.THREE_DAY_RETURN);
  assert.equal(parseReturnPolicyInput("10 Day Return").title, RETURN_POLICY.TEN_DAY_RETURN);
  assert.throws(() => parseReturnPolicyInput("30 Day Return"), /Return policy must be one of/);
});

test("keeps explicit product policy for both local and global products", () => {
  for (const serviceScope of ["city", "global"]) {
    const product = withReturnPolicy(
      { productName: "Test", returnProduct: { title: "3 Day Return" } },
      serviceScope,
    );
    assert.equal(product.returnProduct.title, RETURN_POLICY.THREE_DAY_RETURN);
  }
});

test("order compatibility resolver keeps the legacy scope fallback", () => {
  assert.equal(resolveReturnPolicy(null, "global").title, RETURN_POLICY.TEN_DAY_RETURN);
  assert.equal(resolveReturnPolicy(null, "city").title, RETURN_POLICY.NO_RETURN);
});

test("product APIs default missing or invalid saved policies to No Return in every scope", () => {
  for (const serviceScope of ["city", "global"]) {
    assert.equal(
      withReturnPolicy({ productName: "Missing policy" }, serviceScope)
        .returnProduct.title,
      RETURN_POLICY.NO_RETURN,
    );
    assert.equal(
      resolveProductReturnPolicy({ _id: "policy-id", title: "unknown" }).title,
      RETURN_POLICY.NO_RETURN,
    );
  }
});

test("product API fallback includes a stable returnProduct id and title", () => {
  const product = { _id: "685123456789abcdef012345", productName: "Legacy product" };
  const first = resolveProductReturnPolicyForProduct(product);
  const second = resolveProductReturnPolicyForProduct(product);
  const wrapped = withReturnPolicy(product);

  assert.match(first._id, /^[a-f0-9]{24}$/);
  assert.equal(first._id, second._id);
  assert.equal(first.title, RETURN_POLICY.NO_RETURN);
  assert.deepEqual(wrapped.returnProduct, first);
});

test("product API fallback preserves a saved returnProduct id", () => {
  const product = {
    _id: "685123456789abcdef012345",
    returnProduct: { _id: "685abcdef0123456789abcde", title: "3 Day Return" },
  };

  assert.deepEqual(resolveProductReturnPolicyForProduct(product), {
    _id: "685abcdef0123456789abcde",
    title: RETURN_POLICY.THREE_DAY_RETURN,
  });
});

test("product APIs preserve explicitly saved 10-day policies", () => {
  const product = withReturnPolicy({
    returnProduct: { _id: "policy-id", title: RETURN_POLICY.TEN_DAY_RETURN },
  });

  assert.deepEqual(product.returnProduct, {
    _id: "policy-id",
    title: RETURN_POLICY.TEN_DAY_RETURN,
  });
});

test("new global orders use the product policy, including the No Return default", () => {
  const deliveredAt = new Date("2026-12-20T10:00:00.000Z");
  for (const [savedPolicy, expectedPolicy, expectedWindowDays] of [
    [undefined, RETURN_POLICY.NO_RETURN, 0],
    [{ title: RETURN_POLICY.THREE_DAY_RETURN }, RETURN_POLICY.THREE_DAY_RETURN, 3],
  ]) {
    const item = {
      productId: "product-a",
      varientId: "variant-a",
      quantity: 1,
      returnProduct: resolveProductReturnPolicyForProduct({
        _id: "685123456789abcdef012345",
        returnProduct: savedPolicy,
      }),
    };
    const order = {
      serviceScope: "global",
      orderStatus: "Delivered",
      orderDeliveredTime: deliveredAt,
      items: [item],
    };
    const eligibility = getReturnItemEligibility(
      order,
      item,
      new Date("2026-12-21T10:00:00.000Z"),
    );
    assert.equal(item.returnProduct.title, expectedPolicy);
    assert.equal(eligibility.policy, expectedPolicy);
    assert.equal(eligibility.windowDays, expectedWindowDays);
    assert.equal(eligibility.canRequestReturn, expectedWindowDays > 0);
  }
});

test("3-day and 10-day policies are checked from delivery time for local orders", () => {
  const deliveredOrder = {
    serviceScope: "city",
    orderStatus: "Delivered",
    orderDeliveredTime: new Date("2026-12-20T10:00:00.000Z"),
    items: [
      {
        productId: "product-3-day",
        varientId: "variant-3-day",
        quantity: 1,
        returnProduct: { title: RETURN_POLICY.THREE_DAY_RETURN },
      },
      {
        productId: "product-10-day",
        varientId: "variant-10-day",
        quantity: 1,
        returnProduct: { title: RETURN_POLICY.TEN_DAY_RETURN },
      },
    ],
  };

  const threeDayItem = getReturnItemEligibility(
    deliveredOrder,
    deliveredOrder.items[0],
    new Date("2026-12-23T09:59:59.000Z"),
  );
  assert.equal(threeDayItem.canRequestReturn, true);
  assert.equal(threeDayItem.windowDays, 3);

  const expiredThreeDayItem = getReturnItemEligibility(
    deliveredOrder,
    deliveredOrder.items[0],
    new Date("2026-12-23T10:00:00.000Z"),
  );
  assert.equal(expiredThreeDayItem.canRequestReturn, false);

  const tenDayItem = getReturnItemEligibility(
    deliveredOrder,
    deliveredOrder.items[1],
    new Date("2026-12-30T09:59:59.000Z"),
  );
  assert.equal(tenDayItem.canRequestReturn, true);
  assert.equal(tenDayItem.windowDays, 10);

  const mixedOrderInfo = getReturnEligibility(
    deliveredOrder,
    new Date("2026-12-22T10:00:00.000Z"),
  );
  assert.equal(mixedOrderInfo.canRequestReturn, true);
  assert.equal(mixedOrderInfo.windowDays, 10);
  assert.equal(mixedOrderInfo.windowDaysVaries, true);
  assert.deepEqual(
    mixedOrderInfo.items.map((item) => item.windowDays),
    [3, 10],
  );
});

test("invalid delivery timestamps do not make a return eligible", () => {
  const order = {
    serviceScope: "city",
    orderStatus: "Delivered",
    orderDeliveredTime: "not-a-date",
    items: [
      {
        productId: "product-a",
        varientId: "variant-a",
        quantity: 1,
        returnProduct: { title: RETURN_POLICY.THREE_DAY_RETURN },
      },
    ],
  };

  const eligibility = getReturnEligibility(order);
  assert.equal(eligibility.canRequestReturn, false);
  assert.match(eligibility.items[0].reason, /Delivery time is invalid/);
});

test("No Return and No Exchange products cannot be returned", () => {
  const order = {
    serviceScope: "global",
    orderStatus: "Delivered",
    orderDeliveredTime: new Date("2026-12-20T10:00:00.000Z"),
    items: [
      {
        productId: "no-return",
        varientId: "variant-a",
        quantity: 1,
        returnProduct: { title: RETURN_POLICY.NO_RETURN },
      },
      {
        productId: "no-exchange",
        varientId: "variant-b",
        quantity: 1,
        returnProduct: { title: RETURN_POLICY.NO_EXCHANGE },
      },
    ],
  };

  const eligibility = getReturnEligibility(order, new Date("2026-12-21T10:00:00.000Z"));
  assert.equal(eligibility.canRequestReturn, false);
  assert.equal(eligibility.items[0].canRequestReturn, false);
  assert.equal(eligibility.items[1].canRequestReturn, false);
  assert.match(eligibility.items[1].reason, /cannot be returned or exchanged/);
});
