import { Router } from "express";
import { createOrder } from "../controller";
import { authenticate } from "../middleware";

export const orderRouter = Router();

orderRouter.post("/", authenticate, createOrder);
