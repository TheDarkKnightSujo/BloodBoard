import { formatEther, InvalidParamsRpcError, parseEventLogs, RpcRequestError, type Address, type Hex } from "viem";
import type { PoolClient } from "pg";
import { getBanks } from "./bank-store";
import { employeeDatabase } from "./employee-store";
import { getReservation, paymentRpc, paymentStartBlock, paymentsAddress } from "./payments";
import { paymentsAbi } from "./payments-abi";
import { findDraft, indexedReservations, saveActivation, saveReservation, saveSettlement } from "./payments-store";

type PaymentLogs = ReturnType<typeof parseEventLogs<typeof paymentsAbi>>;

async function applyEvents(client: PoolClient, contract: Address, logs: PaymentLogs) {
  for (const log of logs) {
    if (!log.transactionHash) continue;
    if (log.eventName === "ListingActivated") {
      await saveActivation(client, log.args.entity, log.transactionHash);
    } else if (log.eventName === "ReservationOpened") {
      await saveReservation(client, contract, log.args, log.transactionHash);
    } else if (log.eventName === "ReservationSettled") {
      await saveSettlement(client, contract, log.args.id, log.args.status, log.transactionHash);
    }
  }
}

async function databaseTransaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await employeeDatabase().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function recordPaymentLogs(contract: Address, logs: PaymentLogs) {
  await databaseTransaction((client) => applyEvents(client, contract, logs));
}

async function syncThrough(contract: Address, rpc: ReturnType<typeof paymentRpc>, head: bigint) {
  const start = paymentStartBlock();
  if (head < start) return true;
  return databaseTransaction(async (client) => {
    const key = contract.toLowerCase();
    await client.query("INSERT INTO bloodboard_payments_cursor VALUES ($1,$2) ON CONFLICT DO NOTHING", [key, start.toString()]);
    const { rows } = await client.query<{ next_block: string }>(
      "SELECT next_block FROM bloodboard_payments_cursor WHERE contract_address = $1 FOR UPDATE", [key],
    );
    let fromBlock = BigInt(rows[0].next_block);
    // Limit work per request. Reopening a dashboard continues the backfill.
    for (let page = 0; page < 8 && fromBlock <= head; page++) {
      const toBlock = fromBlock + 999n < head ? fromBlock + 999n : head;
      const filter = { address: contract, fromBlock, toBlock };
      let logs;
      let usedArchive = false;
      try {
        logs = await rpc.getLogs(filter);
      } catch (error) {
        const archiveUrl = process.env.BLOODBOARD_PAYMENTS_HISTORY_RPC_URL;
        if (!archiveUrl || !(error instanceof RpcRequestError) || !/pruned history unavailable/i.test(error.details)) {
          throw error;
        }
        logs = await paymentRpc(archiveUrl).getLogs(filter);
        usedArchive = true;
      }
      await applyEvents(client, contract, parseEventLogs({ abi: paymentsAbi, logs }));
      fromBlock = toBlock + 1n;
      // Commit this page before requesting more from the rate-limited archive.
      if (usedArchive) break;
    }
    await client.query("UPDATE bloodboard_payments_cursor SET next_block = $2 WHERE contract_address = $1",
      [key, fromBlock.toString()]);
    return fromBlock > head;
  });
}

export async function refreshPaymentHistory(contract: Address) {
  const rpc = paymentRpc();
  try {
    const latest = await rpc.getBlockNumber({ cacheTime: 0 });
    // RPC requests may reach different replicas. Leave the moving tip to receipt confirmation.
    return await syncThrough(contract, rpc, latest > 2n ? latest - 2n : 0n);
  } catch (error) {
    if (error instanceof InvalidParamsRpcError && /beyond current head block/i.test(error.details)) {
      try {
        const stable = await rpc.getBlock({ blockTag: "safe" });
        if (stable.number !== null) await syncThrough(contract, rpc, stable.number);
      } catch (retryError) {
        console.warn("Payment history retry delayed", retryError instanceof Error ? retryError.name : "unknown");
      }
    } else {
      console.warn("Payment history refresh delayed", error instanceof Error ? error.name : "unknown");
    }
    return false;
  }
}

export async function reservationHistory(scope: { buyer: Address } | { bank: Hex }) {
  const contract = paymentsAddress();
  if (!contract) return [];
  const rows = await indexedReservations(contract, scope);
  if (rows.length === 0) return [];
  const banks = await getBanks();
  const reservations = await Promise.all(rows.map(async (row) => {
    const reservation = await getReservation(row.id);
    if (reservation.status === 0) return null;
    if ("buyer" in scope && reservation.buyer.toLowerCase() !== scope.buyer.toLowerCase()) return null;
    if ("bank" in scope && reservation.bank !== scope.bank) return null;
    const draft = await findDraft(reservation.entity);
    const bank = banks.find(({ id }) => id === draft?.bankId);
    return {
      ...row, units: Number(reservation.units), amount: formatEther(reservation.amount),
      status: reservation.status, deadline: Number(reservation.deadline), buyer: reservation.buyer,
      recipient: reservation.recipient, bank: bank?.name ?? draft?.bankId ?? "Bank",
      bloodGroup: draft?.bloodGroup, component: draft?.component,
    };
  }));
  return reservations.filter((row) => row !== null);
}
