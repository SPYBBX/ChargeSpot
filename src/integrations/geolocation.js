// Riyadh districts the driver can pick as "my location" in the search (simulated geolocation).
const RIYADH_DISTRICTS = {
  "Al Olaya": [24.6908, 46.6855],
  "King Abdullah Financial District": [24.7620, 46.6400],
  "Al Malqa": [24.8105, 46.6123],
  "Al Yasmin": [24.8263, 46.6400],
  "Al Narjis": [24.8500, 46.6700],
  "Hittin": [24.7650, 46.6000],
  "Al Nakheel": [24.7400, 46.6350],
  "Al Wurud": [24.7230, 46.6650],
  "Al Sulimaniyah": [24.7040, 46.7000],
  "Al Murabba": [24.6500, 46.7100],
  "Al Malaz": [24.6610, 46.7310],
  "Al Rawdah": [24.7350, 46.7700],
};

export const DEFAULT_DISTRICT = "Al Olaya";
export const DISTRICTS = Object.keys(RIYADH_DISTRICTS);

/** [latitude, longitude] of a district, or null when the name is unknown. */
export function locate(district) {
  return Object.hasOwn(RIYADH_DISTRICTS, district) ? RIYADH_DISTRICTS[district] : null;
}

/** Straight-line distance between two points in km. */
export function haversineKm(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lng2 - lng1) * rad / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}
