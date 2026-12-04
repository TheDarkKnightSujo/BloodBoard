type WalletProvider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  isMetaMask?: boolean;
  providers?: WalletProvider[];
};

const networks = {
  rabdi: {
    chainId: "0x76edaf", chainName: "Arkiv Rabdi",
    nativeCurrency: { name: "Test GLM", symbol: "tGLM", decimals: 18 },
    rpcUrls: ["https://rpc.rabdi.db-chain.testnet.arkiv.network"],
    blockExplorerUrls: ["https://rabdi.explorer.arkiv.network"],
  },
  sepolia: {
    chainId: "0xaa36a7", chainName: "Sepolia",
    nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.sepolia.org"],
    blockExplorerUrls: ["https://sepolia.etherscan.io"],
  },
};
type WalletNetwork = keyof typeof networks;

export function walletError(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "code" in error && error.code === 4001) {
    return "The request was cancelled in MetaMask.";
  }
  return error instanceof Error ? error.message : fallback;
}

export async function connectMetaMask(expected?: string, network: WalletNetwork = "rabdi") {
  const target = networks[network];
  const ethereum = (window as Window & { ethereum?: WalletProvider }).ethereum;
  const provider = ethereum?.providers?.find((wallet) => wallet.isMetaMask) ?? ethereum;
  if (!provider?.isMetaMask) throw new Error("Open the bank portal in a browser profile with MetaMask enabled.");
  const addresses = await provider.request({ method: "eth_requestAccounts" });
  const address = Array.isArray(addresses) ? addresses[0] : null;
  if (typeof address !== "string" || !/^0x[0-9a-f]{40}$/i.test(address)) {
    throw new Error("Select your employee account in MetaMask.");
  }
  if (expected && address.toLowerCase() !== expected.toLowerCase()) {
    throw new Error("Switch MetaMask to your linked employee account and try again.");
  }
  if (await provider.request({ method: "eth_chainId" }) !== target.chainId) {
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: target.chainId }] });
    } catch (error) {
      if (!error || typeof error !== "object" || !("code" in error) || error.code !== 4902) throw error;
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [target],
      });
      if (await provider.request({ method: "eth_chainId" }) !== target.chainId) {
        await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: target.chainId }] });
      }
    }
  }
  return { address, provider };
}

export async function assertSelectedWallet(provider: WalletProvider, expected: string, network: WalletNetwork = "rabdi") {
  const accounts = await provider.request({ method: "eth_accounts" });
  if (!Array.isArray(accounts) || typeof accounts[0] !== "string" || accounts[0].toLowerCase() !== expected.toLowerCase()) {
    throw new Error("Your selected MetaMask account changed. Switch to your linked account.");
  }
  if (await provider.request({ method: "eth_chainId" }) !== networks[network].chainId) {
    throw new Error("Switch MetaMask to " + networks[network].chainName + " and try again.");
  }
}
