import { ERROR_CODES, type Diet, type ErrorCode, type VegType } from "./constants.js";
import { AppError } from "./errors.js";

export interface DishSafetyFields {
  name?: string | null;
  veg_type?: VegType | string | null;
  jain_friendly?: boolean | null;
  allergens?: string[] | null;
}

export interface UserSafetyProfile {
  diet: Diet | string;
  allergens?: string[] | null;
}

export interface SafetyViolation {
  code: ErrorCode;
  message: string;
}

export function findAllergenConflicts(
  dish: DishSafetyFields,
  userAllergens: string[] | null | undefined,
): string[] {
  if (!userAllergens?.length || !dish.allergens?.length) return [];
  const blocked = new Set(userAllergens.map((a) => a.toLowerCase()));
  return dish.allergens.filter((a) => blocked.has(a.toLowerCase()));
}

export function isDishAllowedForDiet(
  dish: DishSafetyFields,
  diet: Diet | string,
): boolean {
  const vegType = dish.veg_type;
  switch (diet) {
    case "veg":
      return vegType === "veg";
    case "jain":
      return vegType === "veg" && dish.jain_friendly === true;
    case "eggetarian":
      return vegType === "veg" || vegType === "egg";
    case "nonveg":
      return true;
    default:
      return false;
  }
}

export function checkDishAllowed(
  dish: DishSafetyFields,
  user: UserSafetyProfile,
): SafetyViolation | null {
  const conflicts = findAllergenConflicts(dish, user.allergens);
  if (conflicts.length > 0) {
    return {
      code: ERROR_CODES.ALLERGEN_BLOCKED,
      message: `${dish.name ?? "This dish"} contains ${conflicts.join(", ")}, which conflicts with your allergen profile.`,
    };
  }
  if (!isDishAllowedForDiet(dish, user.diet)) {
    const label = user.diet === "jain" ? "Jain (veg and jain-friendly)" : user.diet;
    return {
      code: ERROR_CODES.DIET_BLOCKED,
      message: `${dish.name ?? "This dish"} does not match your ${label} diet.`,
    };
  }
  return null;
}

export function assertRestaurantOpen(restaurant: {
  name?: string | null;
  is_open?: boolean | null;
}): void {
  if (!restaurant.is_open) {
    throw new AppError(
      400,
      ERROR_CODES.RESTAURANT_CLOSED,
      `${restaurant.name ?? "This restaurant"} is currently closed.`,
    );
  }
}

export function assertDishAllowedForCart(
  dish: DishSafetyFields,
  restaurant: { name?: string | null; is_open?: boolean | null },
  user: UserSafetyProfile,
): void {
  assertRestaurantOpen(restaurant);
  const violation = checkDishAllowed(dish, user);
  if (violation) {
    throw new AppError(400, violation.code, violation.message);
  }
}
