// Builds the Express app (middleware + routes) WITHOUT starting a server.
// Keeping this separate from server.js lets tests import the app directly.
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const pinoHttp = require("pino-http");
const config = require("./config");
const logger = require("./utils/logger");
const db = require("./db/pool");
const { notFoundRoute, errorHandler } = require("./middleware/errorHandler");
const { apiLimiter } = require("./middleware/rateLimit");

function createApp() {
  const app = express();

  app.disable("x-powered-by"); // don't advertise "Express" to attackers
  app.use(helmet()); // secure HTTP headers
  app.use(cors({ origin: config.corsOrigin })); // only our frontend may call the API from a browser
  // One structured log line per request (method, url, status, time). Headers are left
  // out to keep logs short; secrets in headers are redacted anyway (see logger.js).
  app.use(
    pinoHttp({
      logger,
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    })
  );
  // Webhooks first: they need the RAW body for signature checks, and no per-IP limit.
  app.use("/api/webhooks", require("./routes/webhooks"));

  app.use(express.json({ limit: "100kb" })); // parse JSON bodies; cap size
  app.use("/api", apiLimiter); // per-IP request cap for the whole API

  // Health check: used by load balancers / Docker (stage 4) to see if this server is alive.
  app.get("/api/health", async (req, res) => {
    await db.query("SELECT 1");
    res.json({ status: "ok" });
  });

  app.use("/api/auth", require("./routes/auth"));
  app.get("/api/cities", require("./controllers/catalogController").listCities);
  app.use("/api/movies", require("./routes/movies"));
  app.use("/api/shows", require("./routes/shows"));
  app.use("/api/bookings", require("./routes/bookings"));
  app.use("/api/payments", require("./routes/payments"));

  // Dev-only test page for the Razorpay checkout popup (never served in production).
  // Helmet's strict Content-Security-Policy would block Razorpay's checkout script and
  // iframe, so it is removed for these two files only.
  if (config.env !== "production") {
    app.use(
      "/dev",
      (req, res, next) => {
        res.removeHeader("Content-Security-Policy");
        res.removeHeader("Cross-Origin-Opener-Policy");
        next();
      },
      express.static(require("path").join(__dirname, "../dev"), { index: "checkout.html" })
    );
  }

  app.use(notFoundRoute);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
