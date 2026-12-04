import { NextResponse } from "next/server";
import { formatEther } from "viem";
import { listStock } from "@/lib/arkiv";
import { getBanks } from "@/lib/bank-store";
import { getFreshnessSeconds } from "@/lib/banks";
import { getActiveEmployeeWallets } from "@/lib/employee-store";
import { isBloodGroup, isComponent, unixSeconds, type PublicStockItem } from "@/lib/inventory";
import { getPaymentTerms, paymentsAddress, reservableListing } from "@/lib/payments";
import { enrolledSlots } from "@/lib/payments-store";

const headers = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const group = searchParams.get("group");
    const component = searchParams.get("component");
    const area = searchParams.get("area");
    const bankEns = searchParams.get("bankEns");
    if ((group && group !== "All" && !isBloodGroup(group)) ||
        (component && component !== "All" && !isComponent(component))) {
      return NextResponse.json({ error: "Invalid stock filter." }, { status: 400, headers });
    }

    const banks = await getBanks();
    const selected = banks.filter((bank) =>
      (!area || area === "All" || bank.area === area) && (!bankEns || bank.inventoryName === bankEns),
    );
    if (paymentsAddress()) {
      const terms = await getPaymentTerms();
      const paidResults = await Promise.all(selected.map(async (bank) => {
        const slots = await enrolledSlots(bank.id);
        const listings = await Promise.all(slots.map(reservableListing));
        return listings.flatMap((listing): PublicStockItem[] => {
          if (!listing || listing.available <= 0) return [];
          const { draft, available, expiresAt } = listing;
          if ((isBloodGroup(group) && draft.bloodGroup !== group) ||
              (isComponent(component) && draft.component !== component)) return [];
          return [{
            key: draft.entity, units: available, confirmedAt: draft.confirmedAt,
            collectedAt: draft.collectedAt, expiresAt: draft.expiresAt, availableUntil: expiresAt,
            bloodGroup: draft.bloodGroup, component: draft.component,
            bank: { name: bank.name, area: bank.area, contact: bank.contact, hours: bank.hours },
            reservation: terms.paused ? undefined : {
              slot: draft.slot, singleUnitPrice: formatEther(terms.singleUnitPrice),
              multiUnitPrice: formatEther(terms.multiUnitPrice), holdSeconds: Number(terms.holdDuration),
            },
          }];
        });
      }));
      const items = paidResults.flat().sort((a, b) => b.confirmedAt - a.confirmedAt);
      return NextResponse.json({ success: true, count: items.length, items, areas: [...new Set(banks.map(({ area }) => area))] }, { headers });
    }
    const wallets = selected.length ? await getActiveEmployeeWallets() : [];
    const owners = selected.flatMap((bank) => wallets.filter(({ bankId }) => bankId === bank.id)
      .map(({ wallet }) => ({ ...bank, writer: wallet })));
    const freshness = getFreshnessSeconds();
    const results = await Promise.all(owners.map(async (bank) => {
      const records = await listStock(bank, {
        bloodGroup: isBloodGroup(group) ? group : undefined,
        component: isComponent(component) ? component : undefined,
      });
      const now = unixSeconds();
      return records.flatMap((record): PublicStockItem[] => {
        const availableUntil = Math.min(record.expiresAt, record.confirmedAt + freshness);
        if (record.units <= 0 || availableUntil <= now || record.confirmedAt > now) return [];
        return [{
          ...record,
          bank: { name: bank.name, area: bank.area, contact: bank.contact, hours: bank.hours },
          availableUntil,
        }];
      });
    }));
    const items = results.flat().sort((a, b) => b.confirmedAt - a.confirmedAt);
    return NextResponse.json({
      success: true, count: items.length, items,
      areas: [...new Set(banks.map((bank) => bank.area))],
    }, { headers });
  } catch {
    console.error("Public stock read failed");
    return NextResponse.json({ error: "Live stock is currently unavailable." }, { status: 503, headers });
  }
}
