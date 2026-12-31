const crypto = require("node:crypto");

const RETURN_POLICY = Object.freeze({
  NO_RETURN: "No Return",
  NO_EXCHANGE: "No Exchange",
  THREE_DAY_RETURN: "3 Day Return",
  TEN_DAY_RETURN: "10 Days Return",
});

const RETURN_POLICY_TITLES = Object.freeze(Object.values(RETURN_POLICY));

// Older order snapshots without a saved policy retain their legacy return
// window. Product API responses use resolveProductReturnPolicy below instead.
const LEGACY_GLOBAL_RETURN_WINDOW_DAYS = 10;
const RETURN_MAX_IMAGES = 5;
const RETURN_IMAGE_MAX_MB = 5;
const RETURN_IMAGES_REQUIRED = false;
const DAY_MS = 24 * 60 * 60 * 1000;

const normalizeReturnPolicyTitle = (value) => {
  const rawTitle =
    typeof value === "string"
      ? value
      : value && typeof value === "object"
        ? value.title
        : "";
  const normalized = String(rawTitle || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  if (["no return", "non returnable", "not returnable"].includes(normalized)) {
    return RETURN_POLICY.NO_RETURN;
  }
  if (["no exchange", "non returnable and no exchange"].includes(normalized)) {
    return RETURN_POLICY.NO_EXCHANGE;
  }
  if (["3 day return", "3 days return", "3-day return", "3-days return"].includes(normalized)) {
    return RETURN_POLICY.THREE_DAY_RETURN;
  }
  if (["10 day return", "10 days return", "10-day return", "10-days return"].includes(normalized)) {
    return RETURN_POLICY.TEN_DAY_RETURN;
  }

  return null;
};

const parseReturnPolicyInput = (value) => {
  if (value === undefined || value === null || value === "") return null;

  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = value;
    }
  }

  const title = normalizeReturnPolicyTitle(parsed);
  if (!title) {
    throw new Error(`Return policy must be one of: ${RETURN_POLICY_TITLES.join(", ")}`);
  }

  return { title };
};

const getLegacyReturnPolicyTitle = (serviceScope) =>
  String(serviceScope || "").trim().toLowerCase() === "global"
    ? RETURN_POLICY.TEN_DAY_RETURN
    : RETURN_POLICY.NO_RETURN;

const resolveReturnPolicy = (returnProduct, serviceScope = "city") => {
  const saved =
    returnProduct && typeof returnProduct === "object" && !Array.isArray(returnProduct)
      ? returnProduct
      : {};
  const title = normalizeReturnPolicyTitle(saved.title);

  return {
    ...saved,
    title: title || getLegacyReturnPolicyTitle(serviceScope),
  };
};

// Product APIs must report the policy saved on the product. A missing or
// malformed legacy value should not become a 10-day return just because the
// selected store is global. New products default to No Return in Admin, so use
// the same safe default for older records that have no valid saved title.
const resolveProductReturnPolicy = (returnProduct) => {
  const saved =
    returnProduct && typeof returnProduct === "object" && !Array.isArray(returnProduct)
      ? returnProduct
      : {};
  const title = normalizeReturnPolicyTitle(returnProduct);

  return {
    ...saved,
    title: title || RETURN_POLICY.NO_RETURN,
  };
};

const stableFallbackPolicyId = (productId) => {
  if (productId === undefined || productId === null || productId === "") {
    return undefined;
  }

  // Older product records may not have the returnProduct subdocument (and
  // therefore have no subdocument _id). Give API responses a stable, valid
  // ObjectId-shaped fallback without changing the database or generating a
  // different ID on every request.
  return crypto
    .createHash("sha256")
    .update(`fivlia:returnProduct:${String(productId)}`)
    .digest("hex")
    .slice(0, 24);
};

const resolveProductReturnPolicyForProduct = (product) => {
  if (!product || typeof product !== "object" || Array.isArray(product)) {
    return resolveProductReturnPolicy(product);
  }

  const resolved = resolveProductReturnPolicy(product.returnProduct);
  if (resolved._id) return resolved;

  const fallbackId = stableFallbackPolicyId(product._id);
  return fallbackId ? { ...resolved, _id: fallbackId } : resolved;
};

const withReturnPolicy = (product) => {
  if (!product || typeof product !== "object" || Array.isArray(product)) {
    return product;
  }

  return {
    ...product,
    returnProduct: resolveProductReturnPolicyForProduct(product),
  };
};

const getReturnWindowDays = (returnProduct, serviceScope = "city") => {
  const title = resolveReturnPolicy(returnProduct, serviceScope).title;
  if (title === RETURN_POLICY.THREE_DAY_RETURN) return 3;
  if (title === RETURN_POLICY.TEN_DAY_RETURN) return 10;
  return 0;
};

const itemKey = (productId, varientId) =>
  `${String(productId)}|${varientId ? String(varientId) : ""}`;

// Quantity already asked for in earlier requests (rejected ones do not count)
const requestedQtyMap = (order) => {
  const map = new Map();
  for (const rr of order?.returnRequests || []) {
    if (rr.status === "rejected") continue;
    for (const it of rr.items || []) {
      const key = itemKey(it.productId, it.varientId);
      const quantity = Number(it.quantity);
      if (Number.isFinite(quantity) && quantity > 0) {
        map.set(key, (map.get(key) || 0) + quantity);
      }
    }
  }
  return map;
};

// Quantity that can still be returned, per order item key
const remainingQtyMap = (order) => {
  const requested = requestedQtyMap(order);
  const ordered = new Map();
  for (const it of order?.items || []) {
    const key = itemKey(it.productId, it.varientId);
    const quantity = Number(it.quantity);
    if (Number.isFinite(quantity) && quantity > 0) {
      ordered.set(key, (ordered.get(key) || 0) + quantity);
    }
  }
  const remaining = new Map();
  for (const [key, quantity] of ordered) {
    remaining.set(key, Math.max(0, quantity - (requested.get(key) || 0)));
  }
  return remaining;
};

const getReturnItemEligibility = (
  order,
  item,
  now = new Date(),
  remainingQuantity,
) => {
  const policy = resolveReturnPolicy(item?.returnProduct, order?.serviceScope);
  const windowDays = getReturnWindowDays(policy);
  const deliveredAt = order?.orderDeliveredTime || null;
  const availableQuantity =
    remainingQuantity === undefined
      ? remainingQtyMap(order).get(itemKey(item?.productId, item?.varientId)) || 0
      : remainingQuantity;
  const base = {
    productId: item?.productId || null,
    varientId: item?.varientId || null,
    policy: policy.title,
    canRequestReturn: false,
    reason: "",
    windowDays,
    deliveredAt,
    returnWindowEndsAt: null,
    daysLeft: 0,
    remainingQuantity: availableQuantity,
  };

  if (!windowDays) {
    return {
      ...base,
      reason:
        policy.title === RETURN_POLICY.NO_EXCHANGE
          ? "This product cannot be returned or exchanged"
          : "This product is not eligible for return",
    };
  }
  if (String(order?.orderStatus || "").trim().toLowerCase() !== "delivered") {
    return { ...base, reason: "Order is not delivered yet" };
  }
  if (!deliveredAt) {
    return { ...base, reason: "Delivery time is not recorded for this order" };
  }

  const endsAt = new Date(new Date(deliveredAt).getTime() + windowDays * DAY_MS);
  if (Number.isNaN(endsAt.getTime())) {
    return { ...base, reason: "Delivery time is invalid for this order" };
  }
  const millisecondsLeft = endsAt.getTime() - now.getTime();
  const withWindow = {
    ...base,
    returnWindowEndsAt: endsAt,
    daysLeft: millisecondsLeft > 0 ? Math.ceil(millisecondsLeft / DAY_MS) : 0,
  };

  if (millisecondsLeft <= 0) {
    return {
      ...withWindow,
      reason: `Return window of ${windowDays} days has ended`,
    };
  }
  if (availableQuantity <= 0) {
    return { ...withWindow, reason: "Return already requested for this item" };
  }

  return { ...withWindow, canRequestReturn: true };
};

const getReturnEligibility = (order, now = new Date()) => {
  const items = Array.isArray(order?.items) ? order.items : [];
  const remaining = remainingQtyMap(order);
  const itemEligibility = items.map((item) =>
    getReturnItemEligibility(
      order,
      item,
      now,
      remaining.get(itemKey(item?.productId, item?.varientId)) || 0,
    ),
  );
  const eligibleItems = itemEligibility.filter((item) => item.canRequestReturn);
  const windows = [...new Set(itemEligibility.map((item) => item.windowDays).filter(Boolean))];
  const eligibleWindows = [...new Set(eligibleItems.map((item) => item.windowDays))];
  const eligibleEndTimes = [
    ...new Set(
      eligibleItems
        .map((item) => item.returnWindowEndsAt?.getTime())
        .filter(Number.isFinite),
    ),
  ];
  const daysLeft = eligibleItems.reduce(
    (max, item) => Math.max(max, item.daysLeft),
    0,
  );

  let reason = "";
  if (!eligibleItems.length) {
    if (String(order?.orderStatus || "").trim().toLowerCase() !== "delivered") {
      reason = "Order is not delivered yet";
    } else if (!order?.orderDeliveredTime) {
      reason = "Delivery time is not recorded for this order";
    } else if (itemEligibility.length) {
      reason = itemEligibility.every((item) => item.reason === itemEligibility[0].reason)
        ? itemEligibility[0].reason
        : "No items are eligible for return";
    } else {
      reason = "Order has no items to return";
    }
  }

  return {
    canRequestReturn: eligibleItems.length > 0,
    reason,
    // Keep windowDays numeric for older mobile clients. New clients should use
    // each item entry when a mixed-policy order has different windows.
    windowDays: eligibleWindows.length
      ? Math.max(...eligibleWindows)
      : windows.length
        ? Math.max(...windows)
        : 0,
    windowDaysVaries: eligibleWindows.length > 1,
    deliveredAt: order?.orderDeliveredTime || null,
    returnWindowEndsAt:
      eligibleEndTimes.length === 1 ? new Date(eligibleEndTimes[0]) : null,
    daysLeft,
    items: itemEligibility,
  };
};

const RETURN_STATUS_LABELS = {
  requested: "Return Requested",
  approved: "Return Approved",
  picked: "Return Picked Up",
  refunded: "Returned",
};

const getReturnDisplayStatus = (order) => {
  const base = String(order?.orderStatus || "");
  const all = order?.returnRequests || [];
  const active = all.filter((request) => request?.status && request.status !== "rejected");
  const none = {
    displayStatus: base,
    returnStatus: all.length ? "rejected" : "",
    isPartialReturn: false,
  };
  if (!active.length || base.trim().toLowerCase() !== "delivered") return none;

  const latest = active.reduce((a, b) =>
    new Date(b.requestedAt || 0) >= new Date(a.requestedAt || 0) ? b : a,
  );
  const isPartialReturn = [...remainingQtyMap(order).values()].some((quantity) => quantity > 0);
  const displayStatus =
    latest.status === "refunded" && isPartialReturn
      ? "Partially Returned"
      : RETURN_STATUS_LABELS[latest.status] || base;

  return { displayStatus, returnStatus: latest.status, isPartialReturn };
};

module.exports = {
  RETURN_POLICY,
  RETURN_POLICY_TITLES,
  // Kept as a compatibility export for existing internal callers. New policy
  // decisions must use the saved product policy via getReturnWindowDays.
  RETURN_WINDOW_DAYS: LEGACY_GLOBAL_RETURN_WINDOW_DAYS,
  LEGACY_GLOBAL_RETURN_WINDOW_DAYS,
  RETURN_MAX_IMAGES,
  RETURN_IMAGE_MAX_MB,
  RETURN_IMAGES_REQUIRED,
  normalizeReturnPolicyTitle,
  parseReturnPolicyInput,
  resolveReturnPolicy,
  resolveProductReturnPolicy,
  resolveProductReturnPolicyForProduct,
  withReturnPolicy,
  getReturnWindowDays,
  getReturnItemEligibility,
  itemKey,
  remainingQtyMap,
  getReturnEligibility,
  getReturnDisplayStatus,
};
