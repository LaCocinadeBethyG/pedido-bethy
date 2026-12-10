// Confirma con Mercado Pago que un pago existe y está aprobado.
export default async (req) => {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) return Response.json({ error: "Falta MP_ACCESS_TOKEN" }, { status: 500 });
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!/^\d{5,25}$/.test(id)) return Response.json({ error: "Id inválido" }, { status: 400 });
  const r = await fetch(`https://api.mercadopago.com/v1/payments/${id}`, { headers: { "Authorization": `Bearer ${token}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return Response.json({ error: "No encontrado" }, { status: 404 });
  return Response.json({ id: String(j.id), status: j.status, monto: j.transaction_amount, pedido: j.external_reference || "" });
};

export const config = { path: "/api/mp-verificar" };
