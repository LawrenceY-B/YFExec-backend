import cors from "cors";
import "dotenv/config";
import express from "express";
import mongoose from "mongoose";
import { createServer } from "http";
import { DB_Connection } from "./database/db";
import ErrorHandler from "./middlewares/ErrorHandler";

// import { initiateClient } from "./middlewares/redis";
import AuthRoutes from "./routes/auth.routes";
import CampRoutes from "./routes/camp.routes";
import FormRoutes from "./routes/forms.routes";
import { scheduleBirthdayReminders } from "./services/birthday.service";
import { setupFormBuilder } from "./services/formSetup.service";
import UserRoutes from "./routes/user.routes";

/**
 * CORS_ORIGINS: comma-separated list of allowed frontend origins,
 * e.g. "https://yfexec.example.com,http://localhost:3000".
 * If unset, every origin is allowed (with a warning) so existing deployments keep working.
 */
const corsOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
if (corsOrigins.length === 0 && process.env.NODE_ENV !== "test") {
  console.warn("CORS_ORIGINS is not set; allowing requests from any origin.");
}

export const app = express();
app.use(express.json());
// Express 5 leaves req.body undefined when there is no JSON body; keep the Express 4 behaviour.
app.use((req, _res, next) => {
  if (req.body === undefined) req.body = {};
  next();
});

app.use(
  cors({
    origin: corsOrigins.length > 0 ? corsOrigins : "*",
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
// Used by Render's health check. 200 once the server is up; `database` shows whether MongoDB is connected.
app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, database: mongoose.connection.readyState === 1 ? "connected" : "disconnected" });
});

app
  .use("/api/members", UserRoutes)
  .use("/api/camp", CampRoutes)
  .use("/api/v1/admin/auth", AuthRoutes)
  .use("/api/v1/admin/forms", FormRoutes);

app.use((req, res) => {
  const userUrl = req.url;
  res.status(404).json({ message: "Page Not Found", url: userUrl });
});
app.use(ErrorHandler);

// Only start the server when run directly (not when imported by tests).
if (require.main === module) {
  const port = process.env.PORT;
  const server = createServer(app);
  server.listen(port, async () => {
    await DB_Connection();
    // await initiateClient()
    scheduleBirthdayReminders();
    setupFormBuilder().catch((err) => console.error("Form builder setup failed:", err));
    console.log(`server is running on port ${port}`);
  });
}
