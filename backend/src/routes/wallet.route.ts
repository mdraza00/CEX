import { Router } from "express";
import { getMyWallet, depositInWallet } from "../controller";
import { authenticate } from "../middleware";

export const walletRouter = Router();

walletRouter.get("/", authenticate, getMyWallet);
walletRouter.post("/", authenticate, depositInWallet);
