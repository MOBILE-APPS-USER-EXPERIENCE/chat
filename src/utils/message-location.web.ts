export function getMessageCoordinates(): Promise<GeolocationCoordinates> {
  if (!navigator.geolocation || !window.isSecureContext) {
    throw new Error("Standortzugriff benötigt einen unterstützten Browser und HTTPS.");
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(coords),
      (error) => reject(new Error(error.code === error.PERMISSION_DENIED
        ? "Bitte erlaube den Standortzugriff im Browser."
        : "Der aktuelle Standort konnte nicht ermittelt werden.")),
      { timeout: 20_000 },
    );
  });
}
