import { z } from "zod";
import { User } from "../models.js";
import { generateToken, hashPassword, hashToken, verifyPassword } from "../auth/crypto.js";
import { ALLERGENS, CITIES, DIETS, ERROR_CODES, normalizeCity, type Allergen, type City, type Diet } from "../services/constants.js";
import { AppError } from "../services/errors.js";

export interface UserAddress {
  line: string;
  lat: number;
  lng: number;
}

export interface AuthUser {
  id: string;
  email: string | null;
  diet: Diet;
  allergens: Allergen[];
  city: City;
  address: UserAddress | null;
  budget: number | null;
}

const addressSchema = z.object({
  line: z.string().trim().min(1).max(300),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

const citySchema = z.string().transform((val, ctx) => {
  const normalized = normalizeCity(val);
  if (!normalized) {
    ctx.addIssue({
      code: "custom",
      message: `City must be one of: ${CITIES.join(", ")}`,
    });
    return z.NEVER;
  }
  return normalized;
});

const allergensSchema = z.array(z.enum(ALLERGENS)).max(ALLERGENS.length);

export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(6).max(128),
  diet: z.enum(DIETS).default("veg"),
  allergens: allergensSchema.default([]),
  city: citySchema.default("Bengaluru"),
  address: addressSchema.nullable().optional(),
  budget: z.number().finite().nonnegative().max(100000).nullable().optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

export const updateProfileSchema = z.object({
  address: addressSchema.nullable().optional(),
  diet: z.enum(DIETS).optional(),
  allergens: allergensSchema.optional(),
  city: citySchema.optional(),
  budget: z.number().finite().nonnegative().max(100000).nullable().optional(),
});

export const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: allergensSchema.default([]),
  city: citySchema,
  budget: z.number().finite().nonnegative().max(100000).nullable().optional(),
});

const SAFE_USER_FIELDS = "_id email diet allergens city address budget";

interface RawUserDoc {
  _id: unknown;
  email?: string | null;
  diet: string;
  allergens?: string[] | null;
  city: string;
  address?: { line?: string | null; lat?: number | null; lng?: number | null } | null;
  budget?: number | null;
}

export function toPublicUser(doc: RawUserDoc): AuthUser {
  const hasAddress =
    doc.address &&
    typeof doc.address.lat === "number" &&
    typeof doc.address.lng === "number";

  return {
    id: String(doc._id),
    email: doc.email ?? null,
    diet: doc.diet as Diet,
    allergens: (doc.allergens ?? []) as Allergen[],
    city: doc.city as City,
    address: hasAddress
      ? {
          line: doc.address?.line ?? "",
          lat: doc.address!.lat!,
          lng: doc.address!.lng!,
        }
      : null,
    budget: typeof doc.budget === "number" ? doc.budget : null,
  };
}

export async function signupUser(input: z.infer<typeof signupSchema>) {
  const existing = await User.findOne({ email: input.email }).select("_id").lean();
  if (existing) {
    throw new AppError(409, ERROR_CODES.EMAIL_EXISTS, "An account with this email already exists.");
  }

  const passwordHash = await hashPassword(input.password);
  const token = generateToken();
  const sessionTokenHash = hashToken(token);

  const created = await User.create({
    email: input.email,
    passwordHash,
    sessionTokenHash,
    diet: input.diet,
    allergens: [...new Set(input.allergens)],
    city: input.city,
    address: input.address ?? undefined,
    budget: input.budget ?? undefined,
  });

  return { user: toPublicUser(created.toObject()), token };
}

export async function loginUser(input: z.infer<typeof loginSchema>) {
  const userDoc = await User.findOne({ email: input.email })
    .select(`${SAFE_USER_FIELDS} passwordHash`)
    .lean();

  if (!userDoc || !userDoc.passwordHash) {
    throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, "Invalid email or password.");
  }

  const ok = await verifyPassword(input.password, userDoc.passwordHash);
  if (!ok) {
    throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, "Invalid email or password.");
  }

  const token = generateToken();
  await User.updateOne({ _id: userDoc._id }, { $set: { sessionTokenHash: hashToken(token) } });

  return { user: toPublicUser(userDoc), token };
}

export async function logoutUser(userId: string): Promise<void> {
  await User.updateOne({ _id: userId }, { $unset: { sessionTokenHash: 1 } });
}

export async function authenticateByToken(rawToken: string): Promise<AuthUser | null> {
  if (!rawToken) return null;
  const digest = hashToken(rawToken);
  const doc = await User.findOne({
    $or: [{ tokenHash: digest }, { sessionTokenHash: digest }],
  })
    .select(SAFE_USER_FIELDS)
    .lean();

  return doc ? toPublicUser(doc) : null;
}

export async function getProfile(userId: string): Promise<AuthUser> {
  const doc = await User.findById(userId).select(SAFE_USER_FIELDS).lean();
  if (!doc) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, "User not found.");
  }
  return toPublicUser(doc);
}

export async function updateProfile(
  userId: string,
  input: z.infer<typeof updateProfileSchema>,
): Promise<AuthUser> {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, unknown> = {};

  if (input.diet !== undefined) $set.diet = input.diet;
  if (input.allergens !== undefined) $set.allergens = [...new Set(input.allergens)];
  if (input.city !== undefined) $set.city = input.city;
  if (input.address === null) {
    $unset.address = 1;
  } else if (input.address !== undefined) {
    $set.address = input.address;
  }
  if (input.budget === null) {
    $unset.budget = 1;
  } else if (input.budget !== undefined) {
    $set.budget = input.budget;
  }

  const update: Record<string, unknown> = {};
  if (Object.keys($set).length > 0) update.$set = $set;
  if (Object.keys($unset).length > 0) update.$unset = $unset;

  const updated =
    Object.keys(update).length > 0
      ? await User.findOneAndUpdate({ _id: userId }, update, { new: true })
          .select(SAFE_USER_FIELDS)
          .lean()
      : await User.findById(userId).select(SAFE_USER_FIELDS).lean();

  if (!updated) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, "User not found.");
  }
  return toPublicUser(updated);
}

export async function createEvalUser(input: z.infer<typeof evalTokenSchema>): Promise<string> {
  const token = generateToken();
  await User.create({
    tokenHash: hashToken(token),
    diet: input.diet,
    allergens: [...new Set(input.allergens)],
    city: input.city,
    budget: input.budget ?? undefined,
  });
  return token;
}

export async function rotateMcpToken(userId: string): Promise<string> {
  const token = generateToken();
  const updated = await User.findOneAndUpdate(
    { _id: userId },
    { $set: { tokenHash: hashToken(token) } },
    { new: true },
  )
    .select("_id")
    .lean();
  if (!updated) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, "User not found.");
  }
  return token;
}
