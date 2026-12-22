import z from "zod";
import { email } from "./email.schema";

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Password is required"),
});
