export interface UserAddress {
  line: string;
  lat: number;
  lng: number;
}

export interface UserProfile {
  id: string;
  email: string | null;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  city: string;
  address: UserAddress | null;
  budget: number | null;
}

export interface CartItem {
  dishId: string;
  name: string;
  price: number;
  qty: number;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  is_open: boolean | null;
  items: CartItem[];
  total: number;
  eta_minutes: number | null;
}

export interface PendingPreview {
  needs_high_value_approval: boolean;
  confirmation_id: string | null;
  expires_at: string | null;
  summary: {
    restaurant_id: string;
    restaurant_name: string;
    items: CartItem[];
    total: number;
    eta_minutes: number;
  };
  warnings: string[];
}

export interface OrderView {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  total: number;
  eta_minutes: number;
  status: string;
  history: { status: string; at: string }[];
  created_at: string;
}

export interface ToolTraceEntry {
  name: string;
  args: Record<string, unknown>;
  duration_ms: number;
  ok: boolean;
  error_code?: string;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  eta_minutes: number;
  safe_dish_count: number;
  min_price: number;
}

export interface DishView {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = body?.error;
    throw new ApiError(res.status, err?.code ?? "REQUEST_FAILED", err?.message ?? res.statusText);
  }
  return body as T;
}
