export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;
export type City = (typeof CITIES)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const MAX_SEARCH_RESULTS = 10;
export const DELIVERY_SPEED_KMH = 20;

export const ERROR_CODES = {
  ALLERGEN_BLOCKED: "ALLERGEN_BLOCKED",
  DIET_BLOCKED: "DIET_BLOCKED",
  RESTAURANT_CLOSED: "RESTAURANT_CLOSED",
  DIFFERENT_RESTAURANT: "DIFFERENT_RESTAURANT",
  UNAUTHORIZED: "UNAUTHORIZED",
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  EMAIL_EXISTS: "EMAIL_EXISTS",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  DISH_NOT_FOUND: "DISH_NOT_FOUND",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export function normalizeCity(input: string): City | null {
  const lower = input.trim().toLowerCase();
  return CITIES.find((c) => c.toLowerCase() === lower) ?? null;
}
