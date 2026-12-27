import { readFile } from "node:fs/promises";
import mongoose from "mongoose";
import { Restaurant, Dish } from "./models.js";

const load = async (file: string) => {
  const rows = JSON.parse(await readFile(`data/${file}`, "utf8"));
  return rows.map(({ id, ...rest }: { id: string }) => ({ _id: id, ...rest }));
};

await mongoose.connect(process.env.MONGODB_URI!);
await Restaurant.deleteMany({});
await Dish.deleteMany({});
await Restaurant.insertMany(await load("restaurants.json"));
await Dish.insertMany(await load("dishes.json"));
console.log(await Restaurant.countDocuments(), "restaurants,", await Dish.countDocuments(), "dishes");
await mongoose.disconnect();
