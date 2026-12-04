# BloodBoard staging checklist

Use a dedicated staging bank and employee MetaMask wallet. The public application reads stock owned by linked wallets of enabled employees at enrolled banks.

1. Run `npm run lint`, `npm run build`, and `npm run test:stock`.
2. Sign in at `/admin`, add the staging bank, and create a test employee assigned to it. Use **Copy code** to record the one-time access code privately. Sign out and confirm that anonymous requests to bank management, employee management, and stock writes return `401`.
3. Sign in as the new employee at `/bank`, select their own MetaMask account, and click **Connect MetaMask**. Approve the wallet-ownership message, confirm the saved address, then publish test stock using a past collection time and a future expiry. Approve the Rabdi transaction in MetaMask. Confirm that public search shows the correct count, component, bank, and confirmation time.
4. Update the same group and component. Confirm that exactly one listing with the new count is visible. Try making changes from two tabs and confirm the later submission prompts you to reload when its listing has changed.
5. Withdraw that listing from the bank portal. Refresh public search and confirm that the listing is gone. Verify the logged transaction on Rabdi.
6. Publish a separate listing with a short expiry. Check public search after the deadline and confirm through an authenticated Arkiv query that the chain stopped returning that entity.
7. In a staging environment with an unavailable RPC endpoint, confirm that public search shows an unavailable message and staff cannot submit an update. Restore access and confirm reads recover.
8. Keep an employee session open in a separate browser profile with MetaMask enabled. Sign in as admin, disable the employee, and verify that their earlier session loses portal access and their active listings no longer appear in public search.

Keep transaction IDs for create, replacement, and withdrawal. Also record the staging expiry time and resulting chain query. The local fixture covers app behaviour without submitting live testnet transactions.

## Paid listing and reservation rehearsal

1. Follow the README to configure the Sepolia payment contract. Fund the employee with Rabdi tGLM for stock writes and Sepolia ETH for payment transactions. Fund the buyer with Sepolia ETH and use a distinct bank receiving wallet. Record the initial Sepolia balances of the treasury, bank, and contract.
2. As the employee, publish a stock draft. Confirm the bank portal shows **Awaiting listing fee** and public search remains empty for that draft.
3. Pay the listing fee. Verify the activation receipt, the exact treasury credit, and the listing's appearance in search.
4. In a separate wallet, reserve the remaining units. Verify the escrow payment, the pending reservation on both dashboards, and the reduced quantity in search.
5. From the bank portal, accept the reservation and verify the bank receiving wallet was credited once. Save all four transaction hashes.
6. Repeat with a bank decline. Check the buyer received a refund, the bank balance stayed the same, and the still-active stock became reservable. Repeat with the hold expiring and let the buyer trigger the refund.
7. Test wrong wallets, wrong payment amounts, a duplicate activation, two buyers requesting the final unit, and a browser reload between signing and confirmation. Closing a listing must block new reservations while leaving settlement and refunds available.
