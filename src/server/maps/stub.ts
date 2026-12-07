import type { MapProvider } from "./provider";

export const MAP_WIDTH = 1000;
export const MAP_HEIGHT = 600;
const PADDING = 40;

/** Places markers relative to each other. No tiles and no network calls. */
export function createStubMapProvider(): MapProvider {
  return {
    name: "stub",
    place(markers) {
      if (markers.length === 0) return [];
      const lats = markers.map((marker) => marker.lat);
      const lngs = markers.map((marker) => marker.lng);
      const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
      const midLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
      const squeeze = Math.cos((midLat * Math.PI) / 180);
      const spanX = Math.max((Math.max(...lngs) - Math.min(...lngs)) * squeeze, 0.01);
      const spanY = Math.max(Math.max(...lats) - Math.min(...lats), 0.01);
      const scale = Math.min((MAP_WIDTH - 2 * PADDING) / spanX, (MAP_HEIGHT - 2 * PADDING) / spanY);
      return markers.map((marker) => ({
        ...marker,
        x: MAP_WIDTH / 2 + (marker.lng - midLng) * squeeze * scale,
        y: MAP_HEIGHT / 2 - (marker.lat - midLat) * scale,
      }));
    },
  };
}