import prisma from "@/app/lib/prisma";
import { NextResponse } from "next/server";
import Stripe from "stripe";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (typeof body?.sessionId !== "string" || !body.sessionId.trim()) {
    return NextResponse.json({ message: "Invalid session" }, { status: 400 });
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(body.sessionId);
  } catch {
    return NextResponse.json({ message: "Checkout unavailable" }, { status: 502 });
  }

  if (
    session.mode !== "payment" ||
    session.status !== "complete" ||
    session.payment_status !== "paid"
  ) {
    return NextResponse.json({ message: "Payment not confirmed" }, { status: 409 });
  }

  const userId = session.client_reference_id;
  const bookId = session.metadata?.bookId;
  if (!userId?.trim() || !bookId?.trim()) {
    return NextResponse.json({ message: "Invalid checkout" }, { status: 422 });
  }

  try {
    const purchase = await prisma.$transaction(
      async (tx) => {
        // A first purchase has no row to lock. Serialize on its owner, then
        // use a fresh READ COMMITTED snapshot, even before the index rolls out.
        const users = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE
        `;
        if (!users.length) return null;

        const key = { userId, bookId };
        const existing = await tx.purchase.findFirst({
          where: key,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        });
        return existing ?? tx.purchase.create({ data: key });
      },
      { isolationLevel: "ReadCommitted" }
    );
    if (!purchase) {
      return NextResponse.json({ message: "Invalid checkout" }, { status: 422 });
    }
    return NextResponse.json({ purchase });
  } catch {
    return NextResponse.json({ message: "Purchase unavailable" }, { status: 503 });
  }
}
