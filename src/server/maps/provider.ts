import { createStubMapProvider } from "./stub";

export interface MapMarker {
  id: string;
  label: string;
  lat: number;
  lng: number;
}

export interface PlacedMarker extends MapMarker {
  x: number;
  y: number;
}

export interface MapProvider {
  readonly name: "stub" | "live";
  place(markers: readonly MapMarker[]): PlacedMarker[];
}

/** MAP_PROVIDER = "stub" (default). "live" waits for provider documentation. */
export function createMapProvider(mode: string | undefined = process.env.MAP_PROVIDER): MapProvider {
  if (mode === undefined || mode === "" || mode === "stub") return createStubMapProvider();
  throw new Error(`MAP_PROVIDER "${mode}" is not implemented`);
}