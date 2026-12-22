import { Router } from "express";
import { getMe, loginUser, logoutUser, signupUser } from "../controller";
import { authenticate } from "../middleware";

export const authRouter = Router();

authRouter.post("/signup", signupUser);

authRouter.post("/login", loginUser);

authRouter.post("/logout", logoutUser);

authRouter.get("/me", authenticate, getMe);
