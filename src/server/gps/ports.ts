import type { GpsPointSource } from "@prisma/client";
import type { GuardDeps } from "@/server/auth/guards";
import type { AuditRepo } from "@/server/ports";
import type { PositionEvent } from "@/server/realtime/bus";
import type { RateLimiter } from "./rate-limit";

export interface NewPoint {
  integrationId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  deviceId: string;
  lat: number;
  lng: number;
  speed: number | null;
  heading: number | null;
  recordedAt: Date;
  source: GpsPointSource;
}

export interface KeyRecord {
  id: string;
  name: string;
  apiKeyPrefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export interface NewKey {
  name: string;
  apiKeyHash: string;
  apiKeyPrefix: string;
}

export interface GpsStatus {
  vehiclesWithDevice: number;
  vehiclesReporting: number;
  lastPointAt: Date | null;
}

export interface VehiclePosition {
  vehicleId: string;
  plate: string;
  deviceId: string | null;
  position: {
    lat: number;
    lng: number;
    speed: number | null;
    heading: number | null;
    recordedAt: Date;
    source: GpsPointSource;
  } | null;
}

export interface GpsRepo {
  /** The only lookup without a companyId: the key is what identifies the company. */
  findActiveKeyByHash(apiKeyHash: string): Promise<{ id: string; companyId: string } | null>;
  touchKey(companyId: string, id: string, at: Date): Promise<void>;
  activeKey(companyId: string): Promise<KeyRecord | null>;
  /** Null when an active key already exists. */
  createKey(companyId: string, key: NewKey): Promise<KeyRecord | null>;
  /** Revokes the active key and creates the new one atomically; null when there is nothing to rotate. */
  rotateKey(companyId: string, key: NewKey, now: Date): Promise<KeyRecord | null>;
  revokeKeys(companyId: string, now: Date): Promise<number>;
  vehiclesByDevice(companyId: string, deviceIds: string[]): Promise<Array<{ vehicleId: string; deviceId: string }>>;
  recordedTimes(companyId: string, deviceId: string, from: Date, to: Date): Promise<Date[]>;
  insertPoints(companyId: string, points: NewPoint[]): Promise<number>;
  latestPositions(companyId: string): Promise<VehiclePosition[]>;
  setDevice(companyId: string, vehicleId: string, deviceId: string | null): Promise<"OK" | "NOT_FOUND" | "TAKEN">;
  status(companyId: string): Promise<GpsStatus>;
}

export interface GpsDeps extends GuardDeps {
  readonly repo: GpsRepo;
  readonly limiter: RateLimiter;
  readonly audit: AuditRepo;
  readonly appUrl: string;
  readonly now: () => Date;
  hasGps(companyId: string): Promise<boolean>;
  publish(companyId: string, positions: PositionEvent[]): void;
}