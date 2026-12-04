export interface PositionEvent {
  vehicleId: string;
  lat: number;
  lng: number;
  speed: number | null;
  heading: number | null;
  recordedAt: string;
  source: "TRACKER" | "DRIVER_PHONE";
}

export type Publisher = (companyId: string, positions: PositionEvent[]) => void;

// globalThis bridges the custom server and Next's separately bundled route handlers (same process).
const bridge = globalThis as unknown as { positionPublisher?: Publisher };

export function setPublisher(publisher: Publisher | undefined): void {
  bridge.positionPublisher = publisher;
}

export function publishPositions(companyId: string, positions: PositionEvent[]): void {
  if (positions.length > 0) bridge.positionPublisher?.(companyId, positions);
}