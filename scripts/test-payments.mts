import assert from "node:assert/strict";
import { test } from "node:test";
import { createWalletClient, toHex, zeroHash } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { activationTypes, decisionTypes, paymentsAbi, quoteTypes } from "../lib/payments-abi";
import { localPayments } from "./local-payment-chain.mjs";

test("paid inventory, concurrent holds, settlement and refunds on an EVM", { timeout: 60_000 }, async (context) => {
  const employee = privateKeyToAccount(generatePrivateKey());
  const wrong = privateKeyToAccount(generatePrivateKey());
  const buyer = privateKeyToAccount(generatePrivateKey());
  const second = privateKeyToAccount(generatePrivateKey());
  const bankReceiver = privateKeyToAccount(generatePrivateKey()).address;
  const updatedReceiver = privateKeyToAccount(generatePrivateKey()).address;
  const treasury = privateKeyToAccount(generatePrivateKey()).address;
  const fixture = await localPayments(treasury, [employee.address, buyer.address, second.address, wrong.address]);
  context.after(() => fixture.network.close());
  const { rpc, chain, transport, authorizer, singleUnitPrice, multiUnitPrice, listingFee, address, network } = fixture;
  const asWallet = (account: typeof employee) => createWalletClient({ account, chain, transport });
  const staff = asWallet(employee);
  const customer = asWallet(buyer);
  const otherCustomer = asWallet(second);
  const stranger = asWallet(wrong);
  const target = { address, abi: paymentsAbi } as const;
  const domain = { name: "BloodBoardPayments", version: "1", chainId: chain.id, verifyingContract: address } as const;
  const slot = toHex(100, { size: 32 });
  const entity = toHex(101, { size: 32 });
  const bank = toHex(102, { size: 32 });
  const timestamp = (await rpc.getBlock()).timestamp;
  const deadline = timestamp + 60n;
  const activation = {
    slot, entity, bank, employee: employee.address, recipient: bankReceiver, units: 1n,
    revision: 0n, committed: 0n, expiresAt: timestamp + 600n, deadline,
  };
  async function activationSignature(a: typeof activation) {
    return authorizer.signTypedData({ domain, types: activationTypes, primaryType: "Activation", message: a });
  }
  const activateSignature = await activationSignature(activation);
  const treasuryBefore = await rpc.getBalance({ address: treasury });
  assert.equal((await rpc.readContract({ ...target, functionName: "getListing", args: [slot] })).entity, zeroHash);
  await assert.rejects(() => stranger.writeContract({ ...target, functionName: "activate", args: [activation, activateSignature], value: listingFee }));
  await assert.rejects(() => staff.writeContract({ ...target, functionName: "activate", args: [activation, activateSignature], value: listingFee - 1n }));
  const activationHash = await staff.writeContract({ ...target, functionName: "activate", args: [activation, activateSignature], value: listingFee });
  assert.equal((await rpc.getTransactionReceipt({ hash: activationHash })).status, "success");
  assert.equal(await rpc.getBalance({ address: treasury }), treasuryBefore + listingFee);
  await assert.rejects(() => staff.writeContract({ ...target, functionName: "activate", args: [activation, activateSignature], value: listingFee }));

  const q = {
    id: toHex(103, { size: 32 }), buyer: buyer.address, slot, entity,
    units: 1n, amount: singleUnitPrice, pricingVersion: 1n, deadline,
  };
  const q2 = { ...q, id: toHex(104, { size: 32 }), buyer: second.address };
  async function quoteSignature(quote: typeof q) {
    return authorizer.signTypedData({ domain, types: quoteTypes, primaryType: "Quote", message: quote });
  }
  const [signature, signature2] = await Promise.all([quoteSignature(q), quoteSignature(q2)]);
  const payments = await Promise.allSettled([
    customer.writeContract({ ...target, functionName: "reserve", args: [q, signature], value: singleUnitPrice }),
    otherCustomer.writeContract({ ...target, functionName: "reserve", args: [q2, signature2], value: singleUnitPrice }),
  ]);
  assert.equal(payments.filter((result) => result.status === "fulfilled").length, 1);
  const winner = payments[0].status === "fulfilled" ? q : q2;
  assert.equal(await rpc.getBalance({ address }), singleUnitPrice);
  const newSinglePrice = singleUnitPrice + 30_000n;
  const newMultiPrice = multiUnitPrice + 20_000n;
  await assert.rejects(() => stranger.writeContract({
    ...target, functionName: "setReservationPrices", args: [newSinglePrice, newMultiPrice],
  }));
  await fixture.deployer.writeContract({ ...target, functionName: "setReservationPrices", args: [newSinglePrice, newMultiPrice] });
  assert.deepEqual(await rpc.readContract({ ...target, functionName: "getReservationPrices" }), [newSinglePrice, newMultiPrice, 2n]);
  assert.equal((await rpc.readContract({ ...target, functionName: "getReservation", args: [winner.id] })).amount, singleUnitPrice);

  const entity2 = toHex(105, { size: 32 });
  const replacement = { ...activation, entity: entity2, recipient: updatedReceiver, revision: 1n };
  await staff.writeContract({ ...target, functionName: "activate", args: [replacement, await activationSignature(replacement)], value: listingFee });
  assert.equal((await rpc.readContract({ ...target, functionName: "getListing", args: [slot] })).held, 1n);
  const prePayout = await rpc.getBalance({ address: bankReceiver });
  const decision = { id: winner.id, entity, bank, employee: employee.address, action: 0, deadline };
  async function decisionSignature(d: typeof decision) {
    return authorizer.signTypedData({ domain, types: decisionTypes, primaryType: "Decision", message: d });
  }
  const acceptSignature = await decisionSignature(decision);
  await assert.rejects(() => stranger.writeContract({ ...target, functionName: "decide", args: [decision, acceptSignature] }));
  await staff.writeContract({ ...target, functionName: "decide", args: [decision, acceptSignature] });
  assert.equal(await rpc.getBalance({ address: bankReceiver }), prePayout + singleUnitPrice);
  assert.equal(await rpc.getBalance({ address: updatedReceiver }), 0n);
  assert.equal(await rpc.getBalance({ address }), 0n);
  await assert.rejects(() => staff.writeContract({ ...target, functionName: "decide", args: [decision, acceptSignature] }));

  const entity3 = toHex(106, { size: 32 });
  const another = { ...replacement, entity: entity3, units: 2n, revision: 2n, committed: 1n };
  await staff.writeContract({ ...target, functionName: "activate", args: [another, await activationSignature(another)], value: listingFee });
  const staleQuote = { ...q, id: toHex(107, { size: 32 }), entity: entity3 };
  const staleSignature = await quoteSignature(staleQuote);
  await assert.rejects(() => customer.writeContract({ ...target, functionName: "reserve", args: [staleQuote, staleSignature], value: singleUnitPrice }));
  const refundQuote = { ...staleQuote, units: 2n, amount: newMultiPrice * 2n, pricingVersion: 2n };
  const refundSignature = await quoteSignature(refundQuote);
  await assert.rejects(() => customer.writeContract({
    ...target, functionName: "reserve", args: [refundQuote, refundSignature], value: newSinglePrice * 2n,
  }));
  await customer.writeContract({ ...target, functionName: "reserve", args: [refundQuote, refundSignature], value: refundQuote.amount });
  await assert.rejects(() => customer.writeContract({ ...target, functionName: "refundExpired", args: [refundQuote.id] }));
  const decline = { ...decision, id: refundQuote.id, entity: entity3, action: 1 };
  const buyerBefore = await rpc.getBalance({ address: buyer.address });
  await staff.writeContract({ ...target, functionName: "decide", args: [decline, await decisionSignature(decline)] });
  assert.equal(await rpc.getBalance({ address: buyer.address }), buyerBefore + refundQuote.amount);

  const expiryQuote = { ...refundQuote, id: toHex(108, { size: 32 }), units: 1n, amount: newSinglePrice };
  await customer.writeContract({ ...target, functionName: "reserve", args: [expiryQuote, await quoteSignature(expiryQuote)], value: expiryQuote.amount });
  await fixture.deployer.writeContract({ ...target, functionName: "setPaused", args: [true] });
  await network.provider.request({ method: "evm_increaseTime", params: [121] });
  await network.provider.request({ method: "evm_mine" });
  await customer.writeContract({ ...target, functionName: "refundExpired", args: [expiryQuote.id] });
  assert.equal(await rpc.getBalance({ address }), 0n);
  assert.equal((await rpc.readContract({ ...target, functionName: "getReservation", args: [expiryQuote.id] })).status, 3);
  await assert.rejects(() => customer.writeContract({ ...target, functionName: "refundExpired", args: [expiryQuote.id] }));
});
