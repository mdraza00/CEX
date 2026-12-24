import type { Request, Response } from "express";
import { Stock } from "../prisma/db";

export async function getStocks(req: Request, res: Response) {
  try {
    const stocks = await Stock.where({}).all();
    return res
      .status(200)
      .json({ message: "stocks found successfully", stocks });
  } catch (err) {
    return res.status(500).json({ message: "Something went wrong" });
  }
}
