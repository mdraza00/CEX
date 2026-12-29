import { Router } from "express";
import { cancelOrder, createOrder } from "../controller";
import { authenticate } from "../middleware";

export const orderRouter = Router();

orderRouter.post("/", authenticate, createOrder);
orderRouter.delete("/:id", authenticate, cancelOrder);
