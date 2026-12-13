const express = require("express");
const router = express.Router();

const lightningLogic = require("logic/lightning.js");
const validator = require("utils/validator.js");
const safeHandler = require("utils/safeHandler");
const { createRouting } = require("logic/routing.js");
const { PERIODS } = require("utils/routing.js");
const { ValidationError } = require("models/errors.js");

router.post(
  "/addInvoice",
  safeHandler(async (req, res, next) => {
    const amt = req.body.amt; // Denominated in Satoshi
    const memo = req.body.memo || "";

    try {
      validator.isPositiveIntegerOrZero(amt);
      validator.isValidMemoLength(memo);
    } catch (error) {
      return next(error);
    }

    return await lightningLogic
      .addInvoice(amt, memo)
      .then(invoice => res.json(invoice));
  })
);

// The Routing view: forwards and fees over a period (24h, 7d, 30d, 1y),
// bucketed in the viewer's time zone (tz: minutes, as the browser's
// getTimezoneOffset gives it), with one page of the forwards.
const routing = createRouting();
router.get(
  "/routing",
  safeHandler(async (req, res) => {
    const period = String(req.query.period || "30d");
    const tz = Number(req.query.tz || 0);
    const offset = Number(req.query.offset || 0);
    const limit = req.query.limit === undefined ? 25 : Number(req.query.limit);
    if (!PERIODS[period]) {
      throw new ValidationError("Unknown period", 400);
    }
    if (!Number.isInteger(tz) || tz < -840 || tz > 840) {
      throw new ValidationError("Bad time zone offset", 400);
    }
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 0 || limit > 100) {
      throw new ValidationError("Bad page", 400);
    }
    res.json(await routing.get({ period, tzOffset: tz, offset, limit }));
  })
);

router.get(
  "/forwardingEvents",
  safeHandler((req, res, next) => {
    const startTime = req.query.startTime;
    const endTime = req.query.endTime;
    const indexOffset = req.query.indexOffset;

    try {
      if (startTime) {
        validator.isPositiveIntegerOrZero(startTime);
      }
      if (endTime) {
        validator.isPositiveIntegerOrZero(endTime);
      }
      if (indexOffset) {
        validator.isPositiveIntegerOrZero(indexOffset);
      }
    } catch (error) {
      return next(error);
    }

    return lightningLogic
      .getForwardingEvents(startTime, endTime, indexOffset)
      .then(events => res.json(events));
  })
);

router.get(
  "/invoice",
  safeHandler((req, res, next) => {
    const paymentRequest = req.query.paymentRequest;

    try {
      validator.isAlphanumeric(paymentRequest);
    } catch (error) {
      return next(error);
    }

    return lightningLogic
      .decodePaymentRequest(paymentRequest)
      .then(invoice => res.json(invoice));
  })
);

router.get(
  "/invoices",
  safeHandler((req, res) =>
    lightningLogic.getInvoices().then(invoices => res.json(invoices))
  )
);

router.post(
  "/payInvoice",
  safeHandler(async (req, res, next) => {
    const paymentRequest = req.body.paymentRequest;
    const amt = req.body.amt;

    try {
      validator.isAlphanumeric(paymentRequest);

      if (amt) {
        validator.isPositiveIntegerOrZero(amt);
      }
    } catch (error) {
      return next(error);
    }

    return await lightningLogic
      .payInvoice(paymentRequest, amt)
      .then(invoice => res.json(invoice));
  })
);

router.get(
  "/payments",
  safeHandler((req, res) =>
    lightningLogic.getPayments().then(payments => res.json(payments))
  )
);

module.exports = router;
