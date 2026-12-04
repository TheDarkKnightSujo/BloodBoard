import { createWalletClient, http, parseEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getTreasuryWallet } from "../lib/banks";
import { paymentChain, paymentRpc, paymentsAddress } from "../lib/payments";
import { paymentsAbi } from "../lib/payments-abi";
import { compilePayments } from "./compile-payments";

async function main() {
  if (!process.argv.includes("--sepolia")) {
    if (process.argv.includes("--rabdi")) throw new Error("Rabdi disables contract creation.");
    compilePayments();
    console.info("Payment contract compiled. Run npm run payments:deploy:sepolia to deploy to the testnet.");
    return;
  }
  for (const file of [".env.local", ".env.payment-operator"]) {
    try { process.loadEnvFile(file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  const deployer = process.env.BLOODBOARD_PAYMENTS_DEPLOYER_KEY as Hex | undefined;
  const authorizer = process.env.BLOODBOARD_PAYMENTS_AUTHORIZER_KEY as Hex | undefined;
  const treasury = getTreasuryWallet();
  if (!deployer || !authorizer || !treasury) throw new Error("Configure a deployer, quote signer, and treasury.");
  const account = privateKeyToAccount(deployer);
  const signingAddress = privateKeyToAccount(authorizer).address;
  if (new Set([account.address, signingAddress, treasury].map((a) => a.toLowerCase())).size !== 3) {
    throw new Error("Use separate wallets for deploying, signing quotes, and receiving listing fees.");
  }
  const fee = parseEther(process.env.BLOODBOARD_TEST_LISTING_FEE ?? "0");
  const single = parseEther(process.env.BLOODBOARD_TEST_SINGLE_UNIT_PRICE ?? "0");
  const multi = parseEther(process.env.BLOODBOARD_TEST_MULTI_UNIT_PRICE ?? "0");
  const duration = Number(process.env.BLOODBOARD_TEST_HOLD_SECONDS ?? "0");
  if (single < multi || multi <= 0n) throw new Error("Set positive single and multi-unit prices, with the single price at least as high.");
  if (!process.argv.includes("--prices") && (fee <= 0n || !Number.isSafeInteger(duration) || duration <= 0)) {
    throw new Error("Set a positive testnet listing fee and hold duration.");
  }
  const rpc = paymentRpc();
  if (await rpc.getChainId() !== paymentChain.id) throw new Error("The endpoint is not Sepolia.");
  const wallet = createWalletClient({
    account, chain: rpc.chain, transport: http(process.env.BLOODBOARD_PAYMENTS_RPC_URL || undefined),
  });
  if (process.argv.includes("--prices")) {
    const address = paymentsAddress();
    if (!address) throw new Error("Configure the payment contract first.");
    const operator = await rpc.readContract({ address, abi: paymentsAbi, functionName: "operator" });
    if (operator.toLowerCase() !== account.address.toLowerCase()) throw new Error("Configured key is not the contract operator.");
    const hash = await wallet.writeContract({ address, abi: paymentsAbi, functionName: "setReservationPrices", args: [single, multi] });
    console.info("Submitted pricing transaction", hash);
    if ((await rpc.waitForTransactionReceipt({ hash })).status !== "success") throw new Error("Pricing update failed.");
    console.info("Reservation prices updated.");
    return;
  }
  const hash = await wallet.deployContract({
    abi: paymentsAbi, bytecode: compilePayments(), args: [treasury, signingAddress, fee, single, multi, BigInt(duration)],
  });
  console.info("Submitted deployment transaction", hash);
  const receipt = await rpc.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error("Testnet deployment failed.");
  console.info("Deployment transaction", hash);
  console.info("BLOODBOARD_PAYMENTS_CONTRACT=" + receipt.contractAddress);
  console.info("BLOODBOARD_PAYMENTS_START_BLOCK=" + receipt.blockNumber);
}

main().catch((error: unknown) => {
  console.error("Payment deployment step failed", error instanceof Error ? error.name : "");
  if (!process.argv.includes("--sepolia")) console.error(error);
  process.exitCode = 1;
});
