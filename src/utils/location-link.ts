export type MapCoordinates = { latitude: number; longitude: number };

export const OPENSTREETMAP_HOME = "https://www.openstreetmap.org/";
export const APPLE_MAPS_HOME = "https://maps.apple.com/";
export const GOOGLE_MAPS_HOME = "https://www.google.com/maps";
export const LOCATION_LINK_LABEL = "Standort auf der Karte öffnen";
export const MERCATOR_LIMIT = 85.05112878;
const decimal = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

function parseCoordinates(lat: string | null | undefined, lon: string | null | undefined): MapCoordinates | undefined {
  if (!lat || !lon || !decimal.test(lat) || !decimal.test(lon)) return undefined;
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) return { latitude, longitude };
}

function parsePair(text: string | null): MapCoordinates | undefined {
  const [lat, lon, ...rest] = text?.trim().split(/\s*[,;]\s*/) ?? [];
  return rest.length === 0 ? parseCoordinates(lat, lon) : undefined;
}

export function parseLocationInput(input: string): MapCoordinates | undefined {
  const text = input.trim();
  const coordinates = parsePair(text);
  if (coordinates) return coordinates;

  if (!/^https:\/\//i.test(text)) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.username || url.password) return undefined;
  if (url.host === "maps.apple.com") {
    return parsePair(url.searchParams.get("coordinate") ?? url.searchParams.get("ll") ??
      url.searchParams.get("center") ?? url.searchParams.get("query") ?? url.searchParams.get("q"));
  }
  if ((["www.google.com", "google.com"].includes(url.host) && /^\/maps(?:\/|$)/.test(url.pathname)) ||
      url.host === "maps.google.com") {
    const query = parsePair(url.searchParams.get("query") ?? url.searchParams.get("q"));
    if (query) return query;
    const pin = /!3d([^!]+)!4d([^!]+)/.exec(url.pathname);
    if (pin) return parseCoordinates(pin[1], pin[2]);
    const center = /\/@([^/,]+),([^/,]+),[^/]+\/?$/.exec(url.pathname);
    return center && !url.pathname.includes("/place/") ? parseCoordinates(center[1], center[2]) : undefined;
  }
  if (!["www.openstreetmap.org", "openstreetmap.org", "osm.org"].includes(url.host) ||
      url.pathname !== "/") return undefined;
  if (url.searchParams.has("mlat") || url.searchParams.has("mlon")) {
    return parseCoordinates(url.searchParams.get("mlat"), url.searchParams.get("mlon"));
  }
  const center = /^#map=\d+\/([^/]+)\/([^/]+)$/.exec(url.hash);
  return center ? parseCoordinates(center[1], center[2]) : undefined;
}

export function locationLink(
  { latitude, longitude }: MapCoordinates, provider: "google" | "apple" = "google",
): `https://${string}` {
  const pair = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  return provider === "apple"
    ? `${APPLE_MAPS_HOME}?ll=${pair}&q=Standort`
    : `${GOOGLE_MAPS_HOME}/search/?api=1&query=${pair}`;
}

export function locationPreviewUrl({ latitude, longitude }: MapCoordinates): string | undefined {
  if (Math.abs(latitude) > MERCATOR_LIMIT) return undefined;
  const halfHeight = 0.002;
  const halfWidth = 0.003 / Math.cos(latitude * Math.PI / 180);
  const left = Math.max(-180, Math.min(longitude - halfWidth, 180 - 2 * halfWidth));
  const bbox = [
    left,
    Math.max(latitude - halfHeight, -MERCATOR_LIMIT),
    left + 2 * halfWidth,
    Math.min(latitude + halfHeight, MERCATOR_LIMIT),
  ];
  const query = new URLSearchParams({ bbox: bbox.join(","), layer: "mapnik", marker: `${latitude},${longitude}` });
  return `${OPENSTREETMAP_HOME}export/embed.html?${query}`;
}
