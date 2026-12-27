import { DELIVERY_SPEED_KMH } from "./constants.js";

export interface Coords {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_KM = 6371;

const toRadians = (deg: number) => (deg * Math.PI) / 180;

export function haversineKm(from: Coords, to: Coords): number {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.lat)) *
      Math.cos(toRadians(to.lat)) *
      Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calcEtaMinutes(prepMinutes: number, distanceKm: number): number {
  const travelMinutes = (distanceKm / DELIVERY_SPEED_KMH) * 60;
  return Math.round(prepMinutes + travelMinutes);
}

export function averageCoords(points: Coords[]): Coords | null {
  if (points.length === 0) return null;
  let latSum = 0;
  let lngSum = 0;
  for (const p of points) {
    latSum += p.lat;
    lngSum += p.lng;
  }
  return { lat: latSum / points.length, lng: lngSum / points.length };
}

export function resolveOrigin(
  userAddress: Partial<Coords> | null | undefined,
  cityRestaurants: Coords[],
): Coords | null {
  if (
    userAddress &&
    typeof userAddress.lat === "number" &&
    typeof userAddress.lng === "number"
  ) {
    return { lat: userAddress.lat, lng: userAddress.lng };
  }
  return averageCoords(cityRestaurants);
}
