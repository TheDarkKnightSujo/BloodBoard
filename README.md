# BloodBoard

BloodBoard is a testnet demo of blood bank inventory and reservations. It uses sample inventory and testnet funds. The app records stock on Arkiv Rabdi, handles listing fees and reservation escrow on Sepolia, and stores bank and employee records in PostgreSQL.

[Open the live BloodBoard demo](https://bloodboard-demo.vercel.app)

[Watch the recorded demo (MP4)](docs/BloodBoardDemo4k.mp4)

![BloodBoard search showing a sample listing and both reservation price tiers](docs/bloodboard-search.png)

## How the demo works

- **Admin** enrolls a blood bank, records its public payout wallet, and manages employee access.
- **Bank employee** links the bank’s wallet, publishes a stock draft on Rabdi, and activates the listing by paying the BloodBoard treasury on Sepolia.
- **User** searches without signing in and connects a wallet to reserve available units. The Sepolia contract holds the payment in escrow. When the bank accepts, the contract pays the bank. Declined or expired reservations can be refunded.

```mermaid
flowchart LR
    A["Admin enrolls bank and employee"] --> B["Employee publishes stock on Rabdi"]
    B --> C["Employee pays listing fee on Sepolia"]
    C --> D["User reserves stock and funds escrow"]
    D --> E["Bank accepts and receives payout"]
    D --> F["Decline or expiry allows a refund"]
```

## Hosted demo constraints

| Topic | What to expect |
| --- | --- |
| **Sample data** | Use the demo to explore the workflow with sample stock and testnet funds. Sample bank contact details are for demonstration. For actual blood availability, contact a blood bank directly. |
| **Public search** | Anyone can browse without signing in or connecting a wallet. Search covers red cells and platelets, with filters for blood group, component, and area. |
| **Staff access** | The hosted admin and bank portal require private access codes. The admin enrolls banks and creates employee accounts. An employee links a wallet to sign transactions. Each linked wallet belongs to one employee account in that deployment. |
| **Stock availability** | A listing appears in public search after the employee pays the activation fee and while units are available. Pending holds reduce the quantity other buyers can reserve. A listing expires at the earlier of the stock expiry or two hours after its last confirmation. Search can be empty between sample listings. The screenshot above shows a sample listing. |
| **Wallets and networks** | A bank employee needs **Rabdi tGLM** for publishing stock and **Sepolia ETH** for payments and gas. Buyers can use their own MetaMask account with Sepolia ETH for the reservation and gas. To find a reservation on another browser or computer, connect the same wallet that paid. |
| **Fees and payouts** | Activation costs **0.0001 Sepolia ETH** and goes to the treasury fixed in the current contract. A one-unit reservation costs **0.0022 Sepolia ETH**. Orders of two or more cost **0.002 Sepolia ETH per unit**. Network gas is extra. The bank receives the reservation amount when it accepts. |
| **Payment timing and refunds** | Review and pay within the quote window of up to **60 seconds**. Once funded, the reservation holds units for up to **5 minutes**, or until the listing expires if sooner. A bank decline can refund the buyer. After expiry, the buyer can use **Claim refund** in **My reservations** to submit a refund transaction. |
| **Payment history** | Recent transactions may take time to confirm and appear. Use **Refresh wallet reservations** to check again. |

[Read the hosted demo’s Sepolia contract](https://sepolia.etherscan.io/address/0x298a8d059ba401740341b61e8891770bda8e5d5f#readContract)

## Run locally

1. From the application directory, use Node.js 22 and run `npm ci`.
2. Create `.env.local` using `.env.example` as a reference. Set a new Arkiv access key for server reads and transaction preparation. Employees will fund their own wallets with tGLM.
3. Set `DATABASE_URL` to a PostgreSQL database. For local development, run `npm run db:local` in a separate terminal and use `postgresql://postgres:postgres@127.0.0.1:5433/postgres`. Run `npm run db:migrate` once against that database. The local database persists under `.bloodboard-db/`.
4. Configure an administrator as described below and start the app with `npm run dev`.
5. Sign in at `http://localhost:3000/admin`, add a blood bank, then create an employee assigned to that bank. Click **Copy code** and share the access code privately. The admin portal displays it once. The employee signs in at `http://localhost:3000/bank`, selects their own account in MetaMask, clicks **Connect MetaMask**, and approves the linking message. They approve later stock changes as Arkiv Rabdi transactions in their wallet.

## Add a blood bank

In the Admin portal, use **Add blood bank** to enter the bank’s name, city or area, phone number with country code, opening hours, and public payout wallet. The payout wallet is required when Sepolia checkout is enabled. After saving, the bank appears in **Assigned blood bank** and employees can publish stock under its name.

For an existing installation, `npm run db:migrate` imports banks listed in `BLOODBOARD_BANKS`. Keep the original IDs, inventory names, and payout addresses in that variable for the first migration so existing employee assignments and stock continue to work. The database stores the directory after the migration. This is an example of the legacy configuration:

```json
[
  {
    "id": "pilot",
    "inventoryName": "pilot-bank",
    "name": "Name confirmed by the pilot bank",
    "area": "Mumbai",
    "contact": "+912200000000",
    "hours": "Hours confirmed by the pilot bank",
    "receivingWallet": "0xBankPublicAddress"
  }
]
```

Employee wallets are stored as public addresses in the directory after a signed ownership check. Each employee manages stock posted by their linked wallet. Public search shows active stock from linked, enabled employees of enrolled banks.

## Configure the administrator

Choose a lowercase username for `BLOODBOARD_ADMIN_USERNAME`. Generate an administrator access code and a separate session-signing secret. Run the commands privately and keep their output out of logs and version control.

```sh
node -e "const c=require('node:crypto'); const code=c.randomBytes(32).toString('hex'); console.log('Admin code:',code); console.log('Admin code hash:',c.createHash('sha256').update(code).digest('hex'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Put the administrator code hash in `BLOODBOARD_ADMIN_CODE_HASH` and the second command's output in `BLOODBOARD_SESSION_SECRET`. Keep the plain administrator code for sign-in. The admin portal generates each employee's code once and stores its hash. Sessions last up to eight hours.

To remove an employee, select **Remove employee** beside their name in Admin and confirm. Their access is revoked on their next request, including any existing session. The account record remains in the **Removed employees** section.

Set `BLOODBOARD_TREASURY_WALLET` to the administrator's public treasury address if you want it displayed in the portal. Treasury setup is independent of admin sign-in and employee wallet linking. Stock transactions carry zero value and spend tGLM as network gas.

If the previous build had accounts in `BLOODBOARD_STAFF`, keep that variable for the first migration. `npm run db:migrate` imports existing accounts without altering ones already in the directory. Remove the legacy variable after the migration and have employees sign in again with their existing codes.

Set `BLOODBOARD_ORIGIN` to the site's exact origin without a trailing slash on hosted environments. Host over HTTPS so production session cookies can be sent. The default freshness window is 120 minutes after staff confirmation. Set `BLOODBOARD_FRESHNESS_MINUTES` to the schedule agreed with the pilot bank.

## Testnet listing fees and paid reservations

The testnet payment workflow uses **2 on-chain transactions to list stock** and **2 more to complete a paid reservation**. That is **4 transactions** from listing to an accepted reservation. Transaction 1 writes stock on **Arkiv Rabdi** and uses tGLM for gas. Transactions 2–4 run on **Sepolia** and use Sepolia ETH. Rabdi rejects custom contract deployments, so the fee and escrow contract runs on Sepolia. Without a configured payment contract, the app runs the availability-only flow.

| # | Who signs | What happens | Where the money goes |
|---|---|---|---|
| **1. Publish stock** | Bank employee, **Account 2** | Writes the stock and its expiry to Arkiv. BloodBoard keeps it hidden from public search until the listing fee is confirmed. | Account 2 pays network gas. No listing fee is transferred in this step. |
| **2. Activate the listing** | Bank employee, **Account 2** | Pays the listing fee and activates the listing for reservations. | **Listing fee → Account 3**, the BloodBoard treasury. Account 2 also pays gas. |
| **3. Request a reservation** | User | Pays the reservation amount. The reservation contract holds the requested units so another user can’t reserve them at the same time. | **Reservation amount → escrow contract.** The user also pays gas. |
| **4. Accept the reservation** | Authorized bank employee | The bank confirms it can fulfil the request. The contract confirms the reservation and releases the payment in the same transaction. | **Escrow → the blood bank’s designated receiving wallet.** The bank employee pays gas. |

Arkiv stock writes carry zero payment value, so the employee pays the listing fee in a separate transaction. The blood bank can designate a receiving wallet separate from the employee’s signing wallet. [Arkiv write transaction documentation](https://stage.docs.arkiv.network/json-rpc/mutating-entities/)

If the bank declines or the hold expires, step 4 becomes a refund transaction. The contract returns the reservation amount to the user and releases the held units. Expiry makes the refund available. A transaction still has to trigger it. The reservation contract tracks holds, and search reflects them without an extra Arkiv write for each hold.

Search displays the sample bank’s contact number. A funded reservation shows **Pending bank confirmation** while the bank decides.

### Enable paid listings on Sepolia

1. Set `BLOODBOARD_TREASURY_WALLET` to the dedicated testnet treasury. Run `npm run db:migrate` with any legacy bank configuration, including its payout addresses. When enrolling new banks in the Admin portal, enter each bank’s public payout wallet. Verify the bank and treasury addresses before enabling payments.
2. Configure `BLOODBOARD_PAYMENTS_DEPLOYER_KEY` in a private `.env.payment-operator` file and `BLOODBOARD_PAYMENTS_AUTHORIZER_KEY` in `.env.local`. Use separate test keys. Fund the deployer with Sepolia ETH and set `BLOODBOARD_PAYMENTS_RPC_URL` to a Sepolia RPC. Configure `BLOODBOARD_TEST_LISTING_FEE`, `BLOODBOARD_TEST_SINGLE_UNIT_PRICE`, and `BLOODBOARD_TEST_MULTI_UNIT_PRICE` in Sepolia ETH. Set `BLOODBOARD_TEST_HOLD_SECONDS` for the hold duration. Run `npm run payments:deploy` to compile without sending a transaction.
3. Run `npm run payments:deploy:sepolia` when ready to submit the testnet deployment. Copy the printed `BLOODBOARD_PAYMENTS_CONTRACT` and `BLOODBOARD_PAYMENTS_START_BLOCK` into the environment. Keep the deployer private key outside the running app's environment for operator actions. Restart the app with the contract address, block, and authorizer configured.
4. Publish and activate fresh drafts in the bank portal. Existing availability-only entries from before checkout was enabled need new paid drafts to appear in paid search. Buyers can inspect or refund their reservations from **My reservations**.

For a separate deployment, you can set `BLOODBOARD_PAYMENTS_HISTORY_RPC_URL` to a Sepolia endpoint that serves older transaction logs. The app uses it when the primary RPC has pruned the history needed to backfill reservations.

Enter the bank's remaining physical stock when publishing a draft, including units currently held and excluding units already committed. Each new activation incurs the listing fee and preserves existing holds and commitments. Closing a listing blocks new reservations while allowing existing requests to settle or refund. The contract deployer can pause checkout with `setPaused`. If the web app is unavailable, the buyer can call `refundExpired` directly once the hold expires.

The single-unit price applies to orders of one unit. The multi-unit price is charged for each unit in orders of two or more. To change those prices after deployment, update the two price variables locally and run `npm run payments:prices:sepolia` with the operator key available. Unpaid quotes at the prior pricing version require a fresh review. Funded reservations keep the original escrow amount.

## Verify before piloting

```sh
npm run lint
npm run build
npm run test:stock
npm run test:payments
```

The stock tests start the built app, isolated databases, a local Arkiv fixture, and a local EVM. They exercise permissions, wallet proofs, unpaid drafts, the four paid transactions, decline refunds, and the availability-only flow. The contract test also checks concurrent holds, recipient snapshots, expiry refunds, and replay rejection. These tests submit only to local fixtures.

Follow [the staging checklist](TESTING_WORKFLOW.md) with employee Rabdi wallets and test inventory before onboarding a bank. Use managed PostgreSQL for a hosted pilot and run the database migration before serving traffic. Ship operator logs to durable storage and monitor failed stock writes and unavailable reads.

[MIT license](LICENSE)
