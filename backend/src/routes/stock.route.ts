import { Router } from "express";
import {
  getStockBySymbol,
  getStockCandles,
  getStockOrderBook,
  getStocks,
  getStockTrades,
} from "../controller";

export const stockRouter = Router();

stockRouter.get("/", getStocks);
stockRouter.get("/:symbol", getStockBySymbol);
stockRouter.get("/:symbol/orderbook", getStockOrderBook);
stockRouter.get("/:symbol/trades", getStockTrades);
stockRouter.get("/:symbol/candles", getStockCandles);
