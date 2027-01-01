"use client";

import React, { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";

const PurchaseSuccess = () => {
  const sessionId = useSearchParams().get("session_id");
  const [result, setResult] = useState<{
    sessionId: string;
    bookId: string | null;
  } | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();

    async function confirmPurchase(id: string) {
      try {
        const response = await fetch(
          `${process.env.NEXT_PUBLIC_API_URL}/checkout/success`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId: id }),
            signal: controller.signal,
          }
        );
        if (!response.ok) throw new Error("Purchase not confirmed");
        const { purchase } = await response.json();
        if (!purchase?.bookId) throw new Error("Missing book");
        if (!controller.signal.aborted) {
          setResult({ sessionId: id, bookId: purchase.bookId });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResult({ sessionId: id, bookId: null });
        }
      }
    }

    confirmPurchase(sessionId);
    return () => controller.abort();
  }, [sessionId]);

  if (sessionId && result?.sessionId !== sessionId) {
    return <p role="status" className="mt-20 text-center">購入を確認しています…</p>;
  }
  if (!sessionId || !result?.bookId) {
    return (
      <p role="alert" className="mt-20 text-center">
        購入を確認できませんでした。再購入せず、時間をおいてこのページを再読み込みしてください。
      </p>
    );
  }

  return (
    <div className="flex items-center justify-center bg-gray-100 mt-20">
      <div className="bg-white p-6 rounded-lg shadow-lg">
        <h1 className="text-2xl font-bold text-center text-gray-800 mb-4">
          購入ありがとうございます！
        </h1>
        <p className="text-center text-gray-600">
          ご購入いただいた内容の詳細は、登録されたメールアドレスに送信されます。
        </p>
        <div className="mt-6 text-center">
          <Link
            href={`/book/${encodeURIComponent(result.bookId)}`}
            className="text-indigo-600 hover:text-indigo-800 transition duration-300"
          >
            購入した記事を読む
          </Link>
        </div>
      </div>
    </div>
  );
};

export default PurchaseSuccess;
