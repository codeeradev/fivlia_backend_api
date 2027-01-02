const { getLocalPlatformFee, roundPlatformFeeAmount } = require("../utils/platformFee");
const { roundMoney, calculatePayableTotal } = require("../utils/money");
const { getSettingsForGlobalDelivery } = require("../utils/globalDeliverySettings");
const {
  buildCashfreeOrderPayload,
  canRetryCashfreeOrder,
  createCashfreeOrder,
  fetchCashfreeOrder,
  fetchCashfreePayments,
  hasUnresolvedCashfreePayment,
  terminateCashfreeOrder,
  getCashfreeCredentials,
  isCashfreeOrderPaid,
  normalizeCashfreePhone,
  stableIdempotencyKey,
  verifyCashfreeWebhookSignature,
} = require("../utils/cashfreeService");
const CashfreeWebhookEvent = require("../modals/cashfreeWebhookEvent");
const CashfreeRefund = require("../modals/cashfreeRefund");
const {
  applyCashfreeRefundWebhook,
  cashfreeWebhookEventKey,
} = require("./cashfreeEasySplitControler");

const serializeOrderAmounts = (order) => {
  const data = order && typeof order.toObject === "function" ? order.toObject() : { ...(order || {}) };
  const amount = roundPlatformFeeAmount(data.platformFeeAmount ?? data.platformFee);
  const hasTotal = data.totalAmount != null || data.totalPrice != null;
  const hasDeliveryCharge = data.deliveryCharge != null || data.deliveryCharges != null;
  const totalAmount = hasTotal
    ? roundMoney(data.totalAmount ?? data.totalPrice)
    : undefined;
  const deliveryCharge = hasDeliveryCharge
    ? roundMoney(data.deliveryCharge ?? data.deliveryCharges)
    : undefined;

  return {
    ...data,
    ...(hasTotal ? { totalAmount, totalPrice: totalAmount } : {}),
    ...(hasDeliveryCharge
      ? { deliveryCharge, deliveryCharges: deliveryCharge }
      : {}),
    platformFee: amount,
    platformFeeAmount: amount,
  };
};
const mongoose = require("mongoose");
const { Order, TempOrder } = require("../modals/order");
const { ZoneData } = require("../modals/cityZone");
const admin = require("../firebase/firebase");
const Products = require("../modals/Product");
const { Cart } = require("../modals/cart");
const autoAssignDriver = require("../config/driverOrderAccept/AutoAssignDriver");
const {
  updateDispatchState,
  clearDispatchTimeout,
} = require("../config/driverOrderAccept/assignDriver");
const driver = require("../modals/driver");
const User = require("../modals/User");
const Status = require("../modals/deliveryStatus");
const { SettingAdmin } = require("../modals/setting");
const Address = require("../modals/Address");
const BulkOrderRequest = require("../modals/bulkOrderRequest");
const stock = require("../modals/StoreStock");
const admin_transaction = require("../modals/adminTranaction");
const store_transaction = require("../modals/storeTransaction");
const Notification = require("../modals/Notification");
const Assign = require("../modals/driverModals/assignments");
const sendNotification = require("../firebase/pushnotification");
const Store = require("../modals/store");
const Category = require("../modals/category");
const Rating = require("../modals/rating");
const DriverRating = require("../modals/DriverRating");
const Transaction = require("../modals/driverModals/transaction");
const AdminStaff = require("../modals/roleBase/adminStaff");
const crypto = require("crypto");
const { resolveSellerDeliveryPricing } = require("../utils/sellerDelivery");
const {
  findShippingPlatform,
  buildTrackingUrl,
} = require("../utils/shippingPlatforms");
const {
  getReturnEligibility,
  getReturnDisplayStatus,
  resolveReturnPolicy,
  resolveProductReturnPolicyForProduct,
} = require("../utils/returnPolicy");
const {
  isGlobalStore,
  getOrderScope,
  computeGlobalShippingCharge,
  isGlobalCodAllowed,
  getGlobalDeliveryRule,
  getWebsiteGlobalSettings,
} = require("../utils/globalDelivery");
const {
  getAppliedOfferContext,
  buildOfferPreviewText,
} = require("../utils/storeOffer");

const {
  getStoresWithinRadius,
  isWithinZone,
  getZoneWindowConfig,
  getCurrentZoneWindowMode,
} = require("../config/google");
const {
  sellerSocketMap,
  adminSocketMap,
  driverSocketMap,
} = require("../utils/driverSocketMap");
const { removePendingDriverOffer } = require("../utils/pendingDriverOffers");
const {
  sendDriverOfferClosedPush,
} = require("../utils/driverOfferNotifications");
const { sendAdminNotification } = require("../utils/sendAdminNotification");
// new socket code of user order status
const {
  emitUserOrderStatusUpdate,
} = require("../utils/emitUserOrderStatusUpdate");
const {
  getDistanceMeters,
  getDistanceKm,
  computeDeliveryCharge,
  resolveDeliveryRatesForMode,
} = require("../utils/deliveryCharge");
const {
  buildPlatformPushConfig,
  CUSTOM_PUSH_SOUND,
  DEFAULT_PUSH_SOUND,
} = require("../utils/pushSoundConfig");

const {
  generateAndSendThermalInvoice,
  generateStoreInvoiceId,
} = require("../config/invoice");
const deliveryStatus = require("../modals/deliveryStatus");
const {
  getNextOrderId,
  FeeInvoiceId,
  getNextDriverId,
} = require("../config/counter");
const DriverReferralCommission = require("../modals/driverReferralCommission");

const getOfferContext = async (cartItems, storeId, now = new Date()) => {
  return getAppliedOfferContext(cartItems, storeId, now);
};
const {
  createRazorpayOrder,
  verifyRazorpayPayment,
  getCommison,
} = require("../utils/razorpayService");
const {
  FOOD_TYPE_ID,
  calculateOrderSettlement,
} = require("../utils/orderSettlement");

const telegramOrderLog = require("../utils/telegram_logs");

const MAX_DISTANCE_METERS = 5000;
const MAX_ATTEMPTS = 10; // retry 10 times (for example, every 30s = 5 minutes total)

const normalizeOrderStatus = (status) =>
  String(status || "")
    .trim()
    .toLowerCase();

const RETRY_INTERVAL = 10000;

// Helper: send repeated notifications until accepted
// const repeatNotifyStore = async (orderId, storeDoc, attempt = 1) => {
//   try {
//     const order = await Order.findOne({ orderId });
//     if (!order) return console.log(`⚠️ Order ${orderId} not found`);

//     // If store already accepted, stop retrying
//     if (order.orderStatus === "Accepted") {
//       console.log(`✅ Store accepted order ${orderId}, stopping retries`);
//       return;
//     }

//     // Otherwise, send notification again
//     await notifySeller(
//       storeDoc,
//       `⏰ Reminder: New Order #${order.orderId} still pending`,
//       `You have a pending order worth ₹${order.totalPrice}. Please accept or reject it.`,
//     );

//     console.log(
//       `🔁 Reminder sent to store ${storeDoc._id} for order ${orderId} (attempt ${attempt})`,
//     );

//     // Schedule next retry if not accepted yet
//     // if (attempt < MAX_ATTEMPTS) {
//     setTimeout(
//       () => repeatNotifyStore(orderId, storeDoc, attempt + 1),
//       RETRY_INTERVAL,
//     );
//     // } else {
//     //   console.log(`🚫 Max retries reached for order ${orderId}`);
//     // }
//   } catch (err) {
//     console.error(`Error in repeatNotifyStore:`, err);
//   }
// };

const notifySeller = async (
  sellerDoc,
  title,
  body,
  clickAction = "/dashboard1",
  data = {},
  soundType = CUSTOM_PUSH_SOUND,
) => {
  try {
    // ✅ Support both new (devices[]) and old (fcmToken) formats
    let tokens = [];

    // New structure: use devices array if available
    if (Array.isArray(sellerDoc.devices) && sellerDoc.devices.length > 0) {
      tokens = sellerDoc.devices
        .map((d) => d.fcmToken)
        .filter((t) => typeof t === "string" && t.trim() !== "");
    }

    // Fallback: use old single tokens if devices not defined
    if (tokens.length === 0) {
      tokens = [sellerDoc.fcmToken, sellerDoc.fcmTokenMobile].filter(Boolean);
    }

    if (tokens.length === 0) {
      console.warn(`⚠️ No valid FCM tokens found for seller ${sellerDoc._id}`);
      return;
    }

    // Send to each token (keep your existing logic)
    for (const token of tokens) {
      try {
        await sendNotification(
          token,
          title,
          body,
          clickAction,
          data,
          soundType,
        );
      } catch (err) {
        console.error(
          "notifySeller: sendNotification failed for token",
          token,
          err?.message || err,
        );

        // Optional cleanup of invalid tokens
        if (
          err?.errorInfo?.code === "messaging/registration-token-not-registered"
        ) {
          sellerDoc.devices = sellerDoc.devices?.filter(
            (d) => d.fcmToken !== token,
          );
          await sellerDoc
            .save()
            .catch(() =>
              console.warn("Failed to remove invalid token from sellerDoc"),
            );
        }
      }
    }
  } catch (error) {
    console.error("notifySeller error:", error.message || error);
  }
};

const toIST = (date) => {
  if (!date) return null;

  return (
    new Date(date)
      .toLocaleString("sv-SE", {
        timeZone: "Asia/Kolkata",
        hour12: false,
      })
      .replace(" ", "T") + "+05:30"
  );
};

exports.placeOrder = async (req, res) => {
  try {
    const { cartIds, addressId, instructions, storeId, paymentMode } = req.body;

    if (!cartIds?.length || !addressId || !storeId) {
      console.log(
        "cartIds, addressId and storeId are required something is missing.",
      );
      return res.status(400).json({
        message: "cartIds, addressId and storeId are required",
      });
    }

    const storeScopeDoc = await Store.findById(storeId, {
      serviceScope: 1,
      Authorized_Store: 1,
      businessType: 1,
      typeId: 1,
      sellFood: 1,
    }).lean();
    // The namespaced global storefront is authoritative for website orders;
    // regular app orders use the store's configured service scope.
    const isGlobalOrder =
      req.isWebsiteGlobalOrder === true || isGlobalStore(storeScopeDoc);
    const orderScope = isGlobalOrder ? "global" : getOrderScope(storeScopeDoc);

    const address = await Address.findById(addressId);

    if (!address) {
      console.log("Address not found");
      return res.status(400).json({
        message: "Address not found",
      });
    }

    const chargesData = isGlobalOrder
      ? await getSettingsForGlobalDelivery(SettingAdmin, address.pincode)
      : await SettingAdmin.findOne();

    const globalDeliveryRule = isGlobalOrder
      ? req.isWebsiteGlobalOrder
        ? getWebsiteGlobalSettings(chargesData, address.pincode)
        : getGlobalDeliveryRule(chargesData, address.pincode)
      : null;

    if (isGlobalOrder) {
      if (!globalDeliveryRule) {
        return res.status(400).json({ errorType: "global_delivery_unavailable", message: "Global delivery is not available for this PIN code." });
      }
      if (paymentMode === true && !isGlobalCodAllowed(chargesData, address.pincode, globalDeliveryRule)) {
        return res.status(400).json({ message: "Cash on delivery is not available for this PIN code." });
      }
    }

    const cartItems = await Cart.find({ _id: { $in: cartIds } });
    // console.log(chargesData);
    if (!cartItems || cartItems.length === 0) {
      console.log("Cart items not found.");
      return res
        .status(400)
        .json({ message: `Cart item with ID ${cartIds} not found.` });
    }

    const userId = cartItems[0].userId;
    if (req.user && (
      cartItems.length !== cartIds.length ||
      String(userId) !== String(req.user._id) ||
      String(address.userId) !== String(req.user._id) ||
      cartItems.some((item) =>
        String(item.userId) !== String(req.user._id) ||
        String(item.storeId) !== String(storeId))
    )) {
      return res.status(403).json({ message: "Cart or address does not belong to this customer and store." });
    }

    for (const item of cartItems) {
      const hasStock = await stock.exists({
        storeId: storeId,
        "stock.productId": item.productId,
        "stock.variantId": item.varientId,
        "stock.quantity": { $gte: item.quantity },
      });

      if (!hasStock) {
        return res.status(400).json({
          message: `Store does not have enough stock for ${item.name}`,
        });
      }
    }

    const offerContext = await getOfferContext(cartItems, storeId);
    const offerSummary = {
      cartDiscount: offerContext.cartDiscount.offer
        ? {
            _id: offerContext.cartDiscount.offer._id,
            title: offerContext.cartDiscount.offer.title,
            previewText: buildOfferPreviewText(offerContext.cartDiscount.offer),
            offerType: offerContext.cartDiscount.offer.offerType,
            discountScope: offerContext.cartDiscount.offer.discountScope,
            percent: offerContext.cartDiscount.percent,
            savings: offerContext.cartDiscount.discountAmount,
          }
        : null,
      freeProduct: offerContext.freeProductItem
        ? {
            _id: offerContext.freeProductOffer?._id || null,
            title: offerContext.freeProductOffer?.title || null,
            previewText: buildOfferPreviewText(offerContext.freeProductOffer),
            name: offerContext.freeProductItem.name,
            quantity: offerContext.freeProductItem.quantity,
            savings: offerContext.freeProductItem.freeProductSavings,
          }
        : null,
      freeDelivery: offerContext.freeDeliveryOffer
        ? {
            _id: offerContext.freeDeliveryOffer._id,
            title: offerContext.freeDeliveryOffer.title,
            previewText: buildOfferPreviewText(offerContext.freeDeliveryOffer),
            minimumOrderAmount:
              offerContext.freeDeliveryOffer.minimumOrderAmount ??
              offerContext.freeDeliveryOffer.limit,
          }
        : null,
      subtotal: offerContext.cartDiscount.subtotal,
      discountSavings: offerContext.cartDiscount.discountAmount,
      freeProductSavings: offerContext.freeProductItem?.freeProductSavings || 0,
      totalSavings:
        offerContext.cartDiscount.discountAmount +
        (offerContext.freeProductItem?.freeProductSavings || 0),
      finalSubtotal: offerContext.cartDiscount.finalSubtotal,
    };

    let nextOrderId = await getNextOrderId(true);
    console.log(`${nextOrderId} recived`);

    // OLD: flat delivery charge
    // let deliveryChargeRaw = chargesData.Delivery_Charges || 0;
    // let deliveryGstPercent = chargesData.Delivery_Charges_Gst || 0;
    // let totalDeliveryCharge =
    //   deliveryChargeRaw / (1 + deliveryGstPercent / 100);

    let deliveryChargeRaw = 0;
    let deliveryGstPercent = chargesData.Delivery_Charges_Gst || 0;
    let totalDeliveryCharge = 0;
    let deliveryDistanceKm = 0;
    let deliveryBaseCharge = 0;
    let freeDeliveryApplied = false;
    let freeDeliverySource = null;
    let freeDeliveryThreshold = 0;
    let sellerSponsoredDeliveryPayout = 0;
    const ready_in_min = chargesData.ready_in_min;

    const itemsTotal = offerContext.cartDiscount.finalSubtotal;
    const platformFeeAmount = getLocalPlatformFee(itemsTotal, chargesData).amount;

    // OLD: total price before distance-based delivery charge
    // let totalPrice = itemsTotal;
    // if (itemsTotal >= chargesData.freeDeliveryLimit) {
    //   totalPrice = itemsTotal + platformFeeAmount;
    //   deliveryChargeRaw = 0;
    // } else {
    //   totalPrice = itemsTotal + deliveryChargeRaw + platformFeeAmount;
    // }

    // const paymentOption = cartItems[0].paymentOption;

    // if (paymentMode === true && paymentOption !== true) {
    //   return res
    //     .status(401)
    //     .json({ message: "Cash On Delivery is not available in your zone" });
    // }

    const userLat = address.latitude;
    const userLng = address.longitude;

    const { matchedStores } = await getStoresWithinRadius(userLat, userLng);

    const storeExistsInZone = matchedStores.some(
      (store) => store._id.toString() === storeId.toString(),
    );
    console.log(`${storeExistsInZone} storeExistsInZone`);
    if (!storeExistsInZone) {
      await Cart.deleteMany({
        userId,
        storeId,
      });

      return res.status(400).json({
        message: "This store does not deliver to your address location.",
      });
    }

    // === Distance-based delivery charge ===
    const storeData = await Store.findById(storeId, {
      Latitude: 1,
      Longitude: 1,
      sellerFreeDeliveryEnabled: 1,
      sellerFreeDeliveryLimit: 1,
    }).lean();

    if (isGlobalOrder) {
      // Global store: PIN-code shipping (same function as getCart), no distance
      deliveryDistanceKm = 0;
      deliveryChargeRaw = computeGlobalShippingCharge(
        itemsTotal,
        chargesData,
        address.pincode,
        globalDeliveryRule,
      );
    } else {
      const storeLat = parseFloat(storeData?.Latitude);
      const storeLng = parseFloat(storeData?.Longitude);

      const mapApi = chargesData?.Map_Api?.[0] || {};
      const googleApi = mapApi.google || {};
      const googleApiKey = googleApi.status ? googleApi.api_key : null;

      let distanceMeters = 0;
      if (
        Number.isFinite(storeLat) &&
        Number.isFinite(storeLng) &&
        Number.isFinite(userLat) &&
        Number.isFinite(userLng)
      ) {
        distanceMeters = await getDistanceMeters({
          storeLat,
          storeLng,
          userLat,
          userLng,
          googleApiKey,
        });
      }

      const distanceKm = getDistanceKm(distanceMeters);
      deliveryDistanceKm = Number(distanceKm.toFixed(2));

      const zoneWindowConfig = await getZoneWindowConfig();
      const currentWindowMode = getCurrentZoneWindowMode(zoneWindowConfig);
      const { fixedFirstKm, perKm } = resolveDeliveryRatesForMode({
        settings: chargesData,
        mode: currentWindowMode,
      });

      deliveryChargeRaw = computeDeliveryCharge({
        distanceMeters,
        fixedFirstKm,
        perKm,
      });
    }

    deliveryBaseCharge = deliveryChargeRaw;

    // Global orders: the admin "global delivery charge" is final. No delivery GST
    // split and no driver payout (third party delivery).
    totalDeliveryCharge = isGlobalOrder
      ? 0
      : deliveryBaseCharge / (1 + deliveryGstPercent / 100);

    // Global orders: the global delivery charge is final, no free-delivery rule applies.
    if (!isGlobalOrder) {
      const deliveryPricing = resolveSellerDeliveryPricing({
        itemsTotal,
        settings: chargesData,
        store: storeData,
        freeDeliveryOffer: offerContext.freeDeliveryOffer,
        deliveryChargeRaw: deliveryBaseCharge,
        deliveryPayout: totalDeliveryCharge,
      });

      deliveryChargeRaw = deliveryPricing.customerDeliveryCharge;

      deliveryBaseCharge = deliveryPricing.deliveryBaseCharge;

      freeDeliveryApplied = deliveryPricing.freeDeliveryApplied;

      freeDeliverySource = deliveryPricing.freeDeliverySource;

      freeDeliveryThreshold = deliveryPricing.freeDeliveryThreshold;

      sellerSponsoredDeliveryPayout =
        deliveryPricing.sellerSponsoredDeliveryPayout;
    }

    deliveryChargeRaw = roundMoney(deliveryChargeRaw);
    deliveryBaseCharge = roundMoney(deliveryBaseCharge);
    totalDeliveryCharge = roundMoney(totalDeliveryCharge);
    const totalPrice = calculatePayableTotal(
      itemsTotal,
      platformFeeAmount,
      deliveryChargeRaw,
    );

    const cashOnDelivery = paymentMode === true;

    const orderItems = [];

    console.log(offerContext, "offerContext");
    for (const item of offerContext.cartDiscount.items) {
      const productId = item.productId || item._doc?.productId;

      const product = await Products.findById(productId)
        .select("tax category typeId foodTypeId isVeg returnProduct")
        .lean();
      if (!product) {
        console.error(`Product not found: ${item.productId}`);
        return res.status(400).json({
          message: `Product not found for ID: ${item.productId}`,
        });
      }

      const categoryId = product?.category?.[0]?._id;

      const category = await Category.findById(categoryId)
        .populate("typeId", "name")
        .select("typeId")
        .lean();

      const typeId = product.typeId || category?.typeId?._id;
      const typeName =
        String(product.typeId || "") === FOOD_TYPE_ID
          ? "food"
          : category?.typeId?.name;
      const gst = product.tax;

      const commision = await getCommison(product._id);

      orderItems.push({
        productId: item.productId,
        varientId: item.varientId,
        name: item.name,
        quantity: item.quantity,
        price: Number(item.finalUnitPrice),
        commision,
        image: item.image,
        gst,
        typeId,
        typeName,
        foodTypeId: product.foodTypeId,
        isVeg: product.isVeg,
        returnProduct: resolveProductReturnPolicyForProduct(product),
        offerId: item.offerId || null,
        offerTitle: item.offerTitle || null,
        offerType: item.offerType || null,
        offerPercent: item.offerPercent || 0,
        isOfferItem: item.isOfferApplied || false,
      });
    }

    if (offerContext.freeProductItem) {
      const freeProduct = await Products.findById(
        offerContext.freeProductItem.productId,
      )
        .select("tax category productName productThumbnailUrl typeId foodTypeId isVeg returnProduct")
        .lean();

      if (freeProduct) {
        const freeCategoryId = freeProduct?.category?.[0]?._id;
        const freeCategory = await Category.findById(freeCategoryId)
          .populate("typeId", "name")
          .select("typeId")
          .lean();

        const freeTypeId = freeProduct.typeId || freeCategory?.typeId?._id;

        orderItems.push({
          productId: offerContext.freeProductItem.productId,
          varientId: offerContext.freeProductItem.varientId,
          name: `${freeProduct.productName} (Free)`,
          quantity: offerContext.freeProductItem.quantity,
          price: 0,
          commision: 0,
          image:
            offerContext.freeProductItem.image ||
            freeProduct.productThumbnailUrl,
          gst: freeProduct.tax,
          typeId: freeTypeId,
          typeName:
            String(freeTypeId || "") === FOOD_TYPE_ID
              ? "food"
              : freeCategory?.typeId?.name,
          foodTypeId: freeProduct.foodTypeId,
          isVeg: freeProduct.isVeg,
          returnProduct: resolveProductReturnPolicyForProduct(freeProduct),
          offerId: offerContext.freeProductItem.offerId || null,
          offerTitle: offerContext.freeProductItem.offerTitle || null,
          offerType: offerContext.freeProductItem.offerType || "free_product",
          offerPercent: 0,
          isOfferItem: true,
        });
      }
    }

    if (paymentMode === true) {
      console.log(`${nextOrderId} goes for cash on delivery`);
      const newOrder = await Order.create({
        orderId: nextOrderId,
        items: orderItems,
        addressId,
        paymentStatus: "Successful",
        cashOnDelivery,
        totalPrice,
        instructions,
        userId,
        storeId,
        deliveryPayout: totalDeliveryCharge,
        deliveryCharges: deliveryChargeRaw,
        serviceScope: orderScope,
        deliveryDistanceKm,
        platformFee: platformFeeAmount,
        deliveryBaseCharge,
        freeDeliveryApplied,
        freeDeliverySource,
        freeDeliveryThreshold,
        sellerSponsoredDeliveryPayout,
        offerSummary,
        ready_in_min,
      });

      console.log(`${nextOrderId} doc created`);
      for (const item of offerContext.cartDiscount.items) {
        const dataStock = await stock.updateOne(
          {
            storeId: storeId,
            "stock.productId": item.productId,
            "stock.variantId": item.varientId,
          },
          {
            $inc: { "stock.$.quantity": -item.quantity },
          },
        );
        // console.log("dataStock", dataStock);
        await Products.updateOne(
          { _id: item.productId },
          { $inc: { purchases: item.quantity } },
        );
        console.log(
          `${nextOrderId} stock deducted for cart item ${item.productId}`,
        );
      }

      if (offerContext.freeProductItem) {
        await stock.updateOne(
          {
            storeId: storeId,
            "stock.productId": offerContext.freeProductItem.productId,
            "stock.variantId": offerContext.freeProductItem.varientId,
          },
          {
            $inc: {
              "stock.$.quantity": -offerContext.freeProductItem.quantity,
            },
          },
        );
        await Products.updateOne(
          { _id: offerContext.freeProductItem.productId },
          { $inc: { purchases: offerContext.freeProductItem.quantity } },
        );
      }

      await Cart.deleteMany({ _id: { $in: cartIds } });
      // console.log(`${nextOrderId} stock deducted cart deleted`);
      const sellerDoc = await Store.findById(storeId);

      await telegramOrderLog("📦 ORDER PLACED", {
        orderId: newOrder.orderId,
        userId: userId,
        storeId: storeId,
        storeName: sellerDoc?.storeName,
        amount: newOrder.totalPrice,
        paymentMode: "Cash On Delivery",
      });

      if (sellerDoc) {
        await notifySeller(
          sellerDoc,
          `New Order #${newOrder.orderId} Received`,
          `You’ve received a new order worth ₹${newOrder.totalPrice}.
           Please confirm and prepare for dispatch.`,
        );
        // console.log(
        //   `${nextOrderId} notification started for seller-> ${sellerDoc.storeName}`,
        // );

        await telegramOrderLog("🏪 STORE NOTIFIED", {
          orderId: newOrder.orderId,
          storeId: sellerDoc._id,
          storeName: sellerDoc.storeName,
        });
        // repeatNotifyStore(newOrder.orderId, sellerDoc);

        const sellerSocket = sellerSocketMap.get(sellerDoc._id.toString());
        if (sellerSocket)
          sellerSocket.emit("storeOrder", { orderId: newOrder.orderId });

        // ✅ Emit to admin as well
        const adminSocket = adminSocketMap.get("admin");
        if (adminSocket) {
          adminSocket.emit("storeOrder", {
            orderId: newOrder.orderId,
            storeId: sellerDoc._id,
            totalPrice: newOrder.totalPrice,
          });
          console.log(`👑 Sent new order(${newOrder.orderId}) to admin`);
        }
      }

      // 🔔 ADMIN FCM NOTIFICATION
      const admin = await AdminStaff.findOne({
        roleId: "6924308f010bf6509aecedf0",
      });
      // console.log("noti block next");
      if (admin?.fcmToken) {
        // console.log("noti block runned");
        try {
          await sendNotification(
            admin.fcmToken,
            "New Order Received 🛒",
            `Order #${newOrder.orderId} worth ₹${newOrder.totalPrice} placed.`,
            "/orders",
            {},
            CUSTOM_PUSH_SOUND,
          );
        } catch (err) {
          console.warn(
            "⚠️ User notification failed order status change:",
            err.response?.data?.error?.message || err.message,
          );
        }
      }

      sendAdminNotification({
        title: `New Order #${newOrder.orderId}`,
        description: `Order worth ₹${newOrder.totalPrice} placed from store ${
          sellerDoc.storeName || ""
        }`,
        type: "order",
        image: sellerDoc?.image || "",
        screen: "/orders",
        city: sellerDoc?.city || "",
        data: {
          orderId: newOrder.orderId,
          storeId: sellerDoc._id,
          totalPrice: newOrder.totalPrice,
        },
      });
      console.log(`Order(${newOrder.orderId}) placed successfully`);
      const orderResponse = serializeOrderAmounts(newOrder);
      return res.status(200).json({
        message: "Order placed successfully",
        subtotal: itemsTotal,
        deliveryPincode: isGlobalOrder ? address.pincode : null,
        deliveryRuleSource: globalDeliveryRule?.source || null,
        platformFeeAmount: orderResponse.platformFeeAmount,
        deliveryCharge: orderResponse.deliveryCharge,
        totalAmount: orderResponse.totalAmount,
        order: orderResponse,
      });
    } else {
      const paymentGateways = chargesData?.PaymentGateways || {};
      const cashfreeConfig = paymentGateways.Cashfree || {};
      const useCashfree = req.isWebsiteGlobalOrder === true &&
        chargesData?.PaymentGatewayStatus === true && cashfreeConfig.status === true;
      if (paymentGateways.PhonePe?.status === true && !useCashfree) {
        return res.status(409).json({ message: "PhonePe checkout is not configured. Please select a supported payment gateway." });
      }
      if (req.isWebsiteGlobalOrder === true && cashfreeConfig.status === true && !useCashfree) {
        return res.status(409).json({ message: "Payment gateway is disabled. Please contact support." });
      }
      if (useCashfree && totalPrice < 1) {
        return res.status(400).json({ message: "Cashfree online payment requires an order total of at least ₹1." });
      }
      const cashfreeMode = cashfreeConfig.activeMode === "live" ? "live" : "test";
      const razorpayMode = paymentGateways.RazorPayKey?.activeMode === "test" ? "test" : "live";
      const taxSettingValue = String(chargesData?.foodSellerTaxPercent ?? "5").replace(/%$/, "");
      const taxSettingNumber = Number(taxSettingValue);
      const foodSellerTaxPercent = Number.isFinite(taxSettingNumber) ? taxSettingNumber : 5;
      let cashfreeCredentials;
      let cashfreeCustomer;
      let cashfreeCustomerPhone;
      if (useCashfree) {
        cashfreeCredentials = getCashfreeCredentials(paymentGateways, cashfreeMode);
        cashfreeCustomer = await User.findById(userId).lean();
        cashfreeCustomerPhone = normalizeCashfreePhone(address.mobileNumber || cashfreeCustomer?.mobileNumber);
        if (!cashfreeCustomerPhone) {
          return res.status(400).json({
            message: "A valid customer mobile number is required for Cashfree checkout.",
          });
        }

        // An unresolved checkout for this cart must be settled before another
        // Cashfree order can be opened for the same purchase.
        const previousPayment = await TempOrder.findOne({
          userId,
          storeId,
          paymentGateway: "cashfree",
          cashfreeOrderId: { $exists: true, $ne: "" },
          cartIds: { $all: cartIds, $size: cartIds.length },
        }).sort({ createdAt: -1 });
        if (previousPayment) {
          const previousCredentials = getCashfreeCredentials(
            chargesData.PaymentGateways,
            previousPayment.paymentGatewayMode,
          );
          const previousCashfreeOrder = await fetchCashfreeOrder(
            previousCredentials,
            previousPayment.cashfreeOrderId,
          );
          if (isCashfreeOrderPaid(previousCashfreeOrder, previousPayment.totalPrice, previousPayment.cashfreeOrderId)) {
            let verification;
            await exports.verifyPayment(
              { body: { tempOrderId: previousPayment._id, cashfreeOrderId: previousPayment.cashfreeOrderId }, user: req.user },
              { status: (statusCode) => ({ json: (data) => { verification = { statusCode, data }; } }) },
            );
            if (verification?.data?.status === true) {
              return res.status(200).json({ ...verification.data, paymentGateway: "cashfree" });
            }
            return res.status(503).json({ message: "An earlier payment was received but order confirmation is pending. Please contact support." });
          }
          const previousCashfreeStatus = String(previousCashfreeOrder?.order_status || "").toUpperCase();
          if (previousCashfreeStatus === "TERMINATION_REQUESTED") {
            return res.status(409).json({
              message: "Cashfree is still closing the earlier payment for this cart. Check its status before paying again.",
            });
          }
          if (previousCashfreeStatus === "EXPIRED") {
            const previousAttempts = await fetchCashfreePayments(previousCredentials, previousPayment.cashfreeOrderId);
            if (hasUnresolvedCashfreePayment(previousAttempts)) {
              return res.status(409).json({
                message: "An earlier Cashfree payment for this cart is still being resolved. Check its status before paying again.",
              });
            }
          }
          if (previousCashfreeStatus === "ACTIVE") {
            const previousPayments = await fetchCashfreePayments(
              previousCredentials,
              previousPayment.cashfreeOrderId,
            );
            const previousSessionId = previousPayment.cashfreePaymentSessionId || previousCashfreeOrder.payment_session_id;
            if (previousSessionId && canRetryCashfreeOrder(previousPayments)) {
              return res.status(200).json({
                message: "Retry payment on the existing Cashfree order.",
                paymentGateway: "cashfree",
                cashfreeMode: previousPayment.paymentGatewayMode,
                tempOrderId: previousPayment._id,
                cashfreeOrderId: previousPayment.cashfreeOrderId,
                paymentSessionId: previousSessionId,
              });
            }
            return res.status(409).json({
              message: "An earlier Cashfree checkout for this cart is still active. Check its payment status before paying again.",
            });
          }
        }
      }

      const tempOrder = await TempOrder.create({
        userId,
        orderId: nextOrderId,
        items: orderItems,
        addressId,
        totalPrice,
        storeId,
        instructions,
        paymentStatus: "Pending",
        cashOnDelivery,
        cartIds,
        deliveryPayout: totalDeliveryCharge,
        deliveryCharges: deliveryChargeRaw,
        serviceScope: orderScope,
        deliveryDistanceKm,
        platformFee: platformFeeAmount,
        deliveryBaseCharge,
        freeDeliveryApplied,
        freeDeliverySource,
        freeDeliveryThreshold,
        sellerSponsoredDeliveryPayout,
        offerSummary,
        ready_in_min,
        foodSellerTaxPercent,
        paymentGateway: useCashfree ? "cashfree" : "razorpay",
        paymentGatewayMode: useCashfree ? cashfreeMode : razorpayMode,
      });

      if (useCashfree) {
        const origin = String(req.headers?.origin || "").replace(/\/$/, "");
        const isLocalWebsite = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
        let allowedWebsiteOrigin = "";
        try {
          const parsedOrigin = new URL(origin);
          if (isLocalWebsite || (
            parsedOrigin.protocol === "https:" &&
            /^(www\.)?fivlia\.(com|co\.in)$/i.test(parsedOrigin.hostname)
          )) {
            allowedWebsiteOrigin = parsedOrigin.origin;
          }
        } catch { /* No valid browser origin was supplied. */ }
        const websiteUrl = String(
          process.env.FIVLIA_WEBSITE_URL ||
            process.env.WEBSITE_URL ||
            allowedWebsiteOrigin ||
            "https://fivlia.com",
        ).replace(/\/$/, "");
        const orderId = `fivlia_${tempOrder._id}`;
        const returnUrl = `${websiteUrl}/OrderCheckout?tempOrderId=${encodeURIComponent(String(tempOrder._id))}&cashfreeOrderId=${encodeURIComponent(orderId)}`;
        const createOrderPayload = buildCashfreeOrderPayload({
          orderId,
          amount: totalPrice,
          customerId: userId,
          customerName: address.fullName || cashfreeCustomer?.name || "Fivlia Customer",
          customerPhone: cashfreeCustomerPhone,
          customerEmail: cashfreeCustomer?.email,
          returnUrl,
          notifyUrl: process.env.CASHFREE_WEBHOOK_URL,
          orderNote: `Fivlia order ${nextOrderId}`,
        });
        const cashfreeResponse = await createCashfreeOrder(
          cashfreeCredentials,
          createOrderPayload,
          stableIdempotencyKey(`cashfree-order:${tempOrder._id}`),
        );

        if (cashfreeResponse?.order_id !== orderId || !cashfreeResponse?.payment_session_id) {
          throw new Error("Cashfree did not return a payment session.");
        }

        const updatedTempOrder = await TempOrder.findByIdAndUpdate(
          tempOrder._id,
          {
            cashfreeOrderId: cashfreeResponse.order_id,
            cashfreePaymentSessionId: cashfreeResponse.payment_session_id,
            paymentGatewayOrderId: cashfreeResponse.order_id,
            cashfreeStatus: cashfreeResponse.order_status || "ACTIVE",
          },
          { new: true },
        );
        const tempOrderResponse = serializeOrderAmounts(updatedTempOrder || tempOrder);
        return res.status(200).json({
          message: "Proceed to payment",
          paymentGateway: "cashfree",
          cashfreeMode,
          tempOrderId: tempOrder._id,
          cashfreeOrderId: cashfreeResponse.order_id,
          paymentSessionId: cashfreeResponse.payment_session_id,
          subtotal: itemsTotal,
          deliveryPincode: isGlobalOrder ? address.pincode : null,
          deliveryRuleSource: globalDeliveryRule?.source || null,
          platformFeeAmount: tempOrderResponse.platformFeeAmount,
          deliveryCharge: tempOrderResponse.deliveryCharge,
          totalAmount: tempOrderResponse.totalAmount,
          tempOrder: tempOrderResponse,
        });
      }

      const payResponse = await createRazorpayOrder(
        totalPrice,
        "INR",
        `receipt_${tempOrder._id}`,
        { orderId: nextOrderId },
        razorpayMode,
      );
      if (!payResponse?.id) throw new Error("Razorpay did not return an order ID.");
      await TempOrder.findByIdAndUpdate(tempOrder._id, { razorpayOrderId: payResponse.id });
      const tempOrderResponse = serializeOrderAmounts(tempOrder);
      return res.status(200).json({
        message: "Proceed to payment",
        paymentGateway: "razorpay",
        tempOrderId: tempOrder._id,
        subtotal: itemsTotal,
        deliveryPincode: isGlobalOrder ? address.pincode : null,
        deliveryRuleSource: globalDeliveryRule?.source || null,
        platformFeeAmount: tempOrderResponse.platformFeeAmount,
        deliveryCharge: tempOrderResponse.deliveryCharge,
        totalAmount: tempOrderResponse.totalAmount,
        tempOrder: tempOrderResponse,
        payResponse,
      });
    }
  } catch (error) {
    console.error("Order error:", {
      message: error.message,
      providerStatus: error.response?.status,
    });
    if (error.response?.status) {
      return res.status(502).json({
        message: error.response.status === 401
          ? "Payment provider rejected the configured credentials. Please contact support."
          : "Payment provider could not start payment. Please try again.",
      });
    }
    return res.status(500).json({ message: "Unable to place order. Please try again." });
  }
};

exports.razorpayWebhook = async (req, res) => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;

    const signature = req.headers["x-razorpay-signature"];

    // VERIFY SIGNATURE
    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(req.body)
      .digest("hex");

    if (signature !== expectedSignature) {
      console.log("❌ Invalid webhook signature");

      return res.status(400).json({
        success: false,
      });
    }

    // PARSE BODY
    const body = JSON.parse(req.body.toString());

    console.log("✅ Webhook:", body.event);

    // ONLY HANDLE payment.captured
    if (body.event !== "payment.captured") {
      return res.status(200).json({
        success: true,
      });
    }

    const payment = body.payload.payment.entity;

    const paymentId = payment.id;

    const razorpayOrderId = payment.order_id;

    console.log("💰 Captured payment:", paymentId);

    // FIND TEMP ORDER
    const tempOrder = await TempOrder.findOne({
      razorpayOrderId,
    });

    if (!tempOrder) {
      console.log("⚠️ Temp order not found");

      return res.status(200).json({
        success: true,
      });
    }

    // CHECK IF ORDER ALREADY EXISTS
    const existingOrder = await Order.findOne({
      transactionId: paymentId,
    });

    if (existingOrder) {
      console.log("✅ Order already exists");

      return res.status(200).json({
        success: true,
      });
    }

    console.log("🚑 Recovering missed payment via webhook");

    // REUSE EXISTING FLOW
    const fakeReq = {
      body: {
        tempOrderId: tempOrder._id,
        transactionId: paymentId,
        paymentStatus: true,
      },
    };

    const fakeRes = {
      status: (code) => ({
        json: (data) => {
          console.log("Webhook verifyPayment response:", code, data);
        },
      }),
    };

    // CALL EXISTING API FLOW
    await exports.verifyPayment(fakeReq, fakeRes);

    console.log("✅ Webhook recovery completed");

    return res.status(200).json({
      success: true,
    });
  } catch (err) {
    console.log("❌ Webhook Error:", err);

    return res.status(200).json({
      success: true,
    });
  }
};

exports.cashfreeWebhook = async (req, res) => {
  let eventRecord;
  try {
    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody)) {
      return res.status(400).json({ success: false, message: "Raw webhook body required." });
    }

    let body;
    try {
      body = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return res.status(400).json({ success: false, message: "Invalid webhook payload." });
    }

    const cashfreeOrderId = body?.data?.order?.order_id || body?.data?.order_id || body?.order_id;
    const refundId = body?.data?.refund?.refund_id || body?.data?.refund_details?.refund_id;
    let tempOrder = cashfreeOrderId
      ? await TempOrder.findOne({ cashfreeOrderId, paymentGateway: "cashfree" })
      : null;
    if (!tempOrder && /^fivlia_[0-9a-f]{24}$/i.test(String(cashfreeOrderId || ""))) {
      const candidate = await TempOrder.findById(String(cashfreeOrderId).slice(7));
      if (candidate?.paymentGateway === "cashfree" &&
          (!candidate.cashfreeOrderId || candidate.cashfreeOrderId === cashfreeOrderId)) {
        tempOrder = candidate;
      }
    }
    let order = cashfreeOrderId
      ? await Order.findOne({ cashfreeOrderId, paymentGateway: "cashfree" })
      : null;
    if (!order && refundId) {
      const refundRecord = await CashfreeRefund.findOne({ refundId }).lean();
      if (refundRecord) order = await Order.findById(refundRecord.order);
    }
    const paymentMode = tempOrder?.paymentGatewayMode || order?.paymentGatewayMode;
    if (!paymentMode) return res.status(200).json({ success: true });
    const settings = await SettingAdmin.findOne().lean();
    const credentials = getCashfreeCredentials(
      settings?.PaymentGateways,
      paymentMode,
    );
    const signatureIsValid = verifyCashfreeWebhookSignature({
      rawBody,
      timestamp: req.headers["x-webhook-timestamp"],
      signature: req.headers["x-webhook-signature"],
      secret: credentials.clientSecret,
    });
    if (!signatureIsValid) {
      return res.status(400).json({ success: false, message: "Invalid Cashfree webhook signature." });
    }
    if (tempOrder && !tempOrder.cashfreeOrderId) {
      tempOrder = await TempOrder.findByIdAndUpdate(tempOrder._id, {
        cashfreeOrderId,
        paymentGatewayOrderId: cashfreeOrderId,
      }, { new: true });
    }

    const eventKey = cashfreeWebhookEventKey(req.headers["x-webhook-timestamp"], rawBody);
    eventRecord = await CashfreeWebhookEvent.findOne({ eventKey });
    if (eventRecord?.processingStatus === "PROCESSED" || eventRecord?.processingStatus === "IGNORED") {
      return res.status(200).json({ success: true, duplicate: true });
    }
    if (!eventRecord) {
      try {
        eventRecord = await CashfreeWebhookEvent.create({
          eventKey,
          eventType: String(body?.type || "UNKNOWN").slice(0, 100),
          cashfreeOrderId: cashfreeOrderId || null,
          processingStatus: "PROCESSING",
        });
      } catch (createError) {
        if (createError?.code === 11000) return res.status(200).json({ success: true, duplicate: true });
        throw createError;
      }
    } else {
      eventRecord.processingStatus = "PROCESSING";
      eventRecord.attempts = (eventRecord.attempts || 0) + 1;
      eventRecord.lastError = null;
      await eventRecord.save();
    }

    let processed = false;
    let verificationResult;
    if (tempOrder) {
      await exports.verifyPayment(
        {
          body: {
            tempOrderId: tempOrder._id,
            cashfreeOrderId,
            cashfreePaymentId: body?.data?.payment?.cf_payment_id || body?.data?.payment?.payment_id || null,
          },
          isCashfreeWebhook: true,
        },
        {
          status: (statusCode) => ({
            json: (data) => {
              verificationResult = { statusCode, data };
            },
          }),
        },
      );
    }
    const refundProcessed = await applyCashfreeRefundWebhook(body);
    const eventType = String(body?.type || "").toUpperCase();
    if (eventType === "PAYMENT_SUCCESS_WEBHOOK" && !order && verificationResult?.data?.status !== true) {
      throw new Error("Cashfree success notification is awaiting confirmed order status.");
    }
    processed = verificationResult?.data?.status === true || refundProcessed || Boolean(order) || eventType.startsWith("PAYMENT_");
    eventRecord.processingStatus = processed ? "PROCESSED" : "IGNORED";
    eventRecord.processedAt = new Date();
    await eventRecord.save();
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("Cashfree webhook error:", error.message || error);
    if (eventRecord) {
      await CashfreeWebhookEvent.findByIdAndUpdate(eventRecord._id, {
        processingStatus: "FAILED",
        lastError: String(error?.message || "Webhook processing failed").slice(0, 250),
      }).catch(() => {});
    }
    return res.status(500).json({ success: false });
  }
};

exports.cancelCashfreePayment = async (req, res) => {
  const { tempOrderId, cashfreeOrderId } = req.body || {};
  if (!/^[0-9a-f]{24}$/i.test(String(tempOrderId || "")) ||
      cashfreeOrderId !== `fivlia_${tempOrderId}`) {
    return res.status(400).json({ message: "A valid Cashfree order is required." });
  }

  try {
    const tempOrder = await TempOrder.findById(tempOrderId);
    if (!tempOrder || tempOrder.paymentGateway !== "cashfree" ||
        tempOrder.cashfreeOrderId !== cashfreeOrderId) {
      return res.status(404).json({ message: "Cashfree order not found." });
    }
    if (!req.user || String(tempOrder.userId) !== String(req.user._id)) {
      return res.status(403).json({ message: "This payment does not belong to your account." });
    }
    if (await Order.findOne({ cashfreeOrderId })) {
      return res.status(409).json({ cancelled: false, gatewayStatus: "PAID", message: "This order has already been placed. Check its payment status." });
    }

    const settings = await SettingAdmin.findOne().lean();
    const credentials = getCashfreeCredentials(settings?.PaymentGateways, tempOrder.paymentGatewayMode);
    let gatewayOrder = await fetchCashfreeOrder(credentials, cashfreeOrderId);
    const gatewayAmount = Number(gatewayOrder?.order_amount);
    const expectedAmount = Number(tempOrder.totalPrice);
    if (gatewayOrder?.order_id !== cashfreeOrderId ||
        gatewayOrder?.order_currency !== "INR" ||
        !Number.isFinite(gatewayAmount) || !Number.isFinite(expectedAmount) ||
        Math.abs(gatewayAmount - expectedAmount) > 0.01) {
      return res.status(502).json({ cancelled: false, message: "Cashfree order details do not match. Cancellation was not sent." });
    }

    let gatewayStatus = String(gatewayOrder.order_status || "").toUpperCase();
    if (gatewayStatus === "PAID") {
      return res.status(409).json({ cancelled: false, gatewayStatus, message: "Cashfree has already received this payment. Check its status." });
    }

    const attempts = await fetchCashfreePayments(credentials, cashfreeOrderId);
    if (!Array.isArray(attempts)) throw new Error("Cashfree payment attempts were unavailable.");
    if (attempts.some((attempt) => String(attempt?.payment_status || "").toUpperCase() === "SUCCESS")) {
      return res.status(409).json({ cancelled: false, gatewayStatus: "PAID", message: "A successful payment attempt exists. Check its status." });
    }

    if (gatewayStatus === "ACTIVE") {
      await terminateCashfreeOrder(credentials, cashfreeOrderId);
      gatewayOrder = await fetchCashfreeOrder(credentials, cashfreeOrderId);
      gatewayStatus = String(gatewayOrder?.order_status || "").toUpperCase();
    }

    if (gatewayStatus === "TERMINATED" ||
        (gatewayStatus === "EXPIRED" && !hasUnresolvedCashfreePayment(attempts))) {
      await TempOrder.updateOne(
        { _id: tempOrderId, paymentStatus: { $ne: "Successful" } },
        { $set: { cashfreeStatus: gatewayStatus, paymentStatus: "Failed" } },
      );
      return res.status(200).json({ cancelled: true, gatewayStatus, message: "Cashfree checkout is closed. You can start a new order." });
    }
    if (gatewayStatus === "PAID") {
      return res.status(409).json({ cancelled: false, gatewayStatus, message: "Cashfree has received this payment. Check its status." });
    }
    if (["TERMINATION_REQUESTED", "ACTIVE", "EXPIRED"].includes(gatewayStatus)) {
      return res.status(202).json({ cancelled: false, cancellationPending: true, gatewayStatus, message: "Cashfree is still resolving a payment attempt. Check the status before placing another order." });
    }
    return res.status(502).json({ cancelled: false, gatewayStatus, message: "Cashfree did not confirm cancellation. Check the status again." });
  } catch (error) {
    console.error("Cashfree cancellation error:", error.message || error);
    return res.status(502).json({ cancelled: false, message: "Cashfree cancellation is temporarily unavailable. Check payment status before retrying." });
  }
};

exports.verifyPayment = async (req, res) => {
  try {
    const { tempOrderId, paymentStatus, transactionId, cashfreeOrderId } = req.body;

    console.log("tempOrderId", tempOrderId);
    // 1. Check if temp order exists
    const tempOrder = await TempOrder.findById(tempOrderId);
    if (!tempOrder)
      return res.status(404).json({ message: "Temp order not found" });
    if (req.user && String(tempOrder.userId) !== String(req.user._id)) {
      return res.status(403).json({ message: "This payment does not belong to your account." });
    }

    let paymentResult;
    let verifiedTransactionId = transactionId;
    if (tempOrder.paymentGateway === "cashfree") {
      if (!cashfreeOrderId || cashfreeOrderId !== tempOrder.cashfreeOrderId) {
        return res.status(400).json({ status: false, message: "Cashfree order does not match." });
      }
      const settings = await SettingAdmin.findOne().lean();
      const credentials = getCashfreeCredentials(
        settings?.PaymentGateways,
        tempOrder.paymentGatewayMode,
      );
      const cashfreeOrder = await fetchCashfreeOrder(credentials, tempOrder.cashfreeOrderId);
      const paid = isCashfreeOrderPaid(cashfreeOrder, tempOrder.totalPrice, tempOrder.cashfreeOrderId);
      paymentResult = {
        success: paid,
        status: cashfreeOrder?.order_status || "UNKNOWN",
        raw: cashfreeOrder,
      };
      verifiedTransactionId = paid ? tempOrder.cashfreeOrderId : "";
    } else {
      paymentResult = await verifyRazorpayPayment(
        transactionId,
        tempOrder.razorpayOrderId,
        tempOrder.paymentGatewayMode,
      );
      verifiedTransactionId = transactionId || paymentResult?.raw?.id || "";
    }

    const normalizedCashfreeStatus = String(paymentResult.status || "").toUpperCase();
    let expiredPaymentUnresolved = false;
    if (tempOrder.paymentGateway === "cashfree" && normalizedCashfreeStatus === "EXPIRED") {
      try {
        const settings = await SettingAdmin.findOne().lean();
        const credentials = getCashfreeCredentials(settings?.PaymentGateways, tempOrder.paymentGatewayMode);
        expiredPaymentUnresolved = hasUnresolvedCashfreePayment(
          await fetchCashfreePayments(credentials, tempOrder.cashfreeOrderId),
        );
      } catch (attemptError) {
        expiredPaymentUnresolved = true;
        console.warn("Cashfree expired order attempts unavailable:", attemptError.message);
      }
    }
    const cashfreePaymentStatus = paymentResult.success
      ? "Successful"
      : ["FAILED", "EXPIRED", "TERMINATED", "CANCELLED"].includes(normalizedCashfreeStatus) && !expiredPaymentUnresolved
        ? "Failed"
        : "Verification Pending";

    await TempOrder.findByIdAndUpdate(
      tempOrderId,
      {
        transactionId: verifiedTransactionId,
        paymentStatus: tempOrder.paymentGateway === "cashfree"
          ? cashfreePaymentStatus
          : paymentResult.success ? "Successful" : "Verification Pending",
        ...(tempOrder.paymentGateway === "cashfree"
          ? {
              cashfreeStatus: paymentResult.status,
              ...(req.isCashfreeWebhook && req.body.cashfreePaymentId
                ? { cashfreePaymentId: String(req.body.cashfreePaymentId) }
                : {}),
            }
          : {
              razorpayStatus: paymentResult.status,
              razorpayResponse: paymentResult.raw || {},
            }),
      },
      { new: true },
    );
    // ❌ cancel ONLY on real failure
    if (!paymentResult.success) {
      let retryable = false;
      if (req.user && tempOrder.paymentGateway === "cashfree" && normalizedCashfreeStatus === "ACTIVE" && tempOrder.cashfreePaymentSessionId) {
        try {
          const settings = await SettingAdmin.findOne().lean();
          const credentials = getCashfreeCredentials(settings?.PaymentGateways, tempOrder.paymentGatewayMode);
          const attempts = await fetchCashfreePayments(credentials, tempOrder.cashfreeOrderId);
          retryable = canRetryCashfreeOrder(attempts);
        } catch (attemptError) {
          console.warn("Cashfree payment attempts unavailable:", attemptError.message);
        }
      }
      return res.status(200).json({
        status: false,
        paymentStatus: cashfreePaymentStatus,
        gatewayStatus: paymentResult.status,
        ...(retryable ? {
          retryable: true,
          paymentSessionId: tempOrder.cashfreePaymentSessionId,
          cashfreeMode: tempOrder.paymentGatewayMode,
        } : {}),
        message: cashfreePaymentStatus === "Failed"
          ? "Payment was not completed."
          : "Payment verification pending.",
      });
    }

    const existingOrder = await Order.findOne(
      tempOrder.paymentGateway === "cashfree"
        ? { $or: [
            { transactionId: verifiedTransactionId },
            { cashfreeOrderId: tempOrder.cashfreeOrderId },
          ] }
        : { transactionId: verifiedTransactionId },
    );

    if (existingOrder) {
      const orderResponse = serializeOrderAmounts(existingOrder);
      return res.status(200).json({
        status: true,
        message: "Order already exists",
        platformFeeAmount: orderResponse.platformFeeAmount,
        deliveryCharge: orderResponse.deliveryCharge,
        totalAmount: orderResponse.totalAmount,
        order: orderResponse,
      });
    }

    const orderData = {
      orderId: tempOrder.orderId,
      items: tempOrder.items,
      addressId: tempOrder.addressId,
      userId: tempOrder.userId,
      cashOnDelivery: tempOrder.cashOnDelivery,
      serviceScope: tempOrder.serviceScope || "city",
      ...(tempOrder.shipping?.courierName
        ? { shipping: tempOrder.shipping }
        : {}),
      totalPrice: tempOrder.totalPrice,
      instructions: tempOrder.instructions,
      deliveryCharges: tempOrder.deliveryCharges,
      platformFee: tempOrder.platformFee,
      gst: tempOrder.gst || "",
      deliveryPayout: tempOrder.deliveryPayout,
      deliveryDistanceKm: tempOrder.deliveryDistanceKm,

      deliveryBaseCharge: tempOrder.deliveryBaseCharge,

      freeDeliveryApplied: tempOrder.freeDeliveryApplied,

      freeDeliverySource: tempOrder.freeDeliverySource,

      freeDeliveryThreshold: tempOrder.freeDeliveryThreshold,

      sellerSponsoredDeliveryPayout: tempOrder.sellerSponsoredDeliveryPayout,
      offerSummary: tempOrder.offerSummary || null,

      storeId: tempOrder.storeId,
      transactionId: verifiedTransactionId || "",
      paymentGateway: tempOrder.paymentGateway || "razorpay",
      paymentGatewayOrderId: tempOrder.paymentGatewayOrderId || tempOrder.razorpayOrderId,
      paymentGatewayMode: tempOrder.paymentGatewayMode,
      cashfreeOrderId: tempOrder.cashfreeOrderId,
      cashfreeStatus: paymentResult.status,
      cashfreePaymentId: req.isCashfreeWebhook && req.body.cashfreePaymentId
        ? String(req.body.cashfreePaymentId)
        : null,
      cashfreeEasySplit: tempOrder.cashfreeEasySplit || null,
      cashfreeRefundReservedMinor: 0,
      cashfreeRefundVendorReservedMinor: 0,
      foodSellerTaxPercent: tempOrder.foodSellerTaxPercent,
      paymentStatus: "Successful",
      orderStatus: "Pending",
      ready_in_min: tempOrder.ready_in_min,
      notifyAttempts: 0,
      lastNotifyAt: null,
    };

    let finalOrder;
    try {
      finalOrder = await Order.create(orderData);
    } catch (createError) {
      if (createError?.code !== 11000 || !tempOrder.cashfreeOrderId) throw createError;
      const duplicateOrder = await Order.findOne({ cashfreeOrderId: tempOrder.cashfreeOrderId });
      if (!duplicateOrder) throw createError;
      const orderResponse = serializeOrderAmounts(duplicateOrder);
      return res.status(200).json({
        status: true,
        message: "Order already exists",
        platformFeeAmount: orderResponse.platformFeeAmount,
        deliveryCharge: orderResponse.deliveryCharge,
        totalAmount: orderResponse.totalAmount,
        order: orderResponse,
      });
    }

    await telegramOrderLog("📦 ORDER PLACED", {
      orderId: finalOrder.orderId,
      userId: finalOrder.userId,
      storeId: finalOrder.storeId,
      amount: finalOrder.totalPrice,
    });

    for (const item of tempOrder.items) {
      await stock.updateOne(
        {
          storeId: tempOrder.storeId,
          "stock.productId": item.productId,
          "stock.variantId": item.varientId,
        },
        {
          $inc: { "stock.$.quantity": -item.quantity },
        },
      );
      await Products.updateOne(
        { _id: item.productId },
        { $inc: { purchases: item.quantity } },
      );
    }

    await Cart.deleteMany({ _id: { $in: tempOrder.cartIds } });

    const sellerDoc = await Store.findById(tempOrder.storeId);

    if (sellerDoc) {
      console.log(`seller notified `);
      await notifySeller(
        sellerDoc,
        `New Order #${finalOrder.orderId} Received`,
        `You’ve received a new order worth ₹${finalOrder.totalPrice}.
         Please confirm and prepare for dispatch.`,
      );
      const admin = await AdminStaff.findOne({
        roleId: "6924308f010bf6509aecedf0",
      });

      if (admin?.fcmToken) {
        try {
          await sendNotification(
            admin.fcmToken,
            "New Order Received 🛒",
            `Order #${finalOrder.orderId} worth ₹${finalOrder.totalPrice} placed.`,
            "/orders",
            {},
            CUSTOM_PUSH_SOUND,
          );
        } catch (err) {
          console.warn(
            "⚠️ User notification failed order status change:",
            err.response?.data?.error?.message || err.message,
          );
        }
      }

      const sellerSocket = sellerSocketMap.get(sellerDoc._id.toString());
      if (sellerSocket)
        sellerSocket.emit("storeOrder", { orderId: finalOrder.orderId });

      // ✅ Emit to admin as well
      const adminSocket = adminSocketMap.get("admin");
      if (adminSocket) {
        adminSocket.emit("storeOrder", {
          orderId: finalOrder.orderId,
          storeId: sellerDoc._id,
          totalPrice: finalOrder.totalPrice,
        });
        console.log(`👑 Sent new order to admin`);
      }
    }

    const orderResponse = serializeOrderAmounts(finalOrder);
    return res.status(200).json({
      status: paymentResult.success,
      message: "Payment verified. Order placed successfully.",
      platformFeeAmount: orderResponse.platformFeeAmount,
      deliveryCharge: orderResponse.deliveryCharge,
      totalAmount: orderResponse.totalAmount,
      order: orderResponse,
    });
  } catch (error) {
    console.error("Error verifying payment:", error);
    return res
      .status(500)
      .json({ message: "Server error", error: error.message });
  }
};

// One query for every product used by a list of orders (instead of one full
// Products.findById() per order item). Only the fields getOrders needs are loaded.
const loadProductsForOrders = async (orders) => {
  const ids = new Set();
  for (const order of orders) {
    for (const item of order.items || []) {
      if (item?.productId) ids.add(String(item.productId));
    }
  }
  if (ids.size === 0) return new Map();

  const products = await Products.find({ _id: { $in: [...ids] } })
    .select({
      sku: 1,
      "variants._id": 1,
      "variants.variantValue": 1,
      "variants.sell_price": 1,
    })
    .lean();
  return new Map(products.map((p) => [String(p._id), p]));
};

// Same output as the old per-item lookup (including the "product not found" shape).
const attachVariantInfo = (item, productMap) => {
  const product = item?.productId ? productMap.get(String(item.productId)) : null;

  if (!product) {
    console.warn(`⚠️ Product not found for ID: ${item?.productId}`);
    return {
      ...item,
      product: null,
      variantName: null,
      variantPrice: null,
    };
  }

  const variant = product?.variants?.find(
    (v) => v._id.toString() === item.varientId?.toString(),
  );
  return {
    ...item,
    sku: product.sku || null,
    variantName: variant?.variantValue || null,
    variantPrice: variant?.sell_price || null,
  };
};

exports.getOrders = async (req, res) => {
  try {
    const { limit, page = 1, storeId } = req.query;
    const query = storeId ? { storeId } : {};

    // Paging is applied only when the caller sends a numeric limit (same as before:
    // no limit -> all orders). Admin / mobile callers that send limit+page are unchanged.
    const limitNum = Number(limit);
    const usePaging =
      limit !== undefined && limit !== "" && Number.isFinite(limitNum);
    const skip = usePaging ? (page - 1) * limitNum : 0;

    let ordersQuery = Order.find(query)
      .populate({
        path: "addressId",
        select:
          "fullName address mobileNumber house_No floor landmark city state pincode driver",
      })
      .populate({
        path: "storeId",
        select: "storeName",
      })
      .sort({ createdAt: -1 });
    if (usePaging) ordersQuery = ordersQuery.skip(skip).limit(limitNum);

    // count (now with the same storeId filter) and the page are independent
    const [totalOrders, orders] = await Promise.all([
      Order.countDocuments(query),
      ordersQuery.lean(),
    ]);

    // ONE products query for the whole list
    const productMap = await loadProductsForOrders(orders);

    const ordersWithCity = orders.map((order) => {
      // Extract city from address
      let city = "Unknown";
      if (order.addressId?.city) city = order.addressId.city;

      // Format full address
      const formattedAddress = order.addressId
        ? {
            fullName: order.addressId.fullName || "N/A",
            fullAddress:
              [
                order.addressId.address || "",
                order.addressId.house_No || "",
                order.addressId.floor ? `Floor ${order.addressId.floor}` : "",
                order.addressId.landmark || "",
                order.addressId.city || "",
                order.addressId.state || "",
                order.addressId.pincode || "",
              ]
                .filter(Boolean)
                .join(", ") || "N/A",
            moibleNumber: order.addressId.mobileNumber || "",
          }
        : { fullName: "N/A", fullAddress: "N/A" };

      // Inject variant info inside items
      const itemsWithVariant = (order.items || []).map((item) => ({
        ...attachVariantInfo(item, productMap),
        returnProduct: resolveReturnPolicy(item.returnProduct, order.serviceScope),
      }));

      const platformFeeAmount = roundPlatformFeeAmount(order.platformFeeAmount ?? order.platformFee);
      const totalAmount = roundMoney(order.totalAmount ?? order.totalPrice);
      const deliveryCharge = roundMoney(order.deliveryCharge ?? order.deliveryCharges);
      return {
        ...order,
        totalAmount,
        totalPrice: totalAmount,
        deliveryCharge,
        deliveryCharges: deliveryCharge,
        platformFee: platformFeeAmount,
        platformFeeAmount,
        items: itemsWithVariant,
        addressId: formattedAddress,
        storeId: order.storeId
          ? {
              _id: order.storeId._id || "N/A",
              storeName: order.storeId.storeName || "N/A",
            }
          : null,
        city,
        driverPhone: order.driver?.mobileNumber || null,
        createdAt: toIST(order.createdAt),
        updatedAt: toIST(order.updatedAt),
      };
    });

    const count = totalOrders;
    return res.status(200).json({
      message: "Orders retrieved successfully",
      orders: ordersWithCity,
      page,
      totalPages: Math.ceil(totalOrders / limit),
      count,
      limit,
    });
  } catch (error) {
    console.error("Get orders error:", error.message);
    return res
      .status(500)
      .json({ message: "Server Error", error: error.message });
  }
};

exports.getOrderDetails = async (req, res) => {
  try {
    const userId = req.user;

    const userOrders = await Order.find({ userId })
      .sort({ createdAt: -1 })
      .populate("addressId")
      .populate({
        path: "storeId",
        select: "Latitude Longitude storeName",
      })
      .lean();

    const results = [];

    const settings = await SettingAdmin.findOne(
      {},
      "Platform_Fee Platform_Fee_Fixed",
    ).lean();

    const driverIds = [
      ...new Set(userOrders.map((o) => o.driver?.driverId).filter(Boolean)),
    ];

    const productIds = [
      ...new Set(
        userOrders.flatMap((o) => o.items.map((i) => i.productId.toString())),
      ),
    ];

    const [drivers, products] = await Promise.all([
      driver
        .find({
          _id: { $in: driverIds },
        })
        .lean(),

      Products.find(
        {
          _id: { $in: productIds },
        },
        {
          title: 1,
          description: 1,
          brand: 1,
          images: 1,
        },
      ).lean(),
    ]);

    const driverMap = new Map(drivers.map((d) => [d._id.toString(), d]));

    const productMap = new Map(products.map((p) => [p._id.toString(), p]));

    const ratingStats = await DriverRating.aggregate([
      {
        $match: {
          driverId: {
            $in: drivers.map((d) => d._id),
          },
        },
      },
      {
        $group: {
          _id: "$driverId",
          average: { $avg: "$rating" },
          totalRatings: { $sum: 1 },
        },
      },
    ]);

    const ratingMap = new Map(ratingStats.map((r) => [r._id.toString(), r]));

    for (const order of userOrders) {
      // 1. Fetch address
      const address = order.addressId;

      // 2. Fetch driver details if driverId exists
      let driverInfo = {};
      if (order.driver && order.driver.driverId) {
        driverInfo = driverMap.get(order.driver.driverId);

        let avgRating = null;
        let totalRatings = 0;

        if (driverInfo) {
          const rating = ratingMap.get(driverInfo._id.toString());

          if (ratingStats.length) {
            avgRating = rating ? Number(rating.average.toFixed(1)) : 0;
            totalRatings = rating?.totalRatings || 0;
          }

          driverInfo = {
            driverId: driverInfo.driverId || "",
            Id: driverInfo._id || "",
            name: driverInfo.driverName || "",
            mobileNo: driverInfo.address?.mobileNo || "",
            averageRating: avgRating || 0,
            totalRatings: totalRatings,
          };
        }
      }
      let storeLocation = null;
      let storeName = "";

      if (order.storeId) {
        storeLocation = {
          Latitude: order.storeId.Latitude || null,
          Longitude: order.storeId.Longitude || null,
        };

        storeName = order.storeId.storeName || "";
      }

      const isGlobalOrderRow = order.serviceScope === "global";

      const subtotal = order.items.reduce((total, item) => {
        return total + Number(item.price) * Number(item.quantity);
      }, 0);

      // Preserve each order's saved fee so later setting changes do not rewrite history.
      const platformFee = roundPlatformFeeAmount(
        order.platformFeeAmount ??
          order.platformFee ??
          getLocalPlatformFee(subtotal, settings || {}).amount,
      );
      const totalAmount = roundMoney(order.totalAmount ?? order.totalPrice);
      const deliveryCharge = roundMoney(order.deliveryCharge ?? order.deliveryCharges);

      const itemsWithDetails = await Promise.all(
        order.items.map(async (item) => {
          const product = productMap.get(item.productId.toString());
          return {
            name: item.name,
            quantity: item.quantity,
            price: item.price,
            image: item.image,
            gst: item.gst,
            returnProduct: resolveReturnPolicy(item.returnProduct, order.serviceScope),
            storeId: order.storeId,
            productId: item.productId,
            varientId: item.varientId,
            productDetails: {
              title: product?.title,
              description: product?.description,
              brand: product?.brand,
              images: product?.images,
            },
          };
        }),
      );
      const returnState = getReturnDisplayStatus(order);
      // 4. Push combined data
      results.push({
        id: order._id,
        orderId: order.orderId,
        orderStatus: order.orderStatus,
        // Mobile: show displayStatus (e.g. "Returned") instead of orderStatus
        displayStatus: returnState.displayStatus,
        returnStatus: returnState.returnStatus,
        isPartialReturn: returnState.isPartialReturn,
        serviceScope: order.serviceScope || "city",
        totalAmount,
        totalPrice: totalAmount,
        cashOnDelivery: order.cashOnDelivery,
        deliveryCharge,
        deliveryCharges: deliveryCharge,
        platformFee,
        platformFeeAmount: platformFee,
        transactionId: order.transactionId || "",
        items: itemsWithDetails,
        address,
        driver: isGlobalOrderRow ? null : driverInfo,
        storeLocation: isGlobalOrderRow ? null : storeLocation,
        storeName,
        shipping:
          isGlobalOrderRow && order.shipping?.courierName
            ? order.shipping
            : null,
        // Mobile: show the "Return" button when returnInfo.canRequestReturn is true
        returnInfo: getReturnEligibility(order),
        returnRequests: order.returnRequests || [],
        createdAt: order.createdAt,
      });
    }

    return res.status(200).json({
      message: "Orders fetched successfully",
      orders: results,
    });
  } catch (error) {
    console.error("Get orders error:", error.message);
    return res
      .status(500)
      .json({ message: "Server Error", error: error.message });
  }
};

exports.orderStatus = async (req, res) => {
  let session;
  let updatedOrder = null;
  let deleteAssignmentsCount = 0;
  let assignmentNotification = null;
  let deliverySettlementApplied = false;
  let driverDoc = null;

  try {
    const { id } = req.params;
    const { status, driverId, type } = req.body;
    const normalizedStatus = normalizeOrderStatus(status);

    let updateData = { orderStatus: status };

    if (
      normalizedStatus === "ready" ||
      normalizedStatus === "ready to pickup"
    ) {
      updateData = { orderStatus: "Ready To Pickup" };
    }

    let isDelivered = false;
    if (normalizedStatus === "accepted") {
      updateData.orderAcceptedBy = type === "admin" ? "admin" : "seller";
      updateData.orderAceptedTime = new Date();
    }
    console.log(req.body, "req.body");
    if (normalizedStatus === "cancelled") {
      updateData.orderRejectedBy = type === "admin" ? "admin" : "seller";
    }

    if (normalizedStatus === "going to pickup") {
      updateData.orderPickedTime = new Date();
    }

    if (normalizedStatus === "delivered") {
      updateData.orderDeliveredTime = new Date();
      isDelivered = true;
    }

    const orderDoc = await Order.findById(id).lean();

    // Status Management scope check. Only blocks when the title is configured in
    // Status Management AND none of its entries apply to this order's type
    // (zone-based vs global). Unconfigured/built-in titles are never blocked.
    if (orderDoc && status) {
      const orderScopeType =
        orderDoc.serviceScope === "global" ? "global" : "city";
      const configured = await deliveryStatus
        .find({ statusTitle: status })
        .select("serviceScope")
        .lean();
      if (configured.length) {
        const applies = configured.some(
          (c) =>
            !c.serviceScope ||
            c.serviceScope === "both" ||
            c.serviceScope === orderScopeType,
        );
        if (!applies) {
          return res.status(400).json({
            message: `Status "${status}" is not available for ${
              orderScopeType === "global" ? "global" : "zone-based"
            } orders`,
          });
        }
      }
    }

    // "Shipped" exists only for global orders (courier delivery)
    if (normalizedStatus === "shipped") {
      if (orderDoc && orderDoc.serviceScope !== "global") {
        return res.status(400).json({
          message: "Only global orders can be marked as Shipped",
        });
      }
      // Global orders need courier + tracking id so the customer can track
      // them: ship via PUT /seller/order/ship/:orderId.
      if (orderDoc && !orderDoc.shipping?.trackingId) {
        return res.status(400).json({
          message:
            "Select a shipping platform and add the tracking ID to ship this order",
          requiresShippingDetails: true,
        });
      }
      updateData.orderStatus = "Shipped";
    }

    // Global order at "In Processing": optionally store the chosen courier.
    // The tracking id is added later, when the order is marked Shipped.
    const courierPlatformIn = String(req.body?.platform || "").trim();
    const courierNameIn = String(req.body?.courierName || "").trim();
    if (
      (courierPlatformIn || courierNameIn) &&
      orderDoc?.serviceScope === "global" &&
      normalizedStatus !== "shipped" &&
      normalizedStatus !== "delivered"
    ) {
      let courierName = courierNameIn;
      if (courierPlatformIn) {
        const courierSettings = await SettingAdmin.findOne()
          .select("shippingPlatforms")
          .lean();
        const platform = findShippingPlatform(
          courierSettings?.shippingPlatforms,
          courierPlatformIn,
        );
        if (!platform) {
          return res.status(400).json({
            message: `Shipping platform "${courierPlatformIn}" is not available`,
          });
        }
        updateData["shipping.platform"] = platform.name;
        courierName = courierName || platform.name;
      } else {
        // free-text courier: clear any previously chosen platform
        updateData["shipping.platform"] = "";
      }
      updateData["shipping.courierName"] = courierName;
    }

    if (driverId) {
      driverDoc = await driver.findOne({ _id: driverId });
      if (!driverDoc)
        return res.status(404).json({ message: "Driver not found" });

      updateData.driver = {
        driverId: driverDoc._id,
        name: driverDoc.driverName,
        mobileNumber: driverDoc.address?.mobileNo || "",
      };

      if (!status || status === "" || status === undefined) {
        updateData.orderStatus = "Going to Pickup";
        updateData.orderPickedTime = new Date();
      }

      if (orderDoc) {
        const user = await User.findById(orderDoc.userId).lean();
        const storeData = await Store.findById(orderDoc.storeId).lean();
        assignmentNotification = {
          user,
          storeData,
          driverDoc,
          orderId: orderDoc.orderId,
        };
      }
    }

    const orderOnTheWay = await Order.exists({
      _id: id,
      orderStatus: {
        $in: [
          "On The Way",
          "Going to Pickup",
          "On Way",
          "Ready",
          "Ready To Pickup",
        ],
      },
    });

    if (orderOnTheWay && normalizedStatus === "accepted") {
      return res.status(200).json({ message: "Order Already Accepted" });
    }

    if (
      normalizedStatus === "ready" ||
      normalizedStatus === "ready to pickup"
    ) {
      const readyTime = new Date();

      updateData.orderReadyTime = readyTime;
      if (orderDoc?.orderAcceptedBy === "seller") {
        const acceptedTime = new Date(orderDoc.orderAceptedTime);
        const diffMs = readyTime - acceptedTime;
        updateData.avgPreparationTime = Math.round(diffMs / 60000);
      }
    }

    session = await mongoose.startSession();

    await session.withTransaction(async () => {
      updatedOrder = await Order.findByIdAndUpdate(id, updateData, {
        new: true,
        session,
      });

      if (!updatedOrder) {
        return;
      }

      // ============================================================
      // READY TO PICKUP -> NOTIFY ASSIGNED DRIVER
      // ============================================================
      if (
        normalizedStatus === "ready" ||
        normalizedStatus === "ready to pickup"
      ) {
        try {
          const assignedDriverId = updatedOrder?.driver?.driverId;

          // Duplicate notification avoid
          const previousStatus = String(orderDoc?.orderStatus || "")
            .trim()
            .toLowerCase();

          const wasAlreadyReady =
            previousStatus === "ready" || previousStatus === "ready to pickup";

          if (assignedDriverId && !wasAlreadyReady) {
            const assignedDriver = await driver
              .findById(assignedDriverId)
              .lean();

            if (
              assignedDriver?.fcmToken &&
              assignedDriver.fcmToken !== "null"
            ) {
              await sendNotification(
                assignedDriver.fcmToken,
                "📦 Order Ready To Pickup",
                `Order #${updatedOrder.orderId} is ready for pickup. Please collect it from the store.`,
                "/dashboard1",
                {
                  orderId: updatedOrder.orderId,
                  status: "Ready To Pickup",
                  storeId: updatedOrder.storeId?.toString() || "",
                },
                DEFAULT_PUSH_SOUND,
              );

              console.log(
                `✅ Ready To Pickup notification sent to driver for order ${updatedOrder.orderId}`,
              );
            }
          }
        } catch (err) {
          console.warn(
            "⚠️ Driver Ready To Pickup notification failed:",
            err.response?.data?.error?.message || err.message,
          );
        }
      }

      if (driverId !== undefined && type === "admin") {
        await Assign.deleteMany(
          {
            orderId: updatedOrder.orderId,
          },
          { session },
        );

        await Assign.create(
          [
            {
              driverId: driverDoc._id,
              orderId: updatedOrder.orderId,
              orderStatus: updatedOrder.orderStatus,
              currentStatus: "assigned",
            },
          ],
          { session },
        );
      }

      if (status === "Cancelled") {
        const deleteAssignments = await Assign.deleteMany(
          {
            orderId: updatedOrder.orderId,
          },
          { session },
        );

        deleteAssignmentsCount = deleteAssignments.deletedCount || 0;
      }

      if (
        status === "Delivered" &&
        (updatedOrder.driver?.driverId || updatedOrder.serviceScope === "global")
      ) {
        if (!updatedOrder.deliverStatus) {
          const storeBefore = await Store.findById(updatedOrder.storeId)
            .session(session)
            .lean();

          if (!storeBefore) {
            throw new Error("Store not found");
          }

          const store = storeBefore;
          const setting = await SettingAdmin.findOne().session(session).lean();

          const foodSellerTaxPercent = Number(
            setting?.foodSellerTaxPercent || 5,
          );

          const {
            totalCommission,
            itemTotal,
            foodSellerTaxAmount,
            totalAdminDeduction,
            adminReferralProfit,
          } = calculateOrderSettlement({
            order: updatedOrder,
            store,
            foodSellerTaxPercent,
          });
          const sellerSponsoredPayout =
            updatedOrder.sellerSponsoredDeliveryPayout || 0;

          let creditToStore = itemTotal;
          if (!store.Authorized_Store) {
            creditToStore = itemTotal - totalAdminDeduction;
          }

          if (sellerSponsoredPayout > 0) {
            creditToStore = creditToStore - sellerSponsoredPayout;
          }

          const storeData = await Store.findByIdAndUpdate(
            updatedOrder.storeId,
            { $inc: { wallet: creditToStore } },
            { new: true, session },
          );

          if (!storeData) {
            throw new Error("Store wallet update failed");
          }

          let transactionDescription = "";
          if (store.Authorized_Store) {
            transactionDescription =
              sellerSponsoredPayout > 0
                ? `Full amount credited minus seller-sponsored delivery (₹${sellerSponsoredPayout.toFixed(2)} deducted for free delivery offer)`
                : "Full amount credited (Authorized Store)";
          } else {
            const deductions = [];
            if (totalCommission > 0) {
              deductions.push(`₹${totalCommission.toFixed(2)} commission`);
            }
            if (foodSellerTaxAmount > 0) {
              deductions.push(
                `₹${foodSellerTaxAmount.toFixed(2)} food seller tax`,
              );
            }
            if (sellerSponsoredPayout > 0) {
              deductions.push(
                `₹${sellerSponsoredPayout.toFixed(2)} free delivery payout`,
              );
            }

            transactionDescription =
              deductions.length > 0
                ? `Credited after deductions (${deductions.join(", ")} deducted)`
                : "Amount credited";
          }

          await store_transaction.create(
            [
              {
                currentAmount: storeData.wallet,
                lastAmount: storeBefore.wallet,
                type: "Credit",
                amount: creditToStore,
                orderId: updatedOrder.orderId,
                storeId: updatedOrder.storeId,
                description: transactionDescription,
              },
            ],
            { session },
          );

          if (!store.Authorized_Store && totalAdminDeduction > 0) {
            const lastAmount = await admin_transaction
              .findById("68ea20d2c05a14a96c12788d")
              .session(session)
              .lean();
            const updatedWallet = await admin_transaction.findByIdAndUpdate(
              "68ea20d2c05a14a96c12788d",
              { $inc: { wallet: totalAdminDeduction } },
              { new: true, session },
            );

            if (!updatedWallet) {
              throw new Error("Admin wallet update failed");
            }

            await admin_transaction.create(
              [
                {
                  currentAmount: updatedWallet.wallet,
                  lastAmount: lastAmount.wallet,
                  type: "Credit",
                  amount: totalAdminDeduction,
                  orderId: updatedOrder.orderId,
                  description:
                    foodSellerTaxAmount > 0
                      ? "Commission and food seller tax credited to Admin wallet"
                      : "Commission credited to Admin wallet",
                },
              ],
              { session },
            );
          }

          const isGlobalDelivery = updatedOrder.serviceScope === "global";
          // Global orders have no driver, so there is no driver payout.
          // The whole shipping charge is credited to the admin wallet.
          const payout = isGlobalDelivery ? 0 : updatedOrder.deliveryPayout || 0;
          const deliveryChargeRaw = updatedOrder.deliveryCharges || 0;
          const taxedAmount = isGlobalDelivery
            ? deliveryChargeRaw
            : Math.max(0, deliveryChargeRaw - payout);

          if (!payout && !isGlobalDelivery) {
            console.warn("problem is drvier payout order status change");
          }

          await Assign.deleteMany(
            {
              orderId: updatedOrder.orderId,
            },
            { session },
          );

          if (!isGlobalDelivery) {
            const updatedDriver = await driver.findOneAndUpdate(
              { "address.mobileNo": updatedOrder.driver.mobileNumber },
              { $inc: { wallet: payout } },
              { new: true, session },
            );

            if (!updatedDriver) {
              throw new Error(
                "Driver not found while updating driver wallet order status change",
              );
            }

            await Transaction.create(
              [
                {
                  driverId: updatedDriver._id,
                  type: "credit",
                  amount: payout,
                  orderId: updatedOrder._id,
                  description: `Payout for Order #${updatedOrder.orderId}`,
                },
              ],
              { session },
            );
          }

          if (!isGlobalDelivery || taxedAmount > 0) {
            const lastAmount = await admin_transaction
              .findById("68ea20d2c05a14a96c12788d")
              .session(session)
              .lean();

            const updatedWallet = await admin_transaction.findByIdAndUpdate(
              "68ea20d2c05a14a96c12788d",
              { $inc: { wallet: taxedAmount } },
              { new: true, session },
            );

            if (!updatedWallet) {
              throw new Error("Admin tax wallet update failed");
            }

            await admin_transaction.create(
              [
                {
                  currentAmount: updatedWallet.wallet,
                  lastAmount: lastAmount.wallet,
                  type: "Credit",
                  amount: taxedAmount,
                  orderId: updatedOrder.orderId,
                  description: isGlobalDelivery
                    ? "Global shipping charge credited to Admin wallet"
                    : "Delivery Charge GST credited to Admin wallet",
                },
              ],
              { session },
            );
          }

          if (store.referralCode) {
            try {
              let referringDriver = null;
              if (mongoose.Types.ObjectId.isValid(store.referralCode)) {
                referringDriver = await driver
                  .findById(store.referralCode)
                  .session(session);
              } else {
                referringDriver = await driver
                  .findOne({ driverId: store.referralCode })
                  .session(session);
              }

              if (referringDriver) {
                const existingCommission =
                  await DriverReferralCommission.findOne({
                    orderId: updatedOrder.orderId,
                  }).session(session);

                if (!existingCommission && adminReferralProfit > 0) {
                  const commissionPercentage = 1;
                  const commissionAmount =
                    (adminReferralProfit * commissionPercentage) / 100;

                  await DriverReferralCommission.create(
                    [
                      {
                        driverId: referringDriver._id,
                        storeId: updatedOrder.storeId,
                        orderId: updatedOrder.orderId,
                        orderObjectId: updatedOrder._id,
                        sellerProfit: creditToStore,
                        adminProfit: adminReferralProfit,
                        commissionAmount,
                        commissionPercentage,
                        status: "pending",
                      },
                    ],
                    { session },
                  );

                  console.log(
                    `✅ Driver referral commission tracked: ₹${commissionAmount.toFixed(2)} for order ${updatedOrder.orderId}`,
                  );
                }
              }
            } catch (err) {
              console.error(
                "⚠️ Failed to track driver referral commission:",
                err,
              );
              throw err;
            }
          }

          let storeInvoiceId;
          let feeInvoiceId;
          if (store.Authorized_Store) {
            storeInvoiceId = await generateStoreInvoiceId(
              updatedOrder.storeId,
              session,
            );
            feeInvoiceId = await FeeInvoiceId(true, session);
          } else {
            storeInvoiceId = await generateStoreInvoiceId(
              updatedOrder.storeId,
              session,
            );
            feeInvoiceId = await FeeInvoiceId(true, session);
          }

          await Order.findByIdAndUpdate(
            updatedOrder._id,
            {
              storeInvoiceId,
              feeInvoiceId,
              deliverBy: "admin",
              deliverStatus: true,
              foodSellerTaxPercent,
              foodSellerTaxAmount,
            },
            { session },
          );

          deliverySettlementApplied = true;
        } else {
          console.log(
            `Order ${updatedOrder.orderId} already processed for delivery.`,
          );
        }
      }
    });

    if (!updatedOrder) {
      return res.status(404).json({ message: "Order not found" });
    }

    if (assignmentNotification) {
      const { user, storeData, driverDoc, orderId } = assignmentNotification;

      if (user?.fcmToken && user.fcmToken !== "null") {
        try {
          await sendNotification(
            user.fcmToken,
            "🚗 Driver Assigned!",
            `Your order #${orderId} has been assigned to driver ${driverDoc.driverName}.`,
            "/dashboard1",
            {
              orderId,
              driverName: driverDoc.driverName,
              driverMobile: driverDoc.address?.mobileNo || "",
              storeName: storeData?.storeName || "Fivlia",
            },
            DEFAULT_PUSH_SOUND,
          );
        } catch (err) {
          console.warn(
            "⚠️ User notification failed order status change:",
            err.response?.data?.error?.message || err.message,
          );
        }
      }

      if (storeData?.fcmTokenMobile) {
        try {
          await sendNotification(
            storeData.fcmTokenMobile,
            "Driver Assigned 🚗",
            `Driver ${driverDoc.driverName} has been assigned for order #${orderId}.`,
            "/dashboard1",
            {
              orderId,
              driverName: driverDoc.driverName,
            },
            CUSTOM_PUSH_SOUND,
          );
        } catch (err) {
          console.warn(
            "⚠️ User notification failed order status change:",
            err.response?.data?.error?.message || err.message,
          );
        }
      }
    }

    try {
      const sellerSocket = sellerSocketMap.get(updatedOrder.storeId.toString());

      if (sellerSocket) {
        sellerSocket.emit("storeOrder", {
          orderId: updatedOrder.orderId,
          status: updatedOrder.orderStatus,
        });

        console.log(`✅ storeOrder event emitted for ${updatedOrder.orderId}`);
      }
    } catch (err) {
      console.error("Seller socket emit failed:", err.message);
    }

    if (driverId !== undefined) {
      try {
        await updateDispatchState(
          updatedOrder.orderId,
          {
            $set: {
              assigned: true,
              status: "assigned",
            },
          },
          async (redis, keys) => {
            await redis.hSet(keys.state, {
              assigned: "1",
              status: "assigned",
            });
          },
        );
      } catch (err) {
        console.warn("⚠️ Dispatch update failed:", err.message);
      }
    }

    await telegramOrderLog("📦 ORDER STATUS UPDATED", {
      orderId: updatedOrder.orderId,
      status,
      storeId: updatedOrder.storeId,
    });

    if (status === "Cancelled") {
      clearDispatchTimeout(updatedOrder.orderId);

      const offerDrivers = await driver
        .find({ activeStatus: "online", status: true })
        .select("_id fcmToken")
        .lean();
      await Promise.all(
        offerDrivers.map(async (driverDoc) => {
          const offerDriverId = driverDoc._id.toString();
          driverSocketMap.get(offerDriverId)?.emit("orderTaken", {
            orderId: updatedOrder.orderId,
            reason: "CANCELLED",
          });
          await Promise.all([
            removePendingDriverOffer(offerDriverId, updatedOrder.orderId),
            sendDriverOfferClosedPush(
              driverDoc,
              updatedOrder.orderId,
              "order_cancelled",
            ),
          ]);
        }),
      );

      try {
        await updateDispatchState(
          updatedOrder.orderId,
          {
            $set: {
              assigned: false,
              status: "cancelled",
            },
          },
          async (redis, keys) => {
            await redis.hSet(keys.state, {
              assigned: "0",
              status: "cancelled",
            });
          },
        );
      } catch (err) {
        console.warn("⚠️ Cancel dispatch update failed:", err.message);
      }

      console.log(
        `Deleted ${deleteAssignmentsCount} Accepted assignments for cancelled order ${updatedOrder.orderId}`,
      );
    }

    if (normalizedStatus === "accepted") {
      autoAssignDriver(updatedOrder._id).catch((err) => {
        console.error("Driver assignment failed:", err.message);
      });
    }

    if (
      status === "Delivered" &&
      (updatedOrder.driver?.driverId || updatedOrder.serviceScope === "global")
    ) {
      if (deliverySettlementApplied) {
        const store = await Store.findById(updatedOrder.storeId).lean();

        if (store?.fcmTokenMobile) {
          try {
            await sendNotification(
              store.fcmTokenMobile,
              "Order Delivered 🎉",
              updatedOrder.serviceScope === "global"
                ? `Order #${updatedOrder.orderId} has been delivered.`
                : `Driver delivered order #${updatedOrder.orderId}.`,
              "/dashboard1",
              { orderId: updatedOrder.orderId },
              CUSTOM_PUSH_SOUND,
            );
          } catch (err) {
            console.warn(
              "⚠️ Store delivered notification failed order status change:",
              err.response?.data?.error?.message || err.message,
            );
          }
        }

        try {
          await generateAndSendThermalInvoice(updatedOrder.orderId);
        } catch (err) {
          console.error("Error generating thermal invoice:", err);
        }
      } else {
        console.log(
          `Order ${updatedOrder.orderId} already processed for delivery.`,
        );
      }
    }

    const user = await User.findById(updatedOrder.userId).lean();
    const statusInfo = await Status.findOne({
      statusTitle: status,
      $or: statusScopeMatch(
        updatedOrder.serviceScope === "global" ? "global" : "city",
      ),
    });

    const store = await Store.findById(updatedOrder.storeId).lean();
    if (user?.fcmToken && user.fcmToken !== "null" && statusInfo?.statusTitle) {
      try {
        await sendNotification(
          user.fcmToken,
          `📦 Order #${updatedOrder.orderId} - ${statusInfo.statusTitle}`,
          `Your order is now marked as ${statusInfo.statusTitle} by ${
            store.storeName || "Fivlia"
          }`,
          "/dashboard1",
          {
            image: statusInfo.image || "",
            orderId: updatedOrder.orderId,
            statusCode: statusInfo.statusCode,
          },
          DEFAULT_PUSH_SOUND,
        );
      } catch (err) {
        console.warn(
          "⚠️ User notification failed order status change:",
          err.response?.data?.error?.message || err.message,
        );
      }
    }

    const socketOrderPayload = await Order.findById(updatedOrder._id).lean();
    await emitUserOrderStatusUpdate(
      socketOrderPayload || updatedOrder,
      "orderControler.orderStatus",
    );

    const settlementEligible =
      status === "Delivered" &&
      (updatedOrder.driver?.driverId || updatedOrder.serviceScope === "global");

    return res.status(200).json({
      message: "Order Status Updated",
      isDelivered,
      // only present on a repeated Delivered call (settlement already done)
      ...(settlementEligible && !deliverySettlementApplied
        ? { alreadyDelivered: true }
        : {}),
      update: updatedOrder,
    });
  } catch (error) {
    console.error("Order status error:", error.message);
    return res
      .status(500)
      .json({ message: "Server Error", error: error.message });
  } finally {
    if (session) {
      await session.endSession();
    }
  }
};

// PUT /seller/order/ship/:orderId  (seller / admin)
// Marks a GLOBAL order as shipped and stores the courier details.
exports.shipOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const platformName = String(req.body?.platform || "").trim();
    // courierName falls back to the chosen platform name
    const courierName = String(req.body?.courierName || platformName).trim();
    const trackingId = String(req.body?.trackingId || "").trim();
    let trackingUrl = String(req.body?.trackingUrl || "").trim();
    const expectedDeliveryRaw = String(req.body?.expectedDeliveryDate || "").trim();

    if (!courierName || !trackingId || !expectedDeliveryRaw) {
      return res.status(400).json({
        status: false,
        message: "courierName, trackingId and expectedDeliveryDate are required",
      });
    }

    // expectedDeliveryDate: YYYY-MM-DD, not in the past (India date)
    const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(expectedDeliveryRaw);
    const expectedDeliveryDate = dateOk
      ? new Date(`${expectedDeliveryRaw}T00:00:00.000Z`)
      : null;
    if (!expectedDeliveryDate || Number.isNaN(expectedDeliveryDate.getTime())) {
      return res.status(400).json({
        status: false,
        message: "expectedDeliveryDate must be in YYYY-MM-DD format",
      });
    }
    const todayIST = new Date().toLocaleDateString("en-CA", {
      timeZone: "Asia/Kolkata",
    });
    if (expectedDeliveryRaw < todayIST) {
      return res.status(400).json({
        status: false,
        message: "expectedDeliveryDate cannot be in the past",
      });
    }

    if (trackingUrl) {
      let validUrl = false;
      try {
        const u = new URL(trackingUrl);
        validUrl = u.protocol === "http:" || u.protocol === "https:";
      } catch (e) {
        validUrl = false;
      }
      if (!validUrl) {
        return res
          .status(400)
          .json({ status: false, message: "trackingUrl must be a valid URL" });
      }
    }

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      return res.status(404).json({ status: false, message: "Order not found" });
    }

    const order = await Order.findById(orderId).lean();
    if (!order) {
      return res.status(404).json({ status: false, message: "Order not found" });
    }

    // Ownership: a seller can only ship its own store's orders; admin can ship any
    const isAdmin = req.auth?.role === "admin";
    if (!isAdmin && String(order.storeId) !== String(req.auth?.storeId)) {
      return res.status(403).json({
        status: false,
        message: "This order does not belong to your store",
      });
    }

    if (order.serviceScope !== "global") {
      return res.status(400).json({
        status: false,
        message: "Only global orders can be shipped this way",
      });
    }

    const currentStatus = normalizeOrderStatus(order.orderStatus);
    if (
      ![
        "accepted",
        "in processing",
        "inprocessing",
        "processing",
        "ready",
        "ready to pickup",
      ].includes(currentStatus)
    ) {
      return res.status(400).json({
        status: false,
        message: "Order must be accepted before it can be shipped",
      });
    }

    // Optional platform: must be an active entry of settings.shippingPlatforms.
    // Its tracking template builds the link when trackingUrl is not sent.
    let platformSaved = "";
    if (platformName) {
      const platformSettings = await SettingAdmin.findOne()
        .select("shippingPlatforms")
        .lean();
      const platform = findShippingPlatform(
        platformSettings?.shippingPlatforms,
        platformName,
      );
      if (!platform) {
        return res.status(400).json({
          status: false,
          message: `Shipping platform "${platformName}" is not available`,
        });
      }
      platformSaved = platform.name;
      if (!trackingUrl && platform.trackingUrlTemplate) {
        trackingUrl = buildTrackingUrl(platform.trackingUrlTemplate, trackingId);
      }
    }

    const shippedAt = new Date();
    const shipping = {
      courierName,
      ...(platformSaved ? { platform: platformSaved } : {}),
      trackingId,
      shippedAt,
      expectedDeliveryDate,
      ...(trackingUrl ? { trackingUrl } : {}),
    };

    // Conditional on the status we just read, so two calls cannot both win
    const updatedOrder = await Order.findOneAndUpdate(
      { _id: order._id, orderStatus: order.orderStatus },
      { $set: { orderStatus: "Shipped", shipping } },
      { new: true },
    );

    if (!updatedOrder) {
      return res.status(400).json({
        status: false,
        message: "Order must be accepted before it can be shipped",
      });
    }

    // Customer push notification (never fails the request)
    try {
      const user = await User.findById(updatedOrder.userId).lean();
      if (user?.fcmToken && user.fcmToken !== "null") {
        await sendNotification(
          user.fcmToken,
          `📦 Order #${updatedOrder.orderId} Shipped`,
          `Your order has been shipped via ${courierName}. Tracking ID: ${trackingId}`,
          "/dashboard1",
          {
            orderId: String(updatedOrder.orderId),
            status: "Shipped",
            courierName,
            trackingId,
            trackingUrl: trackingUrl || "",
          },
          DEFAULT_PUSH_SOUND,
        );
      }
    } catch (err) {
      console.warn(
        "⚠️ Shipped notification failed:",
        err.response?.data?.error?.message || err.message,
      );
    }

    // Seller dashboard + customer app live update
    try {
      const sellerSocket = sellerSocketMap.get(String(updatedOrder.storeId));
      if (sellerSocket) {
        sellerSocket.emit("storeOrder", {
          orderId: updatedOrder.orderId,
          status: updatedOrder.orderStatus,
        });
      }
    } catch (err) {
      console.error("Seller socket emit failed:", err.message);
    }

    try {
      const socketOrderPayload = await Order.findById(updatedOrder._id).lean();
      await emitUserOrderStatusUpdate(
        socketOrderPayload || updatedOrder,
        "orderControler.shipOrder",
      );
    } catch (err) {
      console.error("User socket emit failed:", err.message);
    }

    try {
      await telegramOrderLog("🚚 ORDER SHIPPED", {
        orderId: updatedOrder.orderId,
        status: "Shipped",
        storeId: updatedOrder.storeId,
      });
    } catch (err) {
      console.warn("telegram log failed:", err.message);
    }

    return res.status(200).json({
      status: true,
      message: "Order marked as shipped",
      order: {
        id: updatedOrder._id,
        orderId: updatedOrder.orderId,
        orderStatus: updatedOrder.orderStatus,
        serviceScope: updatedOrder.serviceScope,
        shipping: {
          platform: updatedOrder.shipping.platform || null,
          courierName: updatedOrder.shipping.courierName,
          trackingId: updatedOrder.shipping.trackingId,
          trackingUrl: updatedOrder.shipping.trackingUrl || null,
          shippedAt: updatedOrder.shipping.shippedAt,
          expectedDeliveryDate: updatedOrder.shipping.expectedDeliveryDate,
        },
      },
    });
  } catch (error) {
    console.error("shipOrder error:", error.message);
    return res.status(500).json({ status: false, message: "Server error" });
  }
};

const STATUS_SCOPES = ["both", "city", "global"];
// undefined/empty -> "both" (default); invalid -> null
const normalizeStatusScope = (value) => {
  if (value === undefined || value === null || value === "") return "both";
  const v = String(value).trim().toLowerCase();
  return STATUS_SCOPES.includes(v) ? v : null;
};
// Mongo match: statuses usable for an order scope. Legacy docs (no field) count as "both".
const statusScopeMatch = (scope) => [
  { serviceScope: "both" },
  { serviceScope: scope },
  { serviceScope: { $exists: false } },
  { serviceScope: null },
];

exports.deliveryStatus = async (req, res) => {
  try {
    const { statusTitle, status } = req.body;
    const serviceScope = normalizeStatusScope(req.body.serviceScope);
    if (!serviceScope) {
      return res.status(400).json({ message: "Invalid serviceScope" });
    }

    const lastStatus = await deliveryStatus.findOne().sort({ statusCode: -1 });

    let nextStatusCode = "100"; // default first code
    if (lastStatus && !isNaN(parseInt(lastStatus.statusCode))) {
      nextStatusCode = (parseInt(lastStatus.statusCode) + 1).toString();
    }
    const rawImagePath = req.files?.image?.[0]?.key || "";
    const image = rawImagePath ? `/${rawImagePath}` : "";
    const newStatus = await deliveryStatus.create({
      statusCode: nextStatusCode,
      statusTitle,
      status,
      image,
      serviceScope,
    });
    return res.status(200).json({ message: "New Status Created", newStatus });
  } catch (error) {
    console.error("Get orders error:", error.message);
    return res
      .status(500)
      .json({ message: "Server Error", error: error.message });
  }
};

exports.updatedeliveryStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { statusCode, statusTitle, status } = req.body;
    const update = {};
    if (statusCode !== undefined) update.statusCode = statusCode;
    if (statusTitle !== undefined) update.statusTitle = statusTitle;
    if (status !== undefined) update.status = status;
    if (req.body.serviceScope !== undefined) {
      const serviceScope = normalizeStatusScope(req.body.serviceScope);
      if (!serviceScope) {
        return res.status(400).json({ message: "Invalid serviceScope" });
      }
      update.serviceScope = serviceScope;
    }
    // Only replace the image when a new one is uploaded (a toggle must not wipe it)
    const rawImagePath = req.files?.image?.[0]?.key || "";
    if (rawImagePath) update.image = `/${rawImagePath}`;

    const newStatus = await deliveryStatus.findByIdAndUpdate(id, update, {
      new: true,
    });
    if (!newStatus) {
      return res.status(404).json({ message: "Status not found" });
    }
    return res.status(200).json({ message: "Status Updated", newStatus });
  } catch (error) {
    console.error("Get orders error:", error.message);
    return res
      .status(500)
      .json({ message: "Server Error", error: error.message });
  }
};

exports.getdeliveryStatus = async (req, res) => {
  try {
    // Optional ?scope=city|global -> only statuses usable for that order type.
    // No param -> everything (admin management page, existing clients).
    const scope = String(req.query.scope || "").trim().toLowerCase();
    const filter = {};
    if (scope === "city" || scope === "global") {
      filter.$or = statusScopeMatch(scope);
    }
    const Status = await deliveryStatus.find(filter);
    return res.status(200).json({ message: "Delivery Status", Status });
  } catch (error) {
    console.error("Get orders error:", error.message);
    return res
      .status(500)
      .json({ message: "Server Error", error: error.message });
  }
};
// routes/testRoute.js or controller
exports.test = async (req, res) => {
  try {
    const token =
      "d4HVM3utRw6dS3eK8J0qUN:APA91bEyK6IHXVqttY8xbhEqckbtvehYD4QaF6LaVzRTuC1Wk0fnCiMTaRNMsV0Sobm9WkDeD0rPnnuQ8SNhtdqO6YcLMvZL1hNBaX3r3Zl2tV8X9UGcOag";

    const response = await sendPushNotification(
      token,
      "🚀 Backend Test",
      "If you received this, backend FCM works!",
      { testMode: "true" },
    );

    res.json({ message: "Notification sent", response });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      message: "❌ Failed to send notification",
      error: error.message,
    });
  }
};

exports.driver = async (req, res) => {
  try {
    const {
      driverName,
      vehicleRegistrationNumber,
      drivingLicenseNumber,
      status,
      email,
      approveStatus,
      password,
    } = req.body;

    const address = JSON.parse(req.body.address);

    const mobileNumber = address?.mobileNo;

    const existingDriver = await driver.findOne({
      $and: [{ approveStatus: { $ne: "rejected" } }],
      $or: [
        { email },
        { "address.mobileNo": mobileNumber }, // check nested field
      ],
    });

    if (existingDriver) {
      if (existingDriver.approveStatus === "pending_admin_approval") {
        return res.status(202).json({
          message:
            "Your request is under review. Our team will contact you soon.",
        });
      }

      if (existingDriver.approveStatus !== "rejected") {
        return res.status(409).json({
          message: "Driver already exists with this email or mobile number",
        });
      }
    }

    let nextDriverId = await getNextDriverId(true);
    const rawImagePath = req.files?.image?.[0]?.key || "";
    const image = rawImagePath ? `/${rawImagePath}` : "";
    const policeKey = req.files?.Police_Verification_Copy?.[0]?.key;
    const Police_Verification_Copy = policeKey ? `/${policeKey}` : "";
    const aadharFrontKey = req.files?.aadharCard?.[0]?.key;
    const aadharBackKey = req.files?.aadharCard?.[1]?.key;

    const dlFrontKey = req.files?.drivingLicence?.[0]?.key;
    const dlBackKey = req.files?.drivingLicence?.[1]?.key;

    const driverId = nextDriverId;
    const newDriver = await driver.create({
      driverId,
      driverName,
      status,
      image,
      address,
      email,
      password,
      approveStatus,
      Police_Verification_Copy,
      vehicleRegistrationNumber,
      drivingLicenseNumber,
      aadharCard: {
        front: aadharFrontKey ? `/${aadharFrontKey}` : "",
        back: aadharBackKey ? `/${aadharBackKey}` : "",
      },
      drivingLicence: {
        front: dlFrontKey ? `/${dlFrontKey}` : "",
        back: dlBackKey ? `/${dlBackKey}` : "",
      },
    });

    if (drivingLicenseNumber || vehicleRegistrationNumber) {
      // 🔔 ADMIN FCM NOTIFICATION
      const admin = await AdminStaff.findOne({
        roleId: "6924308f010bf6509aecedf0",
      });
      console.log("noti block of become a driver next");
      if (admin?.fcmToken) {
        console.log("noti block runned");
        try {
          await sendNotification(
            admin.fcmToken,
            "New Delivery Partner Request",
            `${driverName} has submitted a request to become a delivery partner.`,
            "/drivers",
            {},
            CUSTOM_PUSH_SOUND,
          );
        } catch (err) {
          console.warn(
            "⚠️ admin notification failed driver request:",
            err.response?.data?.error?.message || err.message,
          );
        }
      }
    }

    return res
      .status(200)
      .json({ message: "Driver added successfully", newDriver });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: "❌ Failed to add driver", error: error.message });
  }
};

exports.getDriver = async (req, res) => {
  try {
    const Driver = await driver
      .find({ approveStatus: { $nin: ["pending_admin_approval", "rejected"] } })
      .lean();

    const ratings = await DriverRating.aggregate([
      {
        $group: {
          _id: "$driverId",
          averageRating: { $avg: "$rating" },
        },
      },
    ]);

    // Step 3: Convert ratings array to a quick lookup map
    const ratingMap = {};
    ratings.forEach((r) => {
      ratingMap[r._id.toString()] = r.averageRating || 0;
    });

    // Step 4: Attach averageRating to each driver object
    const updatedDrivers = Driver.map((d) => ({
      ...d,
      averageRating: ratingMap[d._id.toString()] || 0,
    }));

    return res.status(200).json({ message: "Drivers", Driver: updatedDrivers });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: "Server error", error: error.message });
  }
};

exports.editDriver = async (req, res) => {
  try {
    const { driverId } = req.params;
    const {
      driverName,
      status,
      email,
      password,
      vehicleRegistrationNumber,
      drivingLicenseNumber,
    } = req.body;

    let address = {};
    if (req.body.address) {
      try {
        address = JSON.parse(req.body.address);
      } catch (err) {
        return res.status(400).json({ message: "Invalid address JSON" });
      }
    }
    const rawImagePath = req.files?.image?.[0]?.key || "";
    const image = rawImagePath ? `/${rawImagePath}` : "";
    const policeKey = req.files?.Police_Verification_Copy?.[0]?.key;
    const Police_Verification_Copy = policeKey ? `/${policeKey}` : "";
    const aadharFrontKey = req.files?.aadharCard?.[0]?.key;
    const aadharBackKey = req.files?.aadharCard?.[1]?.key;

    const dlFrontKey = req.files?.drivingLicence?.[0]?.key;
    const dlBackKey = req.files?.drivingLicence?.[1]?.key;

    const updateData = {
      ...(driverName && { driverName }),
      status,
      ...(email && { email }),
      ...(vehicleRegistrationNumber && { vehicleRegistrationNumber }),
      ...(drivingLicenseNumber && { drivingLicenseNumber }),
      ...(password && { password }),
      ...(image && { image }),
      ...(Police_Verification_Copy && {
        Police_Verification_Copy,
      }),
      ...(aadharFrontKey &&
        aadharBackKey && {
          aadharCard: {
            front: aadharFrontKey ? `/${aadharFrontKey}` : "",
            back: aadharBackKey ? `/${aadharBackKey}` : "",
          },
        }),
      ...(dlFrontKey &&
        dlBackKey && {
          drivingLicence: {
            front: dlFrontKey ? `/${dlFrontKey}` : "",
            back: dlBackKey ? `/${dlBackKey}` : "",
          },
        }),
      ...(req.body.address ? { address: JSON.parse(req.body.address) } : {}),
    };

    const edit = await driver.findByIdAndUpdate(driverId, updateData, {
      new: true,
    });

    return res.status(200).json({ message: "Driver Updated", edit });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: "Server error", error: error.message });
  }
};

exports.getNotification = async (req, res) => {
  try {
    const { type } = req.query;
    if (type === "admin") {
      const notifications = await Notification.find({
        type: { $ne: "general" },
      }).sort({ createdAt: -1 });
      return res
        .status(200)
        .json({ message: "✅ Notifications", notifications });
    }
    const notifications = await Notification.find({ type: "general" }).sort({
      createdAt: -1,
    });
    return res.status(200).json({ message: "✅ Notifications", notifications });
  } catch (error) {
    console.error("❌ Get Notification Error:", error);
    return res
      .status(500)
      .json({ message: "❌ Failed to fetch notifications" });
  }
};

exports.notification = async (req, res) => {
  try {
    const { title, description, sendType, city, zone } = req.body;

    const cityArr = Array.isArray(city) ? city : city ? [city] : [];
    const zoneArr = Array.isArray(zone) ? zone : zone ? [zone] : [];

    const rawImagePath = req.files?.image?.[0]?.key || "";
    const image = rawImagePath ? `/${rawImagePath}` : "";
    const newNotification = await Notification.create({
      title,
      sendType,
      description,
      image,
      city: cityArr,
      zone: zoneArr,
    });

    return res.status(200).json({
      message: "✅ Notification created successfully",
      notification: newNotification,
    });
  } catch (error) {
    console.error("❌ Notification error:", error.message);
    return res.status(500).json({
      message: "❌ Failed to create notification",
      error: error.message,
    });
  }
};

exports.editNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, description, sendType, city, zone } = req.body;

    const cityArr = Array.isArray(city) ? city : city ? [city] : [];
    const zoneArr = Array.isArray(zone) ? zone : zone ? [zone] : [];

    const rawImagePath = req.files?.image?.[0]?.key || "";
    const updateData = {
      title,
      description,
      sendType,
      city: cityArr,
      zone: zoneArr,
    };

    if (rawImagePath) {
      updateData.image = `/${rawImagePath}`;
    }
    const newNotification = await Notification.findByIdAndUpdate(
      id,
      updateData,
      { new: true },
    );

    return res.status(200).json({
      message: "✅ Notification updated successfully",
      notification: newNotification,
    });
  } catch (error) {
    console.error("❌ Notification error:", error.message);
    return res.status(500).json({
      message: "❌ Failed to create notification",
      error: error.message,
    });
  }
};

exports.deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const deleteNotification = await Notification.findByIdAndDelete(id);
    return res.status(200).json({ message: "✅ Notification deleted" });
  } catch (error) {
    console.error("❌ Notification error:", error.message);
    return res.status(500).json({
      message: "❌ Failed to create notification",
      error: error.message,
    });
  }
};

exports.sendNotifications = async (req, res) => {
  try {
    const { title, description, sendType, city = [], zone = [] } = req.body;

    let tokens = [];

    // Load all zone data once
    const cityZoneDocs = await ZoneData.find({}).lean();

    const zoneWindowConfig = await getZoneWindowConfig();

    const isAllCity = city.includes("all");
    const isAllZone = zone.includes("all");

    /* ---------------------------------------------------------
       1️⃣ USER — Match by location → zone radius
    --------------------------------------------------------- */
    if (sendType === "user" || sendType === "all") {
      const users = await User.find({
        fcmToken: { $exists: true },
      }).select("fcmToken location");

      for (const u of users) {
        if (!u.fcmToken) continue;

        // ALL CITY → include all users
        if (isAllCity) {
          tokens.push(u.fcmToken);
          continue;
        }

        // Missing location → skip (unless ALL city)
        if (!u.location?.latitude) continue;

        const userLat = u.location.latitude;
        const userLng = u.location.longitude;

        for (const cityId of city) {
          const cityDoc = cityZoneDocs.find((x) => x._id.toString() === cityId);
          // console.log('cityDoc',cityDoc)
          if (!cityDoc) continue;

          let zonesToCheck = isAllZone
            ? cityDoc.zones.filter((z) => z.status)
            : cityDoc.zones.filter((z) => zone.includes(z._id.toString()));
          // console.log('zonesToCheck',zonesToCheck)
          const matched = zonesToCheck.some((z) =>
            isWithinZone(userLat, userLng, z, zoneWindowConfig),
          );
          // console.log('user matched',matched)
          if (matched) {
            tokens.push(u.fcmToken);
            break;
          }
        }
      }
    }

    /* ---------------------------------------------------------
       2️⃣ SELLER — Match by city + zone (store has zones)
    --------------------------------------------------------- */
    if (sendType === "seller" || sendType === "all") {
      const stores = await Store.find({}).select(
        "fcmToken fcmTokenMobile devices city zone",
      );

      for (const s of stores) {
        let sellerTokens = [];

        if (s.fcmToken) sellerTokens.push(s.fcmToken);
        if (s.fcmTokenMobile) sellerTokens.push(s.fcmTokenMobile);

        if (s.devices?.length) {
          s.devices.forEach((d) => d.fcmToken && sellerTokens.push(d.fcmToken));
        }

        if (sellerTokens.length === 0) continue;

        // ALL CITY → include all sellers
        if (isAllCity) {
          tokens.push(...sellerTokens);
          continue;
        }

        const storeCity = s.city?._id?.toString();
        if (!storeCity) continue;
        if (!city.includes(storeCity)) continue;

        // ALL ZONE → include all sellers of selected city
        if (isAllZone) {
          tokens.push(...sellerTokens);
          continue;
        }

        const storeZoneIds = (s.zone || []).map((z) => z._id.toString());
        const intersects = storeZoneIds.some((zid) => zone.includes(zid));
        // console.log('seller intersects',intersects)
        if (intersects) {
          tokens.push(...sellerTokens);
        }
      }
    }

    /* ---------------------------------------------------------
       3️⃣ DRIVER — Match by Firestore location against zones
    --------------------------------------------------------- */
    if (sendType === "driver" || sendType === "all") {
      const drivers = await driver
        .find({ fcmToken: { $exists: true } })
        .select("fcmToken");

      // 🔥 Driver location comes from FIRESTORE → fetch here
      for (const dr of drivers) {
        if (!dr.fcmToken) continue;

        // ALL CITY → include all drivers
        if (isAllCity) {
          tokens.push(dr.fcmToken);
          continue;
        }

        // fetch location from firestore
        const driverDocRef = admin
          .firestore()
          .collection("updates")
          .doc(String(dr._id));
        const driverSnapshot = await driverDocRef.get();
        if (!driverSnapshot.exists) continue;
        const driverData = driverSnapshot.data();

        const dLat = driverData.latitude;
        const dLng = driverData.longitude;

        for (const cityId of city) {
          const cityDoc = cityZoneDocs.find((x) => x._id.toString() === cityId);
          if (!cityDoc) continue;

          let zonesToCheck = isAllZone
            ? cityDoc.zones
            : cityDoc.zones.filter((z) => zone.includes(z._id.toString()));

          const matched = zonesToCheck.some((z) =>
            isWithinZone(dLat, dLng, z, zoneWindowConfig),
          );
          // console.log('driver matched',matched)
          if (matched) {
            tokens.push(dr.fcmToken);
            break;
          }
        }
      }
    }

    /* ---------------------------------------------------------
       4️⃣ SEND NOTIFICATIONS
    --------------------------------------------------------- */
    tokens = [...new Set(tokens)].filter(Boolean);

    if (tokens.length === 0)
      return res.status(400).json({ message: "No recipients found" });

    const response = await admin.messaging().sendEachForMulticast({
      tokens,
      notification: { title, body: description },
      data: { click_action: "FLUTTER_NOTIFICATION_CLICK" },
    });

    res.json({
      message: "Notification sent",
      totalSentTo: tokens.length,
      success: response.successCount,
      failed: response.failureCount,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server Error", error: err.message });
  }
};

exports.bulkOrder = async (req, res) => {
  try {
    const { productId } = req.params;
    const userId = req.user._id;
    const quantity = Number(req.body?.quantity);

    if (!Number.isInteger(quantity) || quantity < 1) {
      return res.status(400).json({
        message: "quantity is required and must be a whole number of at least 1",
      });
    }

    await BulkOrderRequest.create({ productId, userId, quantity });

    // 🔔 ADMIN FCM NOTIFICATION
    const admin = await AdminStaff.findOne({
      roleId: "6924308f010bf6509aecedf0",
    });
    console.log("noti block next");
    if (admin?.fcmToken) {
      console.log("noti block runned");
      try {
        await sendNotification(
          admin.fcmToken,
          "Bulk Order request received",
          `Bulk Order request received for ${quantity} units.`,
          "/orders",
          {},
          CUSTOM_PUSH_SOUND,
        );
      } catch (err) {
        console.warn(
          "⚠️ admin notification for bulk order failed:",
          err.response?.data?.error?.message || err.message,
        );
      }
    }

    return res.status(200).json({ message: "Request Submited" });
  } catch (error) {
    console.error("error", error);
    return res
      .status(500)
      .json({ message: "Something went wrong", error: error.message });
  }
};

exports.getBulkOrders = async (req, res) => {
  try {
    // ✅ Fetch all bulk orders and populate user + product info
    const orders = await BulkOrderRequest.find()
      .populate({
        path: "userId",
        select: "name email mobileNumber", // choose what to show
      })
      .populate({
        path: "productId",
        select: "productName productThumbnailUrl sell_price variants slug", // choose what to show
      })
      .sort({ createdAt: -1 }) // latest first
      .lean();

    if (!orders.length) {
      return res.status(200).json({
        message: "No bulk orders found",
        orders: [],
      });
    }

    const formattedOrders = orders.map((order) => ({
      _id: order._id,
      status: order.status,
      quantity: order.quantity ?? 1,
      createdAt: order.createdAt,
      user: order.userId
        ? {
            id: order.userId._id,
            name: order.userId.name || "",
            email: order.userId.email || "",
            mobileNumber: order.userId.mobileNumber,
          }
        : null,
      product: order.productId
        ? {
            id: order.productId._id,
            title: order.productId.productName,
            slug: order.productId.slug || "",
            image: order.productId.productThumbnailUrl || "",
            price:
              order.productId.sell_price ||
              (Array.isArray(order.productId.variants) &&
              order.productId.variants.length > 0
                ? order.productId.variants[0].sell_price
                : "") ||
              order.productId.sell_price ||
              "",
          }
        : null,
    }));

    return res.status(200).json({
      message: "Bulk orders fetched successfully",
      count: formattedOrders.length,
      orders: formattedOrders,
    });
  } catch (error) {
    console.error("❌ getBulkOrders error:", error);
    return res.status(500).json({
      message: "Something went wrong",
      error: error.message,
    });
  }
};

exports.updateBulkOrders = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, quantity } = req.body;

    const update = {};
    if (status !== undefined) update.status = status;
    if (quantity !== undefined) {
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty < 1) {
        return res
          .status(400)
          .json({ message: "quantity must be a whole number of at least 1" });
      }
      update.quantity = qty;
    }

    const updatedOrder = await BulkOrderRequest.findByIdAndUpdate(
      id,
      update,
      { new: true, runValidators: true },
    );

    return res.status(200).json({ message: "completed", data: updatedOrder });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Server Error" });
  }
};

exports.markAllRead = async (req, res) => {
  try {
    await Notification.updateMany(
      { type: { $ne: "general" }, isRead: false },
      { $set: { isRead: true } },
    );

    return res.status(200).json({ message: "Marked all read" });
  } catch (error) {
    console.error("Mark read error:", error);
    res.status(500).json({ message: "Failed" });
  }
};

// Temp orders = abandoned / failed payments. They only ever grow, so this list is
// bounded: newest first, default 200, override with ?limit= (max 1000) and/or
// ?days= (only orders created in the last N days). Response shape is unchanged.
const TEMP_ORDERS_DEFAULT_LIMIT = 200;
const TEMP_ORDERS_MAX_LIMIT = 1000;

exports.getTempOrders = async (req, res) => {
  try {
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isNaN(parsedLimit)
      ? TEMP_ORDERS_DEFAULT_LIMIT
      : Math.min(Math.max(parsedLimit, 1), TEMP_ORDERS_MAX_LIMIT);

    const query = { paymentStatus: { $ne: "Successful" } };

    const days = parseInt(req.query.days, 10);
    if (days > 0) {
      query.createdAt = { $gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) };
    }

    const tempOrders = await TempOrder.find(query)
      .select("-razorpayResponse") // large gateway payload, not used by the admin screen
      .populate("addressId")
      .populate({ path: "storeId", select: "storeName" }) // screen only needs _id + storeName
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    const tempOrdersWithPlatformFee = tempOrders.map(serializeOrderAmounts);
    return res.status(200).json({
      success: true,
      count: tempOrdersWithPlatformFee.length,
      limit,
      tempOrders: tempOrdersWithPlatformFee,
    });
  } catch (error) {
    console.error("Temp order fetch error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch temp orders",
    });
  }
};

exports.getRepeatedOrders = async (req, res) => {
  try {
    const userId = req.user._id;

    // ✅ User ke orders fetch karo
    const orders = await Order.find({ userId }).select("storeId");

    // ✅ Store IDs extract
    const storeIds = orders.map((order) => order.storeId.toString());

    // ✅ Count repeated stores
    const storeCount = {};

    storeIds.forEach((id) => {
      storeCount[id] = (storeCount[id] || 0) + 1;
    });

    // ✅ Sirf repeated stores
    const repeatedStoreIds = Object.keys(storeCount).filter(
      (id) => storeCount[id] > 1,
    );

    if (!repeatedStoreIds.length) {
      return res.status(200).json({
        success: true,
        totalRepeatedSellers: 0,
        sellers: [],
      });
    }

    // ✅ Stores fetch
    const sellers = await Store.find({
      _id: { $in: repeatedStoreIds },
    })
      .select("_id storeName image fivliaAssured")
      .lean();

    // ✅ Ratings fetch
    const ratings = await Rating.find({
      storeId: { $in: repeatedStoreIds },
    }).lean();

    // ✅ Group ratings
    const ratingsByStore = ratings.reduce((acc, r) => {
      const id = r.storeId.toString();

      if (!acc[id]) {
        acc[id] = {
          total: 0,
          count: 0,
        };
      }

      acc[id].total += r.rating || 0;
      acc[id].count += 1;

      return acc;
    }, {});

    // ✅ Final sellers response
    const sellersWithCount = sellers.map((seller) => {
      const stats = ratingsByStore[seller._id.toString()] || {
        total: 0,
        count: 0,
      };

      const avg = stats.count ? stats.total / stats.count : 0;

      return {
        storeId: seller._id,
        storeName: seller.storeName,
        image: seller.image,
        isAssured: seller.fivliaAssured || false,
        averageRating: avg.toFixed(1),
        ratingCount: stats.count,
        totalOrders: storeCount[seller._id.toString()],
      };
    });

    return res.status(200).json({
      success: true,
      totalRepeatedSellers: sellersWithCount.length,
      sellers: sellersWithCount,
    });
  } catch (error) {
    console.error(error);

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
