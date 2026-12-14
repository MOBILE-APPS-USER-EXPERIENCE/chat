import { locationLink, locationPreviewUrl, parseLocationInput } from "./location-link";

it("round-trips an arbitrary point through the location message link", () => {
  const coordinates = parseLocationInput("-33.85678, 151.21530");
  expect(coordinates).toEqual({ latitude: -33.85678, longitude: 151.2153 });
  expect(parseLocationInput(locationLink(coordinates!))).toEqual(coordinates);
  expect(parseLocationInput(locationLink(coordinates!, "apple"))).toEqual(coordinates);
});

it("keeps a Google Maps place pin even when the map viewport centers elsewhere", () => {
  const url = "https://www.google.com/maps/place/Example/@51,12,16z/data=!3m1!4b1!4m6!3d52.52!4d13.405";
  expect(parseLocationInput(url)).toEqual({ latitude: 52.52, longitude: 13.405 });
});

it("accepts OpenStreetMap view links and prefers an explicit marker over the view center", () => {
  const url = "https://www.openstreetmap.org/?mlat=48.2&mlon=16.37#map=17/52.52/13.405";
  expect(parseLocationInput(url)).toEqual({ latitude: 48.2, longitude: 16.37 });
  expect(parseLocationInput("https://www.openstreetmap.org/#map=17/52.52/13.405"))
    .toEqual({ latitude: 52.52, longitude: 13.405 });
});

it.each(["90.1, 0", "0, -180.1", "1,", "https://example.com/#map=17/1/2",
  "https://www.openstreetmap.org/?mlat=&mlon=2#map=17/1/2"])("rejects invalid location %s", (text) => {
  expect(parseLocationInput(text)).toBeUndefined();
});

it("keeps the preview inside the map bounds near the date line", () => {
  const url = new URL(locationPreviewUrl({ latitude: 37, longitude: -180 })!);
  const [west, south, east, north] = url.searchParams.get("bbox")!.split(",").map(Number);
  expect(west).toBe(-180);
  expect(east).toBeGreaterThan(west);
  expect(south).toBeLessThan(37);
  expect(north).toBeGreaterThan(37);
  expect(url.searchParams.get("marker")).toBe("37,-180");
});
