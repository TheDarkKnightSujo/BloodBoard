import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Hex } from "viem";

const requireModule = createRequire(import.meta.url);
const solc: {
  compile(input: string, callbacks: { import(path: string): { contents: string } | { error: string } }): string;
} = requireModule("solc");

export function compilePayments(): Hex {
  const file = "BloodBoardPayments.sol";
  const input = {
    language: "Solidity",
    sources: { [file]: { content: readFileSync(new URL("../contracts/" + file, import.meta.url), "utf8") } },
    settings: {
      evmVersion: "cancun",
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["evm.bytecode.object"] } },
    },
  };
  const result = JSON.parse(solc.compile(JSON.stringify(input), {
    import(path) {
      try { return { contents: readFileSync(requireModule.resolve(path), "utf8") }; }
      catch { return { error: "Cannot load Solidity import " + path }; }
    },
  }));
  const errors = (result.errors ?? []).filter((error: { severity: string }) => error.severity === "error");
  if (errors.length) throw new Error(errors.map((error: { formattedMessage: string }) => error.formattedMessage).join("\n"));
  const bytecode = result.contracts?.[file]?.BloodBoardPayments?.evm.bytecode.object;
  if (typeof bytecode !== "string" || !/^[a-f0-9]+$/i.test(bytecode)) throw new Error("Compiler returned no payment bytecode.");
  return ("0x" + bytecode) as Hex;
}
