const mongoose = require("mongoose");

const orderSchema = new mongoose.Schema(
  {
    orderId: { type: String, default: "OID001" },
    addressId: { type: mongoose.Schema.ObjectId, ref: "Address" },
    paymentStatus: String,
    userId: { type: mongoose.Schema.ObjectId, ref: "Login" },
    cashOnDelivery: { type: Boolean },
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
        varientId: { type: mongoose.Schema.Types.ObjectId },
        name: String,
        quantity: Number,
        price: Number,
        commision: Number,
        image: String,
        gst: String,
        returnProduct: {
          title: String,
          image: String,
        },
        typeId: { type: mongoose.Schema.Types.ObjectId, ref: "type" },
        typeName: String,
        foodTypeId: { type: mongoose.Schema.Types.ObjectId, ref: "FoodType" },
        isVeg: Number,
        offerId: { type: mongoose.Schema.Types.Mixed, default: null },
        offerTitle: { type: String, default: null },
        offerType: { type: String, default: null },
        offerPercent: { type: Number, default: 0 },
        isOfferItem: { type: Boolean, default: false },
      },
    ],
    totalPrice: Number,
    deliveryCharges: Number,
    deliveryDistanceKm: Number,
    storeId: { type: mongoose.Schema.ObjectId, ref: "Store" },
    orderStatus: { type: String, default: "Pending" },
    orderAcceptedBy: { type: String },
    orderRejectedBy: { type: String },
    orderAceptedTime: Date,
    orderReadyTime: Date,
    orderPickedTime: Date,
    orderDeliveredTime: Date,
    avgPreparationTime: Number,
    instantTime: String,
    platformFee: Number,
    invoiceUrl: { type: String },
    storeInvoiceId: { type: String },
    feeInvoiceId: { type: String },
    thermalInvoice: { type: String },
    deliveryPayout: Number,
    transactionId: String,
    paymentGateway: { type: String, default: "razorpay" },
    paymentGatewayOrderId: String,
    paymentGatewayMode: { type: String, enum: ["test", "live"] },
    cashfreeOrderId: String,
    cashfreeStatus: String,
    cashfreePaymentId: String,
    cashfreeEasySplit: { type: mongoose.Schema.Types.Mixed, default: null },
    cashfreeRefundReservedMinor: { type: Number, default: 0 },
    cashfreeRefundVendorReservedMinor: { type: Number, default: 0 },
    deliverBy: String,
    note: String,
    instructionStatus: {
      type: String,
      enum: ["pending", "read"],
      default: "pending",
    },
    driver: { driverId: String, name: String, mobileNumber: String },
    deliverStatus: { type: Boolean, default: false },
    foodSellerTaxPercent: { type: Number, default: 0 },
    foodSellerTaxAmount: { type: Number, default: 0 },
    notifyAttempts: {
      type: Number,
      default: 0,
    },

    lastNotifyAt: {
      type: Date,
      default: null,
    },

    deliveryBaseCharge: { type: Number, default: 0 },
    freeDeliveryApplied: { type: Boolean, default: false },
    freeDeliverySource: { type: String, default: null },
    freeDeliveryThreshold: { type: Number, default: 0 },
    sellerSponsoredDeliveryPayout: { type: Number, default: 0 },
    offerSummary: { type: mongoose.Schema.Types.Mixed, default: null },
    serviceScope: { type: String, enum: ["city", "global"], default: "city" },
    shipping: {
      courierName: String,
      platform: String,
      trackingId: String,
      trackingUrl: String,
      shippedAt: Date,
      expectedDeliveryDate: Date,
    },
    ready_in_min:Number,
    // Item return requests raised by the customer (mobile app)
    returnRequests: [
      {
        status: {
          type: String,
          enum: ["requested", "approved", "rejected", "picked", "refunded"],
          default: "requested",
        },
        reason: String,
        note: String,
        images: [String], // customer photos, paths like /ReturnImages/xxx.jpg
        requestedAt: Date,
        items: [
          {
            productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
            varientId: { type: mongoose.Schema.Types.ObjectId },
            name: String,
            image: String,
            price: Number,
            quantity: Number,
            returnProduct: {
              title: String,
              image: String,
            },
          },
        ],
        // ---- set by admin / store while processing the return ----
        rejectReason: String,
        pickup: { courierName: String, trackingId: String, pickedAt: Date },
        refund: {
          amount: Number,
          reference: String, // gateway refund id / UTR / note
          refundedAt: Date,
        },
        // every status change, oldest first
        history: [
          {
            status: String,
            by: String, // "admin" | "store" | "customer"
            note: String,
            at: { type: Date, default: Date.now },
          },
        ],
      },
    ],
  },
  { timestamps: true },
);

// Dispatch and status queries use these fields on every offer/accept cycle.
orderSchema.index({ orderId: 1 });
orderSchema.index({ orderStatus: 1, "driver.driverId": 1 });
orderSchema.index({ cashfreeOrderId: 1 }, { unique: true, sparse: true });

// models/TempOrder.js

const TempOrderSchema = new mongoose.Schema(
  {
    items: [
      {
        productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
        varientId: { type: mongoose.Schema.Types.ObjectId },
        name: String,
        quantity: Number,
        price: Number,
        commision: Number,
        image: String,
        gst: String,
        returnProduct: {
          title: String,
          image: String,
        },
        typeId: { type: mongoose.Schema.Types.ObjectId, ref: "type" },
        typeName: String,
        foodTypeId: { type: mongoose.Schema.Types.ObjectId, ref: "FoodType" },
        isVeg: Number,
        offerId: { type: mongoose.Schema.Types.Mixed, default: null },
        offerTitle: { type: String, default: null },
        offerType: { type: String, default: null },
        offerPercent: { type: Number, default: 0 },
        isOfferItem: { type: Boolean, default: false },
      },
    ],
    orderId: { type: String, default: "OID001" },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    addressId: { type: mongoose.Schema.Types.ObjectId, ref: "Address" },
    paymentStatus: String,
    cashOnDelivery: Boolean,
    storeId: { type: mongoose.Schema.ObjectId, ref: "Store" },
    totalPrice: Number,
    deliveryPayout: Number,
    transactionId: { type: String },
    paymentGateway: { type: String, default: "razorpay" },
    paymentGatewayOrderId: String,
    paymentGatewayMode: { type: String, enum: ["test", "live"] },
    cashfreeOrderId: String,
    cashfreeStatus: String,
    cashfreePaymentId: String,
    cashfreePaymentSessionId: String,
    cashfreeEasySplit: { type: mongoose.Schema.Types.Mixed, default: null },
    cashfreeRefundReservedMinor: { type: Number, default: 0 },
    cashfreeRefundVendorReservedMinor: { type: Number, default: 0 },
    razorpayStatus: { type: String },
    razorpayResponse: { type: Object },
    razorpayOrderId: String,
    deliveryCharges: Number,
    deliveryDistanceKm: Number,
    platformFee: Number,
    foodSellerTaxPercent: { type: Number, default: 0 },
    foodSellerTaxAmount: { type: Number, default: 0 },
    instructions: String,
    serviceScope: { type: String, enum: ["city", "global"], default: "city" },
    shipping: {
      courierName: String,
      trackingId: String,
      trackingUrl: String,
      shippedAt: Date,
      expectedDeliveryDate: Date,
    },
    ready_in_min:Number,
    instructionStatus: {
      type: String,
      enum: ["pending", "read"],
      default: "pending",
    },

    cartIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "carts" }],
    offerSummary: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);

TempOrderSchema.index({ cashfreeOrderId: 1 }, { unique: true, sparse: true });

module.exports = {
  Order: mongoose.model("Order", orderSchema),
  TempOrder: mongoose.model("TempOrder", TempOrderSchema),
};
