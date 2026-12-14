import cors from "cors";
import express from "express";
import { connectDB } from "./db.js";
import { HttpError } from "./helpers.js";
import routes from "./routes/index.js";

const app = express();
const origins = (process.env.CLIENT_ORIGINS || "http://localhost:5173").split(",").map((s) => s.trim());

app.use(cors({ origin: origins, maxAge: 86400 }));
app.use(express.json({ limit: "1.5mb" }));

app.get("/", (_req, res) => res.send("KothaBarta API running"));

app.use("/api", async (_req, _res, next) => {
    try {
        await connectDB();
        next();
    } catch (err) {
        next(err);
    }
});
app.use("/api", routes);

app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    // client-e code translate hoy
    let message = "server_error";
    if (err instanceof HttpError) message = err.message;
    else if (status === 413) message = "image_too_big";
    res.status(status).json({ message });
});

export default app;
