import { isoDay } from "@/server/domain/fields";
import type { ClientRecord, DriverRecord, LinkedUser, VehicleRecord } from "@/server/domain/ports";
import { localizedName, type FormField, type FormValues, type Messages } from "./app-ui";
import type { AppLocale } from "./i18n/locales";

const text = (value: string | null): string => value ?? "";
const num = (value: number | null): string => (value === null ? "" : String(value));

export function clientFields(m: Messages): FormField[] {
  return [
    { name: "name", label: m["clients.field.name"], kind: "text", required: true, maxLength: 160 },
    { name: "legalName", label: m["clients.field.legalName"], kind: "text", maxLength: 200 },
    { name: "tin", label: m["clients.field.tin"], kind: "text", maxLength: 20 },
    { name: "contactPerson", label: m["clients.field.contactPerson"], kind: "text", maxLength: 120 },
    { name: "phone", label: m["clients.field.phone"], kind: "tel", maxLength: 32 },
    { name: "email", label: m["clients.field.email"], kind: "email", maxLength: 254 },
    { name: "address", label: m["clients.field.address"], kind: "text", maxLength: 300 },
    { name: "city", label: m["clients.field.city"], kind: "text", maxLength: 80 },
    { name: "notes", label: m["clients.field.notes"], kind: "textarea", maxLength: 2000 },
  ];
}

export function clientInitial(client: ClientRecord): FormValues {
  return {
    name: client.name,
    legalName: text(client.legalName),
    tin: text(client.tin),
    contactPerson: text(client.contactPerson),
    phone: text(client.phone),
    email: text(client.email),
    address: text(client.address),
    city: text(client.city),
    notes: text(client.notes),
  };
}

export function vehicleFields(
  m: Messages,
  locale: AppLocale,
  kinds: ReadonlyArray<{ id: string; name: string; nameRu: string | null; nameEn: string | null }>,
): FormField[] {
  return [
    {
      name: "kindId",
      label: m["vehicles.field.kind"],
      kind: "select",
      required: true,
      options: kinds.map((kind) => ({ value: kind.id, label: localizedName(kind, locale) })),
    },
    { name: "plate", label: m["vehicles.field.plate"], kind: "text", required: true, maxLength: 32 },
    { name: "make", label: m["vehicles.field.make"], kind: "text", maxLength: 60 },
    { name: "model", label: m["vehicles.field.model"], kind: "text", maxLength: 60 },
    { name: "year", label: m["vehicles.field.year"], kind: "number", nullable: true },
    { name: "vin", label: m["vehicles.field.vin"], kind: "text", maxLength: 17 },
    { name: "capacityKg", label: m["vehicles.field.capacityKg"], kind: "number", required: true },
    { name: "capacityVolumeM3", label: m["vehicles.field.capacityVolume"], kind: "number", nullable: true, step: "0.01" },
    { name: "odometerKm", label: m["vehicles.field.odometer"], kind: "number" },
    { name: "gpsDeviceId", label: m["vehicles.field.gpsDeviceId"], kind: "text", maxLength: 64 },
    { name: "notes", label: m["vehicles.field.notes"], kind: "textarea", maxLength: 2000 },
  ];
}

export function vehicleInitial(vehicle: VehicleRecord): FormValues {
  return {
    kindId: vehicle.kindId,
    plate: vehicle.plate,
    make: text(vehicle.make),
    model: text(vehicle.model),
    year: num(vehicle.year),
    vin: text(vehicle.vin),
    capacityKg: String(vehicle.capacityKg),
    capacityVolumeM3: num(vehicle.capacityVolumeM3),
    odometerKm: String(vehicle.odometerKm),
    gpsDeviceId: text(vehicle.gpsDeviceId),
    notes: text(vehicle.notes),
  };
}

export function driverFields(m: Messages, users: readonly LinkedUser[]): FormField[] {
  return [
    { name: "fullName", label: m["drivers.field.fullName"], kind: "text", required: true, maxLength: 120 },
    { name: "phone", label: m["drivers.field.phone"], kind: "tel", required: true, maxLength: 32 },
    { name: "licenseNumber", label: m["drivers.field.licenseNumber"], kind: "text", maxLength: 40 },
    { name: "licenseExpiresAt", label: m["drivers.field.licenseExpiresAt"], kind: "date" },
    { name: "hireDate", label: m["drivers.field.hireDate"], kind: "date" },
    {
      name: "userId",
      label: m["drivers.field.userId"],
      kind: "select",
      nullable: true,
      options: [
        { value: "", label: m["drivers.field.userNone"] },
        ...users.map((user) => ({ value: user.id, label: user.phone === null ? user.fullName : `${user.fullName} · ${user.phone}` })),
      ],
    },
    { name: "notes", label: m["drivers.field.notes"], kind: "textarea", maxLength: 2000 },
  ];
}

export function driverInitial(driver: DriverRecord): FormValues {
  return {
    fullName: driver.fullName,
    phone: driver.phone,
    licenseNumber: text(driver.licenseNumber),
    licenseExpiresAt: text(isoDay(driver.licenseExpiresAt)),
    hireDate: text(isoDay(driver.hireDate)),
    userId: text(driver.userId),
    notes: text(driver.notes),
  };
}