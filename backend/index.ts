import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { env } from "./src/env";
import {
  authRouter,
  meRouter,
  orderRouter,
  stockRouter,
  walletRouter,
} from "./src/routes";

const app = express();
const PORT = env.PORT;

app.use(
  cors({
    origin: process.env.FRONTEND_URL!.split(",").map((o) => o.trim()),
    methods: "*",
    credentials: true,
  }),
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use("/api/auth", authRouter);
app.use("/api/stocks", stockRouter);
app.use("/api/wallet", walletRouter);
app.use("/api/orders", orderRouter);
app.use("/api/me", meRouter);

app.listen(PORT, () => {
  console.log(`🚀🚀 Server is running on port ${PORT} 🚀🚀`);
});
