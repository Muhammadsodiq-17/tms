import type { PdfOrderData } from "./ports";
import {
  CONTENT_WIDTH, PAGE, cargoLines, drawBox, drawDraftMarks, drawSignatures, drawTitle, driverLines, finishPdf, formatDay,
  formatInstant, partyLines, placeLines, startPdf, vehicleLines,
} from "./pdf-common";

/**
 * Original DRAFT layout of a transport waybill (TTN). It is not a copy of any official form and
 * must be checked against the form currently required before it is used. It shows no prices.
 * The consignee is not stored on an order, so that box stays empty for writing by hand.
 */
export async function buildTtnPdf(data: PdfOrderData, generatedAt: Date): Promise<Uint8Array> {
  const zone = data.company.timezone;
  const kit = await startPdf(`TTN draft ${data.order.number}`, "Transport waybill draft", generatedAt);
  const left = PAGE.margin;
  const half = CONTENT_WIDTH / 2;
  const { order } = data;
  let top = PAGE.height - 40;

  drawDraftMarks(kit, formatInstant(generatedAt, zone));
  drawTitle(kit, "Transport waybill (TTN)", top);
  top -= 34;

  drawBox(kit, { x: left, top, width: half, height: 44, label: "WAYBILL NO. (ORDER NUMBER)", lines: [order.number], size: 12 });
  drawBox(kit, { x: left + half, top, width: half, height: 44, label: "DATE", lines: [formatDay(generatedAt, zone)], size: 12 });
  top -= 44;

  drawBox(kit, { x: left, top, width: half, height: 92, label: "SENDER (CLIENT)", lines: partyLines(data.client) });
  drawBox(kit, { x: left + half, top, width: half, height: 92, label: "CONSIGNEE (WRITE BY HAND)" });
  top -= 92;

  drawBox(kit, { x: left, top, width: CONTENT_WIDTH, height: 92, label: "CARRIER", lines: [...partyLines(data.company), data.company.phone === null ? "" : `Tel: ${data.company.phone}`] });
  top -= 92;

  drawBox(kit, {
    x: left, top, width: half, height: 78, label: "LOADING POINT",
    lines: [...placeLines(order.originCountry, order.originCity, order.originAddress), `Planned: ${formatInstant(order.plannedPickupAt, zone)}`, order.actualPickupAt === null ? "" : `Actual: ${formatInstant(order.actualPickupAt, zone)}`],
  });
  drawBox(kit, {
    x: left + half, top, width: half, height: 78, label: "UNLOADING POINT",
    lines: [...placeLines(order.destinationCountry, order.destinationCity, order.destinationAddress), `Planned: ${formatInstant(order.plannedDeliveryAt, zone)}`, order.actualDeliveryAt === null ? "" : `Actual: ${formatInstant(order.actualDeliveryAt, zone)}`],
  });
  top -= 78;

  drawBox(kit, { x: left, top, width: CONTENT_WIDTH, height: 78, label: "CARGO", lines: cargoLines(order) });
  top -= 78;

  drawBox(kit, { x: left, top, width: half, height: 62, label: "VEHICLE", lines: vehicleLines(data) });
  drawBox(kit, { x: left + half, top, width: half, height: 62, label: "DRIVER", lines: driverLines(data) });
  top -= 62;

  drawBox(kit, { x: left, top, width: CONTENT_WIDTH, height: 62, label: "REMARKS", lines: [order.notes ?? ""] });
  top -= 62 + 10;

  drawSignatures(kit, top, ["SENDER: signature / stamp", "DRIVER: signature", "CONSIGNEE: signature / stamp"]);
  return finishPdf(kit);
}
