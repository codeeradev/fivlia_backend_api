const { validatePlatformFeeSettings } = require("../utils/platformFee");
const { SettingAdmin } = require("../modals/setting");
const Order = require("../modals/order");
const User = require("../modals/User");
const Tax = require("../modals/tax");
const Page = require("../modals/pages");
const {
  GLOBAL_SETTING_KEYS,
  validateGlobalSettings,
  withGlobalSettingDefaults,
} = require("../utils/globalDelivery");
const { validateShippingPlatforms } = require("../utils/shippingPlatforms");

const sanitizeCashfreeSettings = (settings) => {
  if (!settings) return settings;
  const value = typeof settings.toObject === "function" ? settings.toObject() : { ...settings };
  const paymentGateways = value.PaymentGateways || {};

  const cashfree = { ...(paymentGateways.Cashfree || {}) };
  for (const mode of ["test", "live"]) {
    const modeSettings = cashfree[mode] || {};
    const configuredEnvironment = String(process.env.CASHFREE_ENV || "").toLowerCase();
    const environmentMatchesMode = mode === "test"
      ? ["sandbox", "test"].includes(configuredEnvironment)
      : ["production", "prod", "live"].includes(configuredEnvironment);
    cashfree[mode] = {
      ...modeSettings,
      clientId: modeSettings.clientId || (environmentMatchesMode ? process.env.CASHFREE_APP_ID : "") || "",
      clientSecretConfigured: Boolean(modeSettings.clientSecret || (environmentMatchesMode && process.env.CASHFREE_SECRET_KEY)),
    };
    delete cashfree[mode].clientSecret;
  }
  value.PaymentGateways = { ...paymentGateways, Cashfree: cashfree };
  return value;
};

exports.getSettings = async (req, res) => {
  try {
    const settings = await SettingAdmin.findOne().lean();
    if (!settings) {
      return res.status(404).json({ message: "Settings not found" });
    }

    return res
      .status(200)
      .json({ message: "Settings", settings: sanitizeCashfreeSettings({ ...withGlobalSettingDefaults(settings), Platform_Fee_Fixed: settings.Platform_Fee_Fixed ?? 0 }) });
  } catch (error) {
    console.error("Get User Settings Error =>", error);
    return res
      .status(500)
      .json({ message: "Error getting settings", error: error.message });
  }
};

exports.settings = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id || req.user;

    // Get the settings document (full, with all fields)
    const settingsDoc = await SettingAdmin.findOne().lean();
    if (!settingsDoc) {
      return res.status(404).json({ message: "Settings not found" });
    }
    const settings = sanitizeCashfreeSettings(withGlobalSettingDefaults(settingsDoc));
    settings.Platform_Fee_Fixed = Number(settings.Platform_Fee_Fixed ?? 0);

    const pages = await Page.find({
      pageSlug: {
        $in: ["about-us", "privacy", "terms"],
      },
    }).lean();

    const aboutUs = pages.find((p) => p.pageSlug === "about-us");
    const privacyPolicy = pages.find((p) => p.pageSlug === "privacy");
    const termsAndConditions = pages.find((p) => p.pageSlug === "terms");

    settings.links = {
      ...settings.links,

      about_us: aboutUs
        ? {
            title: aboutUs.pageSlug,
            _id: aboutUs._id,
            data: aboutUs.pageContent,
          }
        : null,
      freeDeliveryLimit: settings.freeDeliveryLimit || 5000,
      privacy_Policy: privacyPolicy
        ? {
            title: privacyPolicy.pageSlug,
            _id: privacyPolicy._id,
            data: privacyPolicy.pageContent,
          }
        : null,

      termAndCondition: termsAndConditions
        ? {
            title: termsAndConditions.pageSlug,
            _id: termsAndConditions._id,
            data: termsAndConditions.pageContent,
          }
        : null,
    };

    // Get user data (including addresses)
    const user = await User.findById(userId).lean();
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    return res.status(200).json({
      message: "Settings",
      mobileNumber: user.mobileNumber,
      settings,
    });
  } catch (error) {
    console.error("Get User Settings Error =>", error);
    return res
      .status(500)
      .json({ message: "Error getting settings", error: error.message });
  }
};

exports.getSmsType = async (req, res) => {
  try {
    const setting = (await SettingAdmin.find().lean())
      .map(withGlobalSettingDefaults)
      .map(sanitizeCashfreeSettings);
    return res.status(200).json({ message: "Setting", setting });
  } catch {
    console.error("Get User Settings Error =>", error);
    return res
      .status(500)
      .json({ message: "Error getting settings", error: error.message });
  }
};

exports.adminSetting = async (req, res) => {
  try {
    let updateFields = req.body;

    if (req.body.payload) {
      updateFields = JSON.parse(req.body.payload);
    }

    const feeError = validatePlatformFeeSettings(updateFields);
    if (feeError) return res.status(400).json({ message: feeError });

    const currentSettings = await SettingAdmin.findOne().lean();

    // The Admin form intentionally sends Cashfree secrets as write-only values.
    // Preserve existing secrets when a field is left blank so changing gateway
    // or test/live mode does not erase credentials.
    const incomingCashfree = updateFields.PaymentGateways?.Cashfree;
    if (incomingCashfree) {
      const existingCashfree = currentSettings?.PaymentGateways?.Cashfree || {};
      const mergedCashfree = { ...existingCashfree, ...incomingCashfree, easySplitEnabled: false };
      for (const mode of ["test", "live"]) {
        const incomingMode = incomingCashfree[mode] || {};
        const existingMode = existingCashfree[mode] || {};
        const requestedSecret = String(incomingMode.clientSecret || "").trim();
        mergedCashfree[mode] = {
          ...existingMode,
          ...incomingMode,
          clientSecret: requestedSecret || existingMode.clientSecret || "",
        };
      }
      updateFields.PaymentGateways = {
        ...updateFields.PaymentGateways,
        Cashfree: mergedCashfree,
      };
    }

    // Global (All India) settings: validate before anything is saved
    const globalCheck = validateGlobalSettings(updateFields, currentSettings);
    if (globalCheck.error) {
      return res.status(400).json({ message: globalCheck.error });
    }
    GLOBAL_SETTING_KEYS.forEach((key) => {
      if (key in updateFields) delete updateFields[key];
    });
    Object.assign(updateFields, globalCheck.values);
    // Shipping platforms (third party couriers for global orders)
    if ("shippingPlatforms" in updateFields) {
      const platformCheck = validateShippingPlatforms(
        updateFields.shippingPlatforms,
      );
      if (platformCheck.error) {
        return res.status(400).json({ message: platformCheck.error });
      }
      updateFields.shippingPlatforms = platformCheck.values;
    }

    if (req.files?.file?.[0]) {
      updateFields.homeScreen = {
        ...(currentSettings?.homeScreen || {}),
        ...(updateFields.homeScreen || {}),
        allCategoryImage: `/${req.files.file[0].key}`,
      };
    }

    if (updateFields.Map_Api && updateFields.Map_Api[0]) {
      const mapApi = updateFields.Map_Api[0];

      console.log(updateFields);
      const currentSettings = await SettingAdmin.findOne().lean();
      const currentMapApi = currentSettings?.Map_Api?.[0] || {};
      if (req.files?.image?.[0]) {
        updateFields.adminSignature = `/${req.files.image?.[0].key}`;
      }
      const finalMapApi = {
        google: { ...currentMapApi.google, ...mapApi.google },
        apple: { ...currentMapApi.apple, ...mapApi.apple },
        ola: { ...currentMapApi.ola, ...mapApi.ola },
      };

      if (mapApi.google?.status || mapApi.apple?.status || mapApi.ola?.status) {
        finalMapApi.google = { ...finalMapApi.google, status: false };
        finalMapApi.apple = { ...finalMapApi.apple, status: false };
        finalMapApi.ola = { ...finalMapApi.ola, status: false };

        if (mapApi.google?.status) finalMapApi.google.status = true;
        if (mapApi.apple?.status) finalMapApi.apple.status = true;
        if (mapApi.ola?.status) finalMapApi.ola.status = true;
      }

      updateFields.Map_Api = [finalMapApi];
    }

    const updatedSetting = await SettingAdmin.findOneAndUpdate(
      {},
      { $set: updateFields },
      { new: true, upsert: true },
    );

    return res.status(200).json({
      message: "Admin settings updated successfully",
      settings: sanitizeCashfreeSettings(updatedSetting),
    });
  } catch (error) {
    console.error("Admin Settings Error =>", error);
    return res.status(500).json({
      message: "Error updating settings",
      error: error.message,
    });
  }
};

exports.getTax = async (req, res) => {
  try {
    const result = await Tax.find();
    return res.status(200).json({ message: "Success", result });
  } catch {
    console.error("Get User Settings Error =>", error);
    return res
      .status(500)
      .json({ message: "Error getting settings", error: error.message });
  }
};

exports.homeScreenContent = async (req, res) => {
  try {
    const homeScreenSettings =
      await SettingAdmin.findOne().select("homeScreen");
    return res.status(200).json({
      message: "Home screen settings fetched successfully.",
      homeScreen: homeScreenSettings?.homeScreen || {},
    });
  } catch (error) {
    console.log(error);
    return res.status(500).json({ message: "Server Error" });
  }
};
