import { assertSelectedWallet, connectMetaMask } from "./bank/metamask";

export type UnsignedPayment = { from: string; to: string; data: string; value: string };

export type ReservationRow = {
  id: string; openTx: string; settlementTx: string | null; units: number; amount: string;
  status: number; deadline: number; buyer: string; recipient: string; bank: string;
  bloodGroup?: string; component?: string;
};

export async function paymentRequest<T>(method: string, body?: object, query = ""): Promise<T> {
  const response = await fetch("/api/payments" + query, {
    method, headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Payment request failed.");
  return data;
}

export async function sendPayment(transaction: UnsignedPayment) {
  const { provider } = await connectMetaMask(transaction.from, "sepolia");
  await assertSelectedWallet(provider, transaction.from, "sepolia");
  const hash = await provider.request({ method: "eth_sendTransaction", params: [transaction] });
  if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(hash)) {
    throw new Error("MetaMask did not return a transaction hash. Check its activity before retrying.");
  }
  return hash;
}

export async function confirmPayment(hash: string) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const result = await paymentRequest<{ status: "pending" | "confirmed" }>("PATCH", { hash });
    if (result.status === "confirmed") return true;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  return false;
}

export function reservationStatus(status: number, deadline: number, now: number) {
  if (status === 2) return "Accepted · bank paid";
  if (status === 3) return "Refunded";
  return deadline <= now ? "Expired · refund available" : "Pending bank confirmation";
}
