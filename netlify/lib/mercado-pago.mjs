// Ayudas para los avisos de Mercado Pago: firma del aviso y resumen del pago.
// La escritura en la hoja la hace el script de Google (netlify/apps-script/pagos-mercado-pago.gs).
import crypto from "node:crypto";

/* ---------- Firma del aviso de Mercado Pago ---------- */
// Cabecera x-signature: "ts=1704908010,v1=<hex>". Plantilla oficial:
// "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" (se omite lo que no venga).
export function firmaValida({ xSignature, xRequestId, dataId, secreto }) {
  if (!secreto || !xSignature) return false;
  const partes = {};
  for (const p of String(xSignature).split(",")) {
    const i = p.indexOf("=");
    if (i > 0) partes[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  const ts = partes.ts, v1 = partes.v1;
  if (!ts || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  let id = String(dataId || "");
  if (/^[a-z0-9]+$/i.test(id)) id = id.toLowerCase();
  let manifiesto = "";
  if (id) manifiesto += `id:${id};`;
  if (xRequestId) manifiesto += `request-id:${xRequestId};`;
  manifiesto += `ts:${ts};`;
  const esperado = crypto.createHmac("sha256", secreto).update(manifiesto).digest("hex");
  const a = Buffer.from(esperado, "hex"), b = Buffer.from(v1.toLowerCase(), "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- Datos del pago ---------- */
const ESTADOS = {
  approved: "Aprobado", pending: "Pendiente", in_process: "Pendiente", authorized: "Pendiente",
  rejected: "Rechazado", cancelled: "Cancelado", refunded: "Reembolsado",
  charged_back: "Contracargo", in_mediation: "En disputa",
};
export const estadoTexto = (s) => ESTADOS[s] || String(s || "");

export function resumenPago(p) {
  const nombre = [p?.payer?.first_name, p?.payer?.last_name].filter(Boolean).join(" ").trim()
    || p?.card?.cardholder?.name || "";
  return {
    id: String(p.id),
    estado: estadoTexto(p.status),
    aprobado: p.status === "approved",
    monto: Number(p.transaction_amount) || 0,
    nombre,
    correo: p?.payer?.email || "",
    concepto: p.description || p?.additional_info?.items?.[0]?.title || "",
    pedido: String(p.external_reference || "").trim(),
    metodo: p.payment_method_id || "",
    tipo: p.payment_type_id || "",
    fechaCreado: p.date_created,
    fechaAprobado: p.date_approved,
  };
}

