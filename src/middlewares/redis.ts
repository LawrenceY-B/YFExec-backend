import { NextFunction, Request, Response } from "express";
import * as redis from "redis";

const REDIS_URI: string = process.env.REDIS_URL || "redis://localhost:6379";

const RedisClient = redis.createClient({ url: REDIS_URI });

export const initiateClient = async () => {
  try {
    RedisClient.on("error", (err) => console.log("Redis Client Error", err));
    await RedisClient.connect();

    if (RedisClient.isReady) {
      console.log("Redis Client Connected");
    }
  } catch (error: any) {
    throw new Error(error);
  }
};
export const checkCache = async (req: Request<{ firstname: string }>, res: Response, next: NextFunction) => {
  try {
    if (!RedisClient.isReady) return next();
    const { firstname } = req.params;
    const data = await RedisClient.get(firstname);
    if (!data) {
      console.log("Data not found in cache");
      next();
    } else {
      res.status(200).json({ success: true, message: "Data found in cache", data: JSON.parse(data as string) });
    }
  } catch (error) {
    next(error);
  }
};

/**
 * Best-effort cache write. Never throws or rejects: caching is optional, and an
 * unhandled rejection here would take the whole process down.
 */
export const writeData = async (key: string, data: string, option: redis.SetOptions): Promise<boolean> => {
  if (!RedisClient.isReady) return false;
  try {
    await RedisClient.set(key, data, option);
    return true;
  } catch (error) {
    console.warn("Redis write failed:", error);
    return false;
  }
};
export const retriveData = async (key: string) => {
  if (!RedisClient.isReady) {
    console.log("Redis Client is not connected.");
    return null;
  }

  const cachedData = await RedisClient.get(key);
  return cachedData;
};
