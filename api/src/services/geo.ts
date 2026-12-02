/** Geo helpers shared by tracking, ETA fallback and the mock geocoder. */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * MOCK GEOCODER (clearly simulated). A fixed gazetteer of Delhi-NCR localities stands in for a
 * maps/geocoding provider so the demo needs no API key.
 */
export const LOCALITIES: { name: string; lat: number; lng: number }[] = [
  { name: "Connaught Place, New Delhi", lat: 28.6315, lng: 77.2167 },
  { name: "Karol Bagh, New Delhi", lat: 28.6519, lng: 77.1909 },
  { name: "Lajpat Nagar, New Delhi", lat: 28.5677, lng: 77.2433 },
  { name: "Saket, New Delhi", lat: 28.5245, lng: 77.2066 },
  { name: "Dwarka Sector 10, New Delhi", lat: 28.5815, lng: 77.0590 },
  { name: "Rohini Sector 7, Delhi", lat: 28.7158, lng: 77.1160 },
  { name: "Mayur Vihar Phase 1, Delhi", lat: 28.6045, lng: 77.2950 },
  { name: "Vasant Kunj, New Delhi", lat: 28.5200, lng: 77.1580 },
  { name: "Cyber City, Gurugram", lat: 28.4950, lng: 77.0890 },
  { name: "Sohna Road, Gurugram", lat: 28.4120, lng: 77.0450 },
  { name: "DLF Phase 4, Gurugram", lat: 28.4670, lng: 77.0830 },
  { name: "Sector 18, Noida", lat: 28.5700, lng: 77.3250 },
  { name: "Sector 62, Noida", lat: 28.6270, lng: 77.3650 },
  { name: "Indirapuram, Ghaziabad", lat: 28.6410, lng: 77.3700 },
  { name: "Greater Kailash II, New Delhi", lat: 28.5310, lng: 77.2440 },
  { name: "Pitampura, Delhi", lat: 28.6980, lng: 77.1380 },
  { name: "Janakpuri, New Delhi", lat: 28.6219, lng: 77.0878 },
  { name: "Faridabad Sector 15", lat: 28.3950, lng: 77.3200 },
];

export function geocode(q: string) {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  return LOCALITIES.filter((l) => l.name.toLowerCase().includes(s)).slice(0, 8);
}
