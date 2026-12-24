import { Router } from "express";
import { getStocks } from "../controller";

export const stockRouter = Router();

stockRouter.get("/", getStocks);
