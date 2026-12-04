import { createHardhatRuntimeEnvironment } from "hardhat/hre";
import { createPublicClient, createWalletClient, custom, defineChain, toHex, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { paymentsAbi } from "../lib/payments-abi";
import { compilePayments } from "./compile-payments";

export async function localPayments(treasury: Address, funded: Address[] = []) {
  const env = await createHardhatRuntimeEnvironment({
    networks: { paymentTest: { type: "edr-simulated", chainType: "l1", chainId: 11155111 } },
  }, {}, process.cwd());
  const network = await env.network.create("paymentTest");
  const chain = defineChain({
    id: 11155111, name: "Local Sepolia fixture",
    nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: ["http://127.0.0.1"] } },
  });
  const transport = custom(network.provider);
  const rpc = createPublicClient({ chain, transport });
  const deployer = privateKeyToAccount(generatePrivateKey());
  const authorizerKey = generatePrivateKey();
  const authorizer = privateKeyToAccount(authorizerKey);
  const listingFee = 100_000n;
  const singleUnitPrice = 330_000n;
  const multiUnitPrice = 300_000n;
  const holdDuration = 120n;
  const sender = createWalletClient({ chain, transport, account: deployer });
  for (const address of [deployer.address, ...funded]) {
    await network.provider.request({ method: "hardhat_setBalance", params: [address, toHex(10n ** 20n)] });
  }
  const hash = await sender.deployContract({
    abi: paymentsAbi, bytecode: compilePayments(), args: [treasury, authorizer.address, listingFee, singleUnitPrice, multiUnitPrice, holdDuration],
  });
  const receipt = await rpc.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error("Could not deploy local payments fixture");
  return {
    network, chain, transport, rpc, deployer: sender, authorizer, authorizerKey, treasury, listingFee, singleUnitPrice, multiUnitPrice, holdDuration,
    address: receipt.contractAddress, startBlock: receipt.blockNumber,
  };
}
