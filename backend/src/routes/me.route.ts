import { Router } from "express";
import { getMyOrders, getMyTrades } from "../controller";
import { authenticate } from "../middleware";

export const meRouter = Router();

meRouter.get("/orders", authenticate, getMyOrders);
meRouter.get("/trades", authenticate, getMyTrades);
