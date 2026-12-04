import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { type AddressInfo } from "node:net";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import {
  decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeEventTopics, hexToString,
  parseAbi, parseAbiParameters, parseTransaction, recoverTransactionAddress, toHex,
  type Address, type Hex, type TransactionSerialized,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const execute = parseAbi(["function execute((uint8 operation, bytes operationData)[] ops)"]);
const created = parseAbi(["event EntityCreated(bytes32 indexed entityKey, address indexed owner, uint64 expiresAt, uint8 creationFlags)"]);
const createParams = parseAbiParameters("(uint128 salt, uint64 expiresAt, uint64 minLifetime, uint8 creationFlags, (bytes32 name, uint8 typeId, bytes value)[] attributes)");
const deleteParams = parseAbiParameters("(bytes32 entityKey)");
const engine = "0x4400000000000000000000000000000000000044";
const bankIdentifier = "test-bank";
const resolveModule = createRequire(import.meta.url);

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

for (const paid of [false, true]) {
test(paid ? "all four paid stages through the app, Arkiv fixture and EVM" : "administrator onboarding and bank-scoped stock lifecycle over HTTP", { timeout: 60_000 }, async (context) => {
  const employeeWallet = privateKeyToAccount(generatePrivateKey());
  const { address: owner } = employeeWallet;
  const secondWallet = privateKeyToAccount(generatePrivateKey());
  const treasury = privateKeyToAccount(generatePrivateKey()).address;
  const buyerWallet = privateKeyToAccount(generatePrivateKey());
  const receivingWallet = privateKeyToAccount(generatePrivateKey()).address;
  const fixture = paid
    ? await (await import("./local-payment-chain.mjs")).localPayments(treasury, [owner, buyerWallet.address])
    : null;
  if (fixture) context.after(() => fixture.network.close());
  const admin = { role: "admin", name: "administrator", code: randomBytes(32).toString("hex") };
  const bank = {
    id: "testbank", inventoryName: bankIdentifier, name: "Test Bank", area: "Test Area",
    contact: "+912200000000", hours: "Test hours", receivingWallet: privateKeyToAccount(generatePrivateKey()).address,
  };
  const bankNamespaces = new Set([bank.inventoryName]);
  let block = 100n;
  let nonce = 0;
  let outage = false;
  let failEstimate = false;
  let stalePaymentLogHead = false;
  const batches: number[][] = [];
  const attributesTypes = { 2: "i32", 3: "u64", 8: "str" } as const;
  const rows = new Map<Hex, {
    key: Hex; owner: Hex; createdAt: Hex; expiresAt: Hex;
    attributes: { name: string; type: string; value: string }[];
  }>();
  const receipts = new Map<Hex, object>();
  const transactions = new Map<Hex, object>();
  const calls: string[] = [];
  const rpc = createServer(async (req, res) => {
    let id: number | undefined;
    res.setHeader("content-type", "application/json");
    const send = (result: unknown) => res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    const error = (message: string) => res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }));
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      id = body.id;
      calls.push(body.method);
      if (req.url === "/payments" && fixture) {
        if (body.method === "eth_getLogs" && stalePaymentLogHead) {
          return res.end(JSON.stringify({
            jsonrpc: "2.0", id,
            error: { code: -32602, message: "block range extends beyond current head block" },
          }));
        }
        return send(await fixture.network.provider.request({ method: body.method, params: body.params }));
      }
      switch (body.method) {
        case "eth_blockNumber": return send(toHex(block));
        case "eth_chainId": return send(toHex(7794095));
        case "eth_getTransactionCount": return send(toHex(nonce));
        case "eth_estimateGas":
          return failEstimate ? error("estimate rejected by fixture") : send(toHex(160_000));
        case "eth_fillTransaction": {
          const [tx] = body.params;
          return send({ tx: { ...tx, input: tx.data, chainId: toHex(7794095), type: "0x0", gasPrice: "0x1" } });
        }
        case "eth_gasPrice": return send("0x1");
        case "eth_getBlockByNumber": return send({ number: toHex(block), gasLimit: "0x1000000", gasUsed: "0x1" });
        case "arkiv_getEntity": return send(rows.get(body.params[0]) ?? null);
        case "arkiv_query": {
          if (outage) return error("fixture unavailable");
          const [query, options] = body.params;
          const namespace = /bankEns = str\('([^']+)'\)/.exec(query)?.[1];
          assert.ok(namespace && bankNamespaces.has(namespace), query);
          if (query.toLowerCase().includes("$owner = addr(" + secondWallet.address.toLowerCase() + ")")) {
            return send({ data: [], blockNumber: toHex(block) });
          }
          assert.ok(query.toLowerCase().includes("$owner = addr(" + owner.toLowerCase() + ")"), query);
          const group = /bloodGroup = str\('([^']+)'\)/.exec(query)?.[1];
          const component = /component = str\('([^']+)'\)/.exec(query)?.[1];
          const data = [...rows.values()].filter((row) =>
            BigInt(row.expiresAt) > block &&
            row.attributes.some((entry) => entry.name === "bankEns" && entry.value === namespace) &&
            (!group || row.attributes.some((entry) => entry.name === "bloodGroup" && entry.value === group)) &&
            (!component || row.attributes.some((entry) => entry.name === "component" && entry.value === component)),
          ).slice(Number(options.offset ?? 0), Number(options.offset ?? 0) + Number(options.limit ?? 100));
          return send({ data, blockNumber: toHex(block) });
        }
        case "eth_sendRawTransaction": {
          const signed: TransactionSerialized = body.params[0];
          const transaction = parseTransaction(signed);
          assert.equal((await recoverTransactionAddress({ serializedTransaction: signed })).toLowerCase(), owner.toLowerCase());
          assert.ok(typeof transaction.nonce === "number");
          assert.equal(transaction.nonce, nonce);
          assert.ok(transaction.data);
          const { args: [operations] } = decodeFunctionData({ abi: execute, data: transaction.data });
          batches.push(operations.map(({ operation }) => operation));
          nonce++;
          const hash = toHex(nonce, { size: 32 });
          block++;
          const blockHash = toHex(block, { size: 32 });
          transactions.set(hash, {
            hash, from: owner, to: engine, input: transaction.data, nonce: toHex(transaction.nonce),
            value: "0x0", blockHash, blockNumber: toHex(block), transactionIndex: "0x0", type: "0x0",
          });
          const logs = [];
          for (const op of operations) {
            if (op.operation === 5) {
              const [{ entityKey }] = decodeAbiParameters(deleteParams, op.operationData);
              assert.ok(rows.delete(entityKey));
              continue;
            }
            assert.equal(op.operation, 1);
            const [{ expiresAt, minLifetime, creationFlags, attributes }] = decodeAbiParameters(createParams, op.operationData);
            assert.equal(minLifetime, 0n);
            assert.ok(expiresAt > block);
            const entityKey = hash;
            rows.set(entityKey, {
              key: entityKey, owner, createdAt: toHex(block), expiresAt: toHex(expiresAt),
              attributes: attributes.map(({ name, typeId, value }) => {
                const type = attributesTypes[(typeId & 127) as keyof typeof attributesTypes];
                assert.ok(type);
                return { name: hexToString(name, { size: 32 }).replaceAll("\u0000", ""), type, value: type === "str" ? hexToString(value) : BigInt(value).toString() };
              }),
            });
            logs.push({
              address: engine, blockHash, blockNumber: toHex(block), transactionHash: hash,
              transactionIndex: "0x0", logIndex: "0x0", removed: false,
              topics: encodeEventTopics({ abi: created, eventName: "EntityCreated", args: { entityKey, owner } }),
              data: encodeAbiParameters(parseAbiParameters("uint64, uint8"), [expiresAt, creationFlags]),
            });
          }
          receipts.set(hash, {
            status: "0x1", type: "0x0", transactionHash: hash, transactionIndex: "0x0",
            blockHash, blockNumber: toHex(block), from: owner, to: engine, contractAddress: null,
            gasUsed: "0x100", cumulativeGasUsed: "0x100", effectiveGasPrice: "0x1", logs,
          });
          return send(hash);
        }
        case "eth_getTransactionReceipt": return send(receipts.get(body.params[0]) ?? null);
        case "eth_getTransactionByHash": return send(transactions.get(body.params[0]) ?? null);
        default: return error("Unsupported fixture RPC: " + body.method);
      }
    } catch (failure) {
      context.diagnostic(String(failure));
      return error("RPC fixture assertion failed");
    }
  });
  const rpcPort = await listen(rpc);
  context.after(() => { rpc.close(); });

  const portProbe = createServer();
  const port = await listen(portProbe);
  await new Promise<void>((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()));
  const base = "http://127.0.0.1:" + port;
  const db = await PGlite.create();
  const database = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 5 });
  await database.start();
  const databaseUrl = "postgresql://postgres:postgres@" + database.getServerConn() + "/postgres";
  const environment = {
    ...process.env,
    BLOODBOARD_ORIGIN: base,
    ARKIV_ACCESS_KEY: "local-fixture",
    BLOODBOARD_ARKIV_RPC_URL: "http://127.0.0.1:" + rpcPort,
    BLOODBOARD_BANKS: JSON.stringify([bank]),
    DATABASE_URL: databaseUrl,
    BLOODBOARD_ADMIN_USERNAME: admin.name,
    BLOODBOARD_ADMIN_CODE_HASH: createHash("sha256").update(admin.code).digest("hex"),
    BLOODBOARD_SESSION_SECRET: randomBytes(32).toString("hex"),
    BLOODBOARD_FRESHNESS_MINUTES: "20",
    BLOODBOARD_TREASURY_WALLET: treasury,
    BLOODBOARD_PAYMENTS_CONTRACT: fixture?.address ?? "",
    BLOODBOARD_PAYMENTS_START_BLOCK: fixture?.startBlock.toString() ?? "",
    BLOODBOARD_PAYMENTS_AUTHORIZER_KEY: fixture?.authorizerKey ?? "",
    BLOODBOARD_PAYMENTS_RPC_URL: fixture ? "http://127.0.0.1:" + rpcPort + "/payments" : "",
  };
  const oldCode = randomBytes(32).toString("hex");
  const legacy = {
    name: "legacyoperator", bankId: bank.id,
    codeHash: createHash("sha256").update(oldCode).digest("hex"),
  };
  async function migrate() {
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/migrate-employees.ts"], {
      windowsHide: true,
      env: { ...environment, BLOODBOARD_STAFF: JSON.stringify([legacy]) },
    });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk) => { output += chunk.toString(); });
    const [code] = await once(child, "close");
    assert.equal(code, 0, output);
  }
  try {
    await migrate();
    await migrate();
    const imported = await db.query<{ name: string }>("SELECT name FROM bloodboard_employees");
    assert.deepEqual(imported.rows, [{ name: legacy.name }]);
  } catch (error) {
    await database.stop();
    await db.close();
    throw error;
  }
  const app = spawn(process.execPath, [resolveModule.resolve("next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: environment,
  });
  let appOutput = "";
  app.stdout.on("data", (chunk) => { appOutput += chunk.toString(); });
  app.stderr.on("data", (chunk) => { appOutput += chunk.toString(); });
  context.after(async () => {
    if (app.exitCode === null && app.signalCode === null) {
      const exited = once(app, "exit");
      app.kill();
      await exited;
    }
    await database.stop();
    await db.close();
  });
  let cookie = "";
  async function request(path: string, method = "GET", body?: object, authenticated = false, origin = base) {
    return fetch(base + path, {
      method, headers: { Origin: origin, "Content-Type": "application/json", ...(authenticated ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12_000),
    });
  }

  try {
    let ready = false;
    for (let tries = 0; tries < 50 && app.exitCode === null; tries++) {
      try { ready = (await request("/bank")).ok; } catch {}
      if (ready) break;
      await delay(100);
    }
    assert.ok(ready, "Build the app before running the HTTP lifecycle test");
    const adminPage = await request("/admin");
    assert.equal(adminPage.status, 200);
    assert.match(await adminPage.text(), /Admin sign-in/);
    assert.equal((await request("/api/post-stock")).status, 401);
    assert.equal((await request("/api/post-stock", "POST", {})).status, 401);
    assert.equal((await request("/api/staff/session", "POST", admin, false, "https://example.test")).status, 403);
    assert.equal((await request("/api/staff/session", "POST", { ...admin, code: "0".repeat(64) })).status, 401);
    assert.equal((await request("/api/admin/employees", "POST", { name: "operator", bankId: bank.id })).status, 401);
    assert.equal((await request("/api/admin/banks", "POST", {})).status, 401);
    assert.equal((await request("/api/seed", "POST", {})).status, 404);
    assert.equal((await request("/donate")).status, 404);
    const legacyLogin = await request("/api/staff/session", "POST", { name: legacy.name, code: oldCode });
    assert.equal(legacyLogin.status, 200);
    const legacyCookie = (legacyLogin.headers.get("set-cookie") ?? "").split(";")[0];

    const adminLogin = await request("/api/staff/session", "POST", admin);
    assert.equal(adminLogin.status, 200);
    const adminCookie = (adminLogin.headers.get("set-cookie") ?? "").split(";")[0];
    cookie = adminCookie;
    const adminHtml = await (await request("/admin", "GET", undefined, true)).text();
    assert.match(adminHtml, /Blood bank administration/);
    assert.match(adminHtml, /Add blood bank/);
    assert.match(adminHtml, /Test Bank/);
    assert.equal((await request("/api/post-stock", "POST", {}, true)).status, 403);
    assert.equal((await request("/api/admin/employees", "POST", { name: "operator", bankId: "unknown" }, true)).status, 400);
    const details = {
      name: "New Branch", area: "New Area", contact: "+912200000001", hours: "Open 24 hours", receivingWallet,
    };
    assert.equal((await request("/api/admin/banks", "POST", details, true, "https://example.test")).status, 403);
    assert.equal((await request("/api/admin/banks", "POST", { ...details, contact: "123" }, true)).status, 400);
    assert.equal((await request("/api/admin/banks", "POST", { ...details, receivingWallet: treasury }, true)).status, 400);
    if (paid) {
      assert.equal((await request("/api/admin/banks", "POST", { ...details, receivingWallet: "" }, true)).status, 400);
    }
    const enrollment = await request("/api/admin/banks", "POST", details, true);
    assert.equal(enrollment.status, 201, await enrollment.clone().text());
    const { bank: addedBank } = await enrollment.json();
    assert.equal(addedBank.receivingWallet, receivingWallet);
    bankNamespaces.add(addedBank.inventoryName);
    const repeated = await request("/api/admin/banks", "POST", { ...details, name: "new branch" }, true);
    assert.equal(repeated.status, 409);
    const updatedAdminHtml = await (await request("/admin", "GET", undefined, true)).text();
    assert.match(updatedAdminHtml, /<option[^>]*>New Branch · New Area<\/option>/);
    const availableAreas = await (await request("/api/stock")).json();
    assert.ok(availableAreas.areas.includes(details.area));
    const newEmployee = { name: "operator", bankId: paid ? addedBank.id : bank.id };
    const provisioned = await request("/api/admin/employees", "POST", newEmployee, true);
    assert.equal(provisioned.status, 201);
    assert.equal(provisioned.headers.get("cache-control"), "no-store");
    const credentials = { role: "employee", name: newEmployee.name, code: (await provisioned.json()).code };
    assert.match(credentials.code, /^[a-f0-9]{64}$/);
    const stored = await db.query<{ code_hash: string; created_by: string }>("SELECT code_hash, created_by FROM bloodboard_employees WHERE name = $1", [credentials.name]);
    assert.equal(stored.rows[0].code_hash, createHash("sha256").update(credentials.code).digest("hex"));
    assert.equal(stored.rows[0].created_by, admin.name);
    assert.equal((await request("/api/admin/employees", "POST", newEmployee, true)).status, 409);
    assert.equal((await request("/api/staff/session", "POST", { ...credentials, role: "admin" })).status, 401);

    const login = await request("/api/staff/session", "POST", credentials);
    assert.equal(login.status, 200);
    const setCookie = login.headers.get("set-cookie") ?? "";
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=strict/i);
    cookie = setCookie.split(";")[0];
    assert.match(await (await request("/admin", "GET", undefined, true)).text(), /Admin access required/);
    assert.equal((await request("/api/admin/banks", "POST", details, true)).status, 403);
    assert.equal((await request("/api/admin/employees", "POST", { name: "other", bankId: bank.id }, true)).status, 403);
    assert.equal((await request("/api/admin/employees", "DELETE", { name: credentials.name }, true)).status, 403);
    assert.equal((await request("/api/post-stock", "POST", {}, true)).status, 409);
    assert.equal((await request("/api/staff/wallet", "POST", { address: treasury }, true)).status, 400);
    const link = await request("/api/staff/wallet", "POST", { address: owner }, true);
    assert.equal(link.status, 200);
    const { challenge, message } = await link.json();
    const wrongSignature = await privateKeyToAccount(generatePrivateKey()).signMessage({ message });
    assert.equal((await request("/api/staff/wallet", "PUT", { challenge, signature: wrongSignature }, true)).status, 403);
    const signature = await employeeWallet.signMessage({ message });
    assert.equal((await request("/api/staff/wallet", "PUT", { challenge, signature }, true)).status, 200);
    assert.match(await (await request("/bank", "GET", undefined, true)).text(), new RegExp(owner, "i"));
    assert.equal((await request("/api/post-stock", "POST", { bankId: "anotherbank" }, true)).status, 400);
    assert.equal((await request("/api/post-stock", "GET", undefined, true)).status, 200);

    const now = Math.floor(Date.now() / 1000);
    const first = {
      action: "publish", expectedKey: null, bloodGroup: "B-", component: "platelets",
      units: 4, collectedAt: now - 60, expiresAt: now + 301, operationId: randomUUID(),
    };
    const futureCollection = await request("/api/post-stock", "POST", { ...first, collectedAt: now + 60 }, true);
    assert.equal(futureCollection.status, 400);
    assert.match((await futureCollection.json()).error, /Collection time cannot be in the future/);
    const pastExpiry = await request("/api/post-stock", "POST", { ...first, expiresAt: now - 60 }, true);
    assert.equal(pastExpiry.status, 400);
    assert.match((await pastExpiry.json()).error, /Expiry must be in the future/);
    async function stock() {
      const response = await request("/api/stock?group=B-&component=platelets");
      assert.equal(response.status, 200);
      return (await response.json()).items;
    }
    async function publish(payload: object) {
      const response = await request("/api/post-stock", "POST", payload, true);
      assert.equal(response.status, 200, await response.clone().text());
      const prepared = await response.json();
      if (prepared.status === "confirmed") return prepared.key as string | null;
      assert.equal(prepared.status, "awaiting_signature");
      const tx = prepared.transaction as { from: Address; to: Address; data: Hex; gas: Hex; nonce: Hex; value: Hex };
      assert.equal(tx.from.toLowerCase(), owner.toLowerCase());
      assert.equal(tx.to.toLowerCase(), engine);
      assert.equal(tx.value, "0x0");
      const waiting = await request("/api/post-stock", "PATCH", { hash: toHex(999, { size: 32 }), ticket: prepared.ticket }, true);
      assert.equal(waiting.status, 202);
      const raw = await employeeWallet.signTransaction({
        type: "legacy", chainId: 7794095, to: tx.to, data: tx.data,
        gas: BigInt(tx.gas), nonce: Number(tx.nonce), value: 0n, gasPrice: 1n,
      });
      const rpcResponse = await fetch("http://127.0.0.1:" + rpcPort, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [raw] }),
      });
      const { result: hash } = await rpcResponse.json();
      assert.ok(hash);
      const confirmation = await request("/api/post-stock", "PATCH", { hash, ticket: prepared.ticket }, true);
      assert.equal(confirmation.status, 200, await confirmation.clone().text());
      return (await confirmation.json()).key as string | null;
    }
    const preparedOnly = await request("/api/post-stock", "POST", first, true);
    assert.equal(preparedOnly.status, 200, await preparedOnly.clone().text());
    assert.deepEqual(batches, []);
    const firstKey = await publish(first);
    const duplicateKey = await publish(first);
    assert.ok(firstKey);
    assert.equal(firstKey, duplicateKey);
    if (fixture) {
      assert.deepEqual(await stock(), []);
      const firstDraft = await db.query<{ draft_tx: string }>("SELECT draft_tx FROM bloodboard_listing_drafts WHERE entity_key = $1", [firstKey]);
      assert.ok(firstDraft.rows[0].draft_tx);
      const { rpc, chain, transport, listingFee, singleUnitPrice, multiUnitPrice, address } = fixture;
      const { createWalletClient } = await import("viem");
      async function payment(body: object, account = employeeWallet, authenticated = true) {
        const prepared = await request("/api/payments", "POST", body, authenticated);
        assert.equal(prepared.status, 200, await prepared.clone().text());
        const data = await prepared.json();
        const tx = data.transaction;
        const wallet = createWalletClient({ chain, transport, account });
        assert.equal(tx.from.toLowerCase(), account.address.toLowerCase());
        const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data, value: BigInt(tx.value) });
        const recorded = await request("/api/payments", "PATCH", { hash }, authenticated);
        assert.equal(recorded.status, 200, await recorded.clone().text());
        return { ...data, hash };
      }
      const initialTreasury = await rpc.getBalance({ address: treasury });
      const activate = await payment({ action: "activate", entity: firstKey });
      assert.equal(await rpc.getBalance({ address: treasury }), initialTreasury + listingFee);
      assert.equal((await request("/api/payments", "POST", { action: "activate", entity: firstKey }, true)).status, 409);
      const active = (await stock())[0];
      assert.equal(active.units, 4);
      assert.equal(active.bank.name, addedBank.name);
      assert.equal(active.reservation.singleUnitPrice, "0.00000000000033");
      assert.equal(active.reservation.multiUnitPrice, "0.0000000000003");
      const third = await payment({ action: "reserve", buyer: buyerWallet.address, slot: active.reservation.slot,
        entity: firstKey, units: 4 }, buyerWallet, false);
      assert.equal(await rpc.getBalance({ address }), multiUnitPrice * 4n);
      assert.deepEqual(await stock(), []);
      stalePaymentLogHead = true;
      const delayedPanel = await request("/api/payments", "GET", undefined, true);
      assert.equal(delayedPanel.status, 200, await delayedPanel.clone().text());
      const delayed = await delayedPanel.json();
      assert.equal(delayed.historyDelayed, true);
      assert.equal(delayed.listingFee, "0.0000000000001");
      assert.equal(delayed.drafts[0].visible, true);
      assert.equal(delayed.reservations[0].status, 1);
      stalePaymentLogHead = false;
      const buyerHistory = await request("/api/payments?buyer=" + buyerWallet.address);
      assert.equal(buyerHistory.status, 200, await buyerHistory.clone().text());
      const history = await buyerHistory.json();
      assert.equal(history.historyDelayed, false);
      assert.equal(history.reservations[0].status, 1);
      assert.equal(history.reservations[0].bank, addedBank.name);
      const fourth = await payment({ action: "accept", id: third.id });
      assert.equal(await rpc.getBalance({ address: receivingWallet }), multiUnitPrice * 4n);
      assert.equal(await rpc.getBalance({ address }), 0n);
      assert.equal(new Set([firstDraft.rows[0].draft_tx, activate.hash, third.hash, fourth.hash]).size, 4);
      assert.equal((await (await request("/api/payments?buyer=" + buyerWallet.address)).json()).reservations[0].status, 2);

      const restock = await publish({ ...first, units: 2, operationId: randomUUID() });
      assert.ok(restock);
      await payment({ action: "activate", entity: restock });
      const reopened = (await stock())[0];
      assert.equal(reopened.units, 2);
      const rejected = await payment({ action: "reserve", buyer: buyerWallet.address, slot: reopened.reservation.slot,
        entity: restock, units: 1 }, buyerWallet, false);
      const buyerBeforeRefund = await rpc.getBalance({ address: buyerWallet.address });
      await payment({ action: "decline", id: rejected.id });
      assert.equal(await rpc.getBalance({ address: buyerWallet.address }), buyerBeforeRefund + singleUnitPrice);
      assert.equal((await stock())[0].units, 2);
      assert.equal(await rpc.getBalance({ address }), 0n);
      return;
    }
    assert.equal((await stock())[0].units, 4);
    assert.deepEqual(batches, [[1]]);

    const operatorCookie = cookie;
    cookie = legacyCookie;
    const taken = await request("/api/staff/wallet", "POST", { address: owner }, true);
    assert.equal(taken.status, 200);
    const takenProof = await taken.json();
    const takenSignature = await employeeWallet.signMessage({ message: takenProof.message });
    assert.equal((await request("/api/staff/wallet", "PUT", { challenge: takenProof.challenge, signature: takenSignature }, true)).status, 409);
    const independent = await request("/api/staff/wallet", "POST", { address: secondWallet.address }, true);
    const independentProof = await independent.json();
    const independentSignature = await secondWallet.signMessage({ message: independentProof.message });
    assert.equal((await request("/api/staff/wallet", "PUT", { challenge: independentProof.challenge, signature: independentSignature }, true)).status, 200);
    assert.deepEqual((await (await request("/api/post-stock", "GET", undefined, true)).json()).items, []);
    assert.equal((await request("/api/post-stock", "POST", { ...first, expectedKey: firstKey, units: 6, operationId: randomUUID() }, true)).status, 409);
    cookie = operatorCookie;

    const correction = { ...first, units: 8, expectedKey: firstKey, operationId: randomUUID() };
    failEstimate = true;
    assert.equal((await request("/api/post-stock", "POST", correction, true)).status, 503);
    assert.equal((await stock())[0].units, 4);
    failEstimate = false;
    const correctedKey = await publish(correction);
    assert.ok(correctedKey);
    assert.deepEqual((await stock()).map((item: { units: number }) => item.units), [8]);
    assert.deepEqual(batches, [[1], [1, 5]]);

    const withdraw = { action: "withdraw", expectedKey: correctedKey, bloodGroup: first.bloodGroup, component: first.component, operationId: randomUUID() };
    assert.equal((await request("/api/post-stock", "POST", { ...withdraw, expectedKey: firstKey }, true)).status, 409);
    assert.equal(await publish(withdraw), null);
    assert.equal(await publish(withdraw), null);
    assert.deepEqual(await stock(), []);
    assert.deepEqual(batches, [[1], [1, 5], [5]]);

    const expiringKey = await publish({ ...first, operationId: randomUUID() });
    assert.equal((await stock()).length, 1);
    const expiringRow = rows.get(expiringKey as Hex);
    assert.ok(expiringRow);
    expiringRow.attributes = expiringRow.attributes.filter(({ name }) => name !== "confirmedAt");
    assert.equal((await stock())[0].confirmedAt, first.collectedAt);
    const conflictingOwner = toHex(45, { size: 20 });
    rows.set(toHex(45, { size: 32 }), {
      ...expiringRow, key: toHex(45, { size: 32 }), owner: conflictingOwner,
    });
    assert.equal((await stock()).length, 1);
    const collectedAtAttribute = expiringRow.attributes.find(({ name }) => name === "collectedAt");
    assert.ok(collectedAtAttribute);
    collectedAtAttribute.value = String(now - 1300);
    assert.deepEqual(await stock(), []);
    collectedAtAttribute.value = String(first.collectedAt);
    block = BigInt(expiringRow.expiresAt);
    assert.deepEqual(await stock(), []);
    outage = true;
    assert.equal((await request("/api/stock")).status, 503);
    const employeeCookie = cookie;
    cookie = adminCookie;
    assert.match(await (await request("/admin", "GET", undefined, true)).text(), /aria-label="Remove employee operator"/);
    assert.equal((await request("/api/admin/employees", "DELETE", { name: credentials.name }, true)).status, 200);
    const afterRemoval = await (await request("/admin", "GET", undefined, true)).text();
    assert.doesNotMatch(afterRemoval, /aria-label="Remove employee operator"/);
    assert.match(afterRemoval, /<summary[^>]*>Removed employees<\/summary>[\s\S]*?<li>operator/);
    const removed = await db.query<{ disabled_by: string }>(
      "SELECT disabled_by FROM bloodboard_employees WHERE name = $1 AND disabled_at IS NOT NULL", [credentials.name],
    );
    assert.equal(removed.rows[0]?.disabled_by, admin.name);
    cookie = employeeCookie;
    assert.equal((await request("/api/post-stock", "GET", undefined, true)).status, 401);
    assert.equal((await request("/api/post-stock", "POST", first, true)).status, 401);
    assert.equal((await request("/api/staff/session", "POST", credentials)).status, 401);
    assert.equal((await request("/api/staff/session", "DELETE", undefined, true)).status, 200);
  } catch (error) {
    context.diagnostic(appOutput.trim());
    context.diagnostic("RPC methods: " + calls.join(", "));
    throw error;
  }
});
}
