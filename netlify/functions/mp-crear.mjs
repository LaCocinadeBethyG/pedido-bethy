// Crea el cobro de Mercado Pago (Checkout Pro) por el anticipo de un pedido.
// La clave vive en la variable secreta MP_ACCESS_TOKEN de Netlify.
const SITIO = "https://www.lacocinadebethygaytan.com/pedido/";

export default async (req) => {
  if (req.method !== "POST") return new Response("Método no permitido", { status: 405 });
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) return Response.json({ error: "Falta MP_ACCESS_TOKEN" }, { status: 500 });
  let d;
  try { d = await req.json(); } catch { return Response.json({ error: "Datos inválidos" }, { status: 400 }); }
  const monto = Math.round(Number(d.monto));
  if (!monto || monto < 1 || monto > 200000) return Response.json({ error: "Monto inválido" }, { status: 400 });
  const pedido = String(d.pedido || "").slice(0, 60);
  const cuerpo = {
    items: [{ id: pedido || "anticipo", title: `Anticipo 50% · Pedido ${pedido} · La NUEVA cocina de Bethy`.slice(0, 250),
              quantity: 1, unit_price: monto, currency_id: "MXN" }],
    payer: { name: String(d.nombre || "").slice(0, 80) },
    external_reference: pedido,
    statement_descriptor: "COCINA BETHY",
    back_urls: { success: SITIO + "?mp=ok", failure: SITIO + "?mp=error", pending: SITIO + "?mp=pendiente" },
    auto_return: "approved",
    payment_methods: { installments: 1 },
  };
  const r = await fetch("https://api.mercadopago.com/checkout/preferences", {
    method: "POST",
    headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json",
               "X-Idempotency-Key": `${pedido}-${monto}-${Date.now()}` },
    body: JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.init_point) return Response.json({ error: "Mercado Pago no respondió", detalle: j.message || r.status }, { status: 502 });
  return Response.json({ url: j.init_point, id: j.id });
};

export const config = { path: "/api/mp-crear" };
