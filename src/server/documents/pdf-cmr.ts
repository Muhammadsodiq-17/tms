import type { PdfOrderData } from "./ports";
import {
  CONTENT_WIDTH, PAGE, cargoLines, drawBox, drawDraftMarks, drawSignatures, drawTitle, driverLines, finishPdf, formatInstant,
  partyLines, placeLines, startPdf, vehicleLines,
} from "./pdf-common";

/**
 * Original DRAFT layout for an international consignment note (CMR). It is not a copy of the
 * official numbered form and must be checked against the current official form before use.
 * It shows no prices. The consignee is not stored on an order, so that box stays empty.
 */
export async function buildCmrPdf(data: PdfOrderData, generatedAt: Date): Promise<Uint8Array> {
  const zone = data.company.timezone;
  const { order } = data;
  const kit = await startPdf(`CMR draft ${order.cmrNumber ?? order.number}`, "Consignment note draft", generatedAt);
  const left = PAGE.margin;
  const half = CONTENT_WIDTH / 2;
  let top = PAGE.height - 40;

  drawDraftMarks(kit, formatInstant(generatedAt, zone));
  drawTitle(kit, "International consignment note (CMR)", top);
  top -= 34;

  drawBox(kit, { x: left, top, width: half, height: 44, label: "CMR NUMBER", lines: [order.cmrNumber ?? ""], size: 12 });
  drawBox(kit, { x: left + half, top, width: half, height: 44, label: "ORDER NUMBER", lines: [order.number], size: 12 });
  top -= 44;

  drawBox(kit, { x: left, top, width: half, height: 92, label: "A. SENDER (CLIENT)", lines: partyLines(data.client) });
  drawBox(kit, { x: left + half, top, width: half, height: 92, label: "B. CONSIGNEE (WRITE BY HAND)" });
  top -= 92;

  drawBox(kit, {
    x: left, top, width: half, height: 78, label: "C. PLACE AND DATE OF TAKING OVER",
    lines: [...placeLines(order.originCountry, order.originCity, order.originAddress), `Planned: ${formatInstant(order.plannedPickupAt, zone)}`],
  });
  drawBox(kit, {
    x: left + half, top, width: half, height: 78, label: "D. PLACE OF DELIVERY",
    lines: [...placeLines(order.destinationCountry, order.destinationCity, order.destinationAddress), `Planned: ${formatInstant(order.plannedDeliveryAt, zone)}`],
  });
  top -= 78;

  drawBox(kit, { x: left, top, width: CONTENT_WIDTH, height: 92, label: "E. CARRIER", lines: [...partyLines(data.company), data.company.phone === null ? "" : `Tel: ${data.company.phone}`] });
  top -= 92;

  drawBox(kit, { x: left, top, width: half, height: 62, label: "F. VEHICLE", lines: vehicleLines(data) });
  drawBox(kit, { x: left + half, top, width: half, height: 62, label: "G. DRIVER", lines: driverLines(data) });
  top -= 62;

  drawBox(kit, { x: left, top, width: CONTENT_WIDTH, height: 78, label: "H. GOODS: DESCRIPTION, WEIGHT, VOLUME", lines: cargoLines(order) });
  top -= 78;

  drawBox(kit, {
    x: left, top, width: CONTENT_WIDTH, height: 62, label: "I. BORDER CROSSING AND CUSTOMS NOTES",
    lines: [order.borderCrossing === null ? "" : `Border crossing: ${order.borderCrossing}`, order.customsNotes ?? ""],
  });
  top -= 62;

  drawBox(kit, { x: left, top, width: CONTENT_WIDTH, height: 46, label: "J. REMARKS", lines: [order.notes ?? ""] });
  top -= 46 + 10;

  drawSignatures(kit, top, ["SENDER: signature / stamp", "CARRIER: signature / stamp", "CONSIGNEE: signature / stamp"]);
  return finishPdf(kit);
}
