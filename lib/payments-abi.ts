import { parseAbi } from "viem";

export const paymentsAbi = parseAbi([
  "struct Listing { bytes32 entity; bytes32 bank; address recipient; uint256 capacity; uint256 held; uint256 committed; uint256 expiresAt; uint256 revision; }",
  "struct Reservation { bytes32 slot; bytes32 entity; bytes32 bank; address buyer; address recipient; uint256 units; uint256 amount; uint256 deadline; uint8 status; }",
  "struct Activation { bytes32 slot; bytes32 entity; bytes32 bank; address employee; address recipient; uint256 units; uint256 revision; uint256 committed; uint256 expiresAt; uint256 deadline; }",
  "struct Quote { bytes32 id; bytes32 slot; bytes32 entity; address buyer; uint256 units; uint256 amount; uint256 pricingVersion; uint256 deadline; }",
  "struct Decision { bytes32 id; bytes32 entity; bytes32 bank; address employee; uint8 action; uint256 deadline; }",
  "constructor(address treasury_, address authorizer_, uint256 fee, uint256 single, uint256 multi, uint256 duration)",
  "function treasury() view returns (address)",
  "function authorizer() view returns (address)",
  "function listingFee() view returns (uint256)",
  "function operator() view returns (address)",
  "function getReservationPrices() view returns (uint256 single, uint256 multi, uint256 version)",
  "function setReservationPrices(uint256 single, uint256 multi)",
  "function holdDuration() view returns (uint256)",
  "function paused() view returns (bool)",
  "function getListing(bytes32 slot) view returns (Listing)",
  "function getReservation(bytes32 id) view returns (Reservation)",
  "function activatedEntity(bytes32 entity) view returns (bool)",
  "function activate(Activation a, bytes signature) payable",
  "function reserve(Quote q, bytes signature) payable",
  "function decide(Decision d, bytes signature)",
  "function refundExpired(bytes32 id)",
  "function setPaused(bool value)",
  "event ListingActivated(bytes32 indexed slot, bytes32 indexed entity, bytes32 indexed bank, address employee)",
  "event ListingClosed(bytes32 indexed slot, bytes32 indexed entity)",
  "event ReservationOpened(bytes32 indexed id, bytes32 indexed bank, address indexed buyer, bytes32 slot)",
  "event ReservationSettled(bytes32 indexed id, uint8 status, address recipient, uint256 amount)",
]);

export const activationTypes = { Activation: [
  { name: "slot", type: "bytes32" }, { name: "entity", type: "bytes32" },
  { name: "bank", type: "bytes32" }, { name: "employee", type: "address" },
  { name: "recipient", type: "address" }, { name: "units", type: "uint256" },
  { name: "revision", type: "uint256" }, { name: "committed", type: "uint256" },
  { name: "expiresAt", type: "uint256" }, { name: "deadline", type: "uint256" },
] } as const;
export const quoteTypes = { Quote: [
  { name: "id", type: "bytes32" }, { name: "slot", type: "bytes32" },
  { name: "entity", type: "bytes32" }, { name: "buyer", type: "address" },
  { name: "units", type: "uint256" }, { name: "amount", type: "uint256" },
  { name: "pricingVersion", type: "uint256" }, { name: "deadline", type: "uint256" },
] } as const;
export const decisionTypes = { Decision: [
  { name: "id", type: "bytes32" }, { name: "entity", type: "bytes32" }, { name: "bank", type: "bytes32" },
  { name: "employee", type: "address" }, { name: "action", type: "uint8" },
  { name: "deadline", type: "uint256" },
] } as const;
