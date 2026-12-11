import type { StockMovementType } from "@prisma/client";
import type { CurrencyCode } from "@/lib/money";
import type { DeleteResult, DomainDeps, ListQuery, Page } from "@/server/domain/ports";

export const MAX_QUANTITY = 1_000_000_000;

export interface ItemInput {
  sku: string;
  name: string;
  unit: string;
  minQuantity: number;
  unitCostMinor: bigint;
  currency: CurrencyCode;
  location: string | null;
  isActive: boolean;
}

export interface ItemRecord extends ItemInput {
  id: string;
  quantityOnHand: number;
}

export interface MovementRecord {
  id: string;
  itemId: string;
  type: StockMovementType;
  /** Signed: IN positive, OUT negative, ADJUSTMENT either. */
  quantityDelta: number;
  unitCostMinor: bigint | null;
  currency: CurrencyCode | null;
  vehicleId: string | null;
  note: string | null;
  occurredAt: Date;
}

export type NewMovement = Omit<MovementRecord, "id">;

export type ApplyResult =
  | { status: "ok"; item: ItemRecord; movement: MovementRecord }
  | { status: "not_found" }
  | { status: "insufficient"; onHand: number }
  | { status: "too_large"; onHand: number };

export interface ItemListQuery extends ListQuery {
  lowOnly: boolean;
}

/** Every method takes companyId first and only touches that company's rows. */
export interface InventoryRepo {
  list(companyId: string, query: ItemListQuery): Promise<Page<ItemRecord>>;
  findById(companyId: string, id: string): Promise<ItemRecord | null>;
  create(companyId: string, input: ItemInput): Promise<ItemRecord>;
  update(companyId: string, id: string, patch: Partial<ItemInput>): Promise<ItemRecord | null>;
  /** "in_use" once the item has movements; archive it instead. */
  delete(companyId: string, id: string): Promise<DeleteResult>;
  /** Newest first. */
  movements(companyId: string, itemId: string, limit: number): Promise<MovementRecord[]>;
  /**
   * One transaction: change quantityOnHand with a conditional update that keeps the result within
   * 0..MAX_QUANTITY, then insert the movement. Parallel calls must never take stock below zero.
   */
  applyMovement(companyId: string, movement: NewMovement): Promise<ApplyResult>;
}

export interface InventoryDeps extends DomainDeps {
  readonly inventory: InventoryRepo;
  hasFeature(companyId: string, feature: "inventory"): Promise<boolean>;
}