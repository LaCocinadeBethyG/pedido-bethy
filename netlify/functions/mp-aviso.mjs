// Recibe el aviso (webhook) de Mercado Pago cuando un pago se crea o cambia de estado,
// confirma el pago con Mercado Pago y lo escribe en la hoja "Pedidos La NUEVA cocina de Bethy".
// Variables secretas en Netlify: MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, GOOGLE_SA_EMAIL, GOOGLE_SA_PRIVATE_KEY.
// Opcionales: HOJA_PEDIDOS_ID (para probar con una copia), HOJA_PESTANA_PAGOS, HOJA_PESTANA_PEDIDOS.
import { firmaValida, resumenPago, registrarPago, tokenGoogle, clienteHoja, HOJA_ID_PREDETERMINADA } from "../lib/hoja-pagos.mjs";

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

  if (!env.GOOGLE_SA_EMAIL || !env.GOOGLE_SA_PRIVATE_KEY) return Response.json({ error: "Faltan variables de Google" }, { status: 500 });
  try {
    const token = await tokenGoogle({ correo: env.GOOGLE_SA_EMAIL, clave: env.GOOGLE_SA_PRIVATE_KEY, fetchImpl });
    const hoja = clienteHoja({ hojaId: env.HOJA_PEDIDOS_ID || HOJA_ID_PREDETERMINADA, token, fetchImpl });
    const res = await registrarPago(hoja, pago, { pestanaPagos: env.HOJA_PESTANA_PAGOS, pestanaPedidos: env.HOJA_PESTANA_PEDIDOS });
    console.log("Pago registrado", JSON.stringify(res));
    return Response.json({ ok: true, ...res });
  } catch (e) {
    // Un error aquí hace que Mercado Pago reintente el aviso más tarde.
    console.error("No se pudo escribir en la hoja:", e.message);
    return Response.json({ error: "No se pudo escribir en la hoja" }, { status: 500 });
  }
}

export default (req) => procesarAviso(req);
export const config = { path: "/api/mp-aviso" };
