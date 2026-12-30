const { Cart } = require("../modals/cart");
const Store = require("../modals/store");
const { ZoneData } = require("../modals/cityZone");
const { isWithinZone, getZoneWindowConfig } = require("../config/google");

const CART_ADDRESS_WARNING_MESSAGE =
  "Your cart has items from a local store that does not deliver to this address. " +
  "Continuing will empty your cart.";
const GLOBAL_TO_LOCAL_CART_WARNING_MESSAGE =
  "Your cart has items from a global store. Changing to a local delivery area will empty your cart.";

const getCartLocationConflictType = (serviceScope, isInsideActiveZone) => {
  const isGlobalStore = serviceScope === "global";
  if (isGlobalStore && isInsideActiveZone) return "global_to_zone";
  if (!isGlobalStore && !isInsideActiveZone) return "zone_to_global";
  return null;
};

const getCartWarningMessage = (type) =>
  type === "global_to_zone"
    ? GLOBAL_TO_LOCAL_CART_WARNING_MESSAGE
    : CART_ADDRESS_WARNING_MESSAGE;

const toCoord = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

// Is the point inside any active zone (same rule addCart uses)?
const isInsideAnyActiveZone = async (lat, lng) => {
  const [zoneDocs, zoneWindowConfig] = await Promise.all([
    ZoneData.find({}),
    getZoneWindowConfig(),
  ]);
  const activeZones = zoneDocs.flatMap((doc) =>
    (doc.zones || []).filter((z) => z.status === true),
  );
  return activeZones.some((zone) =>
    isWithinZone(lat, lng, zone, zoneWindowConfig),
  );
};

// A cart is incompatible when its store scope and the destination's delivery
// scope differ: local cart outside all active zones, or global cart inside one.
// Never throws: on any problem returns null so the calling API is unaffected.
const getCartLocationConflict = async (userId, latitude, longitude) => {
  try {
    const lat = toCoord(latitude);
    const lng = toCoord(longitude);
    if (!userId || lat === null || lng === null) return null;

    const cartItem = await Cart.findOne({ userId }).select("storeId").lean();
    if (!cartItem?.storeId) return null; // empty cart -> nothing to warn

    const store = await Store.findById(cartItem.storeId)
      .select("serviceScope")
      .lean();
    if (!store) return null;

    const isInsideActiveZone = await isInsideAnyActiveZone(lat, lng);
    const type = getCartLocationConflictType(
      store.serviceScope,
      isInsideActiveZone,
    );
    return type ? { type, message: getCartWarningMessage(type) } : null;
  } catch (err) {
    console.error("getCartLocationConflict error:", err.message);
    return null;
  }
};

// Keep the old exported helper for any existing internal or external callers.
const hasZoneToGlobalCartConflict = async (userId, latitude, longitude) => {
  const conflict = await getCartLocationConflict(userId, latitude, longitude);
  return conflict?.type === "zone_to_global";
};

// Object added to the address API responses. No product info, only a warning.
const buildCartWarning = async (userId, latitude, longitude) => {
  const conflict = await getCartLocationConflict(userId, latitude, longitude);
  return conflict
    ? {
        show: true,
        type: conflict.type,
        message: conflict.message,
        clearCartApi: "/clearCartOnAddressChange",
      }
    : { show: false };
};

// App re-sends the same request with confirmCartClear=true after the user taps OK
const isCartClearConfirmed = (req) => {
  const v = req?.body?.confirmCartClear;
  return v === true || v === "true";
};

const cartWarningBody = (type = "zone_to_global") => ({
  show: true,
  type,
  message: getCartWarningMessage(type),
});

module.exports = {
  isCartClearConfirmed,
  cartWarningBody,
  hasZoneToGlobalCartConflict,
  getCartLocationConflict,
  getCartLocationConflictType,
  buildCartWarning,
  CART_ADDRESS_WARNING_MESSAGE,
};
