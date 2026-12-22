import "dotenv/config";
import { env } from "./src/env";
import express from "express";
import cookieParser from "cookie-parser";
import { authRouter } from "./src/routes/auth.route";

const app = express();
const PORT = env.PORT;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use("/api/auth", authRouter);


app.listen(PORT, () => {
  console.log(`dYs? Server is running on port ${PORT}`);
});
