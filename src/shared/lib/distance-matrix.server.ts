// src/shared/lib/distance-matrix.server.ts
// One Google Distance Matrix request for a single origin > destination pair, with a timeout.
// Callers own the key, the anchor time and what each failure means for them.

import "server-only";

/** A hung call must not block a booking render or request; Google normally answers in <1s. */
const DISTANCE_MATRIX_TIMEOUT_MS = 8000;

/** What one lookup asks for. */
export interface DistanceMatrixQuery {
  origin: string;
  destination: string;
  apiKey: string;
  /** Travel mode; left off the request (Google's default, driving) when omitted. */
  mode?: "transit" | "driving" | "walking" | "bicycling";
  /** Anchor time; omit for a time-independent route. */
  time?: { param: "arrival_time" | "departure_time"; epochSeconds: number };
  /** Traffic model, only meaningful for driving with a departure_time. */
  trafficModel?: "best_guess";
  units?: "metric";
}

/** The outcome of one lookup; never throws. */
export type DistanceMatrixLeg =
  | {
      kind: "ok";
      durationSeconds: number;
      /** Traffic-aware prediction, present for driving with a near-enough departure_time. */
      trafficSeconds: number | null;
      distanceMeters: number | null;
    }
  /** Non-2xx HTTP response. */
  | { kind: "http_error"; httpStatus: number }
  /** Google answered, but the request as a whole failed (REQUEST_DENIED, OVER_QUERY_LIMIT...). */
  | { kind: "api_error"; apiStatus: string }
  /** The pair itself failed: ZERO_RESULTS, NOT_FOUND, or "missing" when there was no element. */
  | { kind: "element_error"; elementStatus: string }
  /** Network failure, timeout or unreadable body. */
  | { kind: "failed"; error: unknown };

interface DistanceMatrixResponse {
  status: string;
  rows?: {
    elements?: {
      status: string;
      duration?: { value: number };
      duration_in_traffic?: { value: number };
      distance?: { value: number };
    }[];
  }[];
}

/**
 * Runs one Distance Matrix lookup and reads its first element.
 * @param query - Pair, key, mode and anchor.
 * @returns The leg's durations and distance, or why there are none.
 */
export async function distanceMatrixLeg(query: DistanceMatrixQuery): Promise<DistanceMatrixLeg> {
  const url = new URL("https://maps.googleapis.com/maps/api/distancematrix/json");
  url.searchParams.set("origins", query.origin);
  url.searchParams.set("destinations", query.destination);
  if (query.mode) url.searchParams.set("mode", query.mode);
  if (query.units) url.searchParams.set("units", query.units);
  if (query.time) {
    url.searchParams.set(query.time.param, Math.floor(query.time.epochSeconds).toString());
  }
  if (query.trafficModel) url.searchParams.set("traffic_model", query.trafficModel);
  url.searchParams.set("key", query.apiKey);

  try {
    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(DISTANCE_MATRIX_TIMEOUT_MS),
    });
    if (!res.ok) return { kind: "http_error", httpStatus: res.status };
    const data = (await res.json()) as DistanceMatrixResponse;
    if (data.status !== "OK") return { kind: "api_error", apiStatus: data.status };
    const element = data.rows?.[0]?.elements?.[0];
    if (!element || element.status !== "OK" || typeof element.duration?.value !== "number") {
      return { kind: "element_error", elementStatus: element?.status ?? "missing" };
    }
    return {
      kind: "ok",
      durationSeconds: element.duration.value,
      trafficSeconds: element.duration_in_traffic?.value ?? null,
      distanceMeters: element.distance?.value ?? null,
    };
  } catch (error) {
    return { kind: "failed", error };
  }
}
