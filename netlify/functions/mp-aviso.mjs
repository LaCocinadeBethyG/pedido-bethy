// Recibe el aviso (webhook) de Mercado Pago cuando un pago se crea o cambia de estado,
// confirma el pago con Mercado Pago y lo manda al script de Google que lo escribe en la hoja.
// Variables secretas en Netlify: MP_ACCESS_TOKEN (ya existe), MP_WEBHOOK_SECRET,
// HOJA_SCRIPT_URL (dirección /exec del script) y HOJA_SCRIPT_CLAVE (la contraseña del script).
import { firmaValida, resumenPago } from "../lib/mercado-pago.mjs";

export async function procesarAviso(req, env = process.env, fetchImpl = fetch) {
  if (req.method !== "POST") return new Response("Método no permitido", { status: 405 });
  const url = new URL(req.url);
  let cuerpo = {};
  try { cuerpo = JSON.parse((await req.text()) || "{}"); } catch { cuerpo = {}; }
  const tipo = cuerpo.type || url.searchParams.get("type") || url.searchParams.get("topic") || "";
  const dataId = url.searchParams.get("data.id") || String(cuerpo?.data?.id || "");

  if (!env.MP_WEBHOOK_SECRET || !env.MP_ACCESS_TOKEN) return Response.json({ error: "Faltan variables de Mercado Pago" }, { status: 500 });
  if (!firmaValida({ xSignature: req.headers.get("x-signature"), xRequestId: req.headers.get("x-request-id"), dataId, secreto: env.MP_WEBHOOK_SECRET }))
    return Response.json({ error: "Firma inválida" }, { status: 401 });

  if (tipo !== "payment" || !/^\d{1,25}$/.test(dataId)) return Response.json({ ok: true, ignorado: tipo || "sin tipo" });

  const r = await fetchImpl(`https://api.mercadopago.com/v1/payments/${dataId}`, { headers: { Authorization: `Bearer ${env.MP_ACCESS_TOKEN}` } });
  if (r.status === 404) return Response.json({ ok: true, aviso: "Firma válida; el pago no existe (aviso de prueba)" });
  if (!r.ok) return Response.json({ error: "Mercado Pago no respondió" }, { status: 502 });
  const pago = resumenPago(await r.json());

  if (!env.HOJA_SCRIPT_URL || !env.HOJA_SCRIPT_CLAVE) return Response.json({ error: "Faltan variables del script de Google" }, { status: 500 });
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000);
  try {
    const s = await fetchImpl(env.HOJA_SCRIPT_URL, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ clave: env.HOJA_SCRIPT_CLAVE, pago }), redirect: "follow", signal: ctl.signal,
    });
    const j = await s.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.error || `respuesta ${s.status}`);
    console.log("Pago registrado", JSON.stringify(j));
    return Response.json({ ok: true, ...j });
  } catch (e) {
    // Un error aquí hace que Mercado Pago reintente el aviso más tarde (la hoja no duplica).
    console.error("No se pudo escribir en la hoja:", e.message);
    return Response.json({ error: "No se pudo escribir en la hoja" }, { status: 500 });
  } finally { clearTimeout(t); }
}

export default (req) => procesarAviso(req);
export const config = { path: "/api/mp-aviso" };
