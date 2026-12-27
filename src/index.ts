import mongoose from "mongoose";
import { createApp } from "./app.js";

const mongoUri = process.env.MONGODB_URI;
if (!mongoUri) {
  console.error("Missing MONGODB_URI environment variable.");
  process.exit(1);
}

await mongoose.connect(mongoUri);

const app = createApp();
const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Listening on ${port}`));
