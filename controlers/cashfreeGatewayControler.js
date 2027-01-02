const crypto = require("crypto");
const { SettingAdmin } = require("../modals/setting");
const { fetchCashfreeOrder, getCashfreeCredentials } = require("../utils/cashfreeService");

exports.checkConnection = async (req, res) => {
  const mode = req.query.mode === "live" ? "live" : "test";
  try {
    const settings = await SettingAdmin.findOne().lean();
    const credentials = getCashfreeCredentials(settings?.PaymentGateways, mode);
    await fetchCashfreeOrder(credentials, `probe_${crypto.randomUUID().replace(/-/g, "")}`);
    return res.json({ status: true, mode, message: `Cashfree ${mode} credentials authenticated.` });
  } catch (error) {
    if (error.response?.status === 404) {
      return res.json({ status: true, mode, message: `Cashfree ${mode} credentials authenticated.` });
    }
    const invalidCredentials = [401, 403].includes(error.response?.status);
    const message = invalidCredentials
      ? `Cashfree rejected the saved ${mode} credentials. Enter a valid App ID and Secret Key, save, then test again.`
      : /^Cashfree (test|live) credentials are not configured$/.test(error.message || "")
        ? error.message
        : "Could not reach Cashfree. Check the gateway configuration and try again.";
    return res.status(invalidCredentials ? 422 : 503).json({ status: false, mode, message });
  }
};
