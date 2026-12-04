// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract BloodBoardPayments is EIP712, ReentrancyGuard {
    error InvalidRequest();
    error Unauthorized();
    error InventoryUnavailable();
    error PaymentFailed();

    struct Activation {
        bytes32 slot;
        bytes32 entity;
        bytes32 bank;
        address employee;
        address recipient;
        uint256 units;
        uint256 revision;
        uint256 committed;
        uint256 expiresAt;
        uint256 deadline;
    }

    struct Quote {
        bytes32 id;
        bytes32 slot;
        bytes32 entity;
        address buyer;
        uint256 units;
        uint256 amount;
        uint256 pricingVersion;
        uint256 deadline;
    }

    struct Decision {
        bytes32 id;
        bytes32 entity;
        bytes32 bank;
        address employee;
        uint8 action;
        uint256 deadline;
    }

    struct Listing {
        bytes32 entity;
        bytes32 bank;
        address recipient;
        uint256 capacity;
        uint256 held;
        uint256 committed;
        uint256 expiresAt;
        uint256 revision;
    }

    enum Status { None, Pending, Accepted, Refunded }

    struct Reservation {
        bytes32 slot;
        bytes32 entity;
        bytes32 bank;
        address buyer;
        address recipient;
        uint256 units;
        uint256 amount;
        uint256 deadline;
        Status status;
    }

    bytes32 private constant ACTIVATION_TYPEHASH = keccak256(
        "Activation(bytes32 slot,bytes32 entity,bytes32 bank,address employee,address recipient,uint256 units,uint256 revision,uint256 committed,uint256 expiresAt,uint256 deadline)"
    );
    bytes32 private constant QUOTE_TYPEHASH = keccak256(
        "Quote(bytes32 id,bytes32 slot,bytes32 entity,address buyer,uint256 units,uint256 amount,uint256 pricingVersion,uint256 deadline)"
    );
    bytes32 private constant DECISION_TYPEHASH = keccak256(
        "Decision(bytes32 id,bytes32 entity,bytes32 bank,address employee,uint8 action,uint256 deadline)"
    );

    address public immutable treasury;
    address public immutable authorizer;
    address public immutable operator;
    uint256 public immutable listingFee;
    uint256 private singleUnitPrice;
    uint256 private multiUnitPrice;
    uint256 private pricingVersion;
    uint256 public immutable holdDuration;
    bool public paused;

    mapping(bytes32 => Listing) private listings;
    mapping(bytes32 => Reservation) private reservations;
    mapping(bytes32 => bool) public activatedEntity;
    mapping(bytes32 => bool) public usedDecision;

    event ListingActivated(bytes32 indexed slot, bytes32 indexed entity, bytes32 indexed bank, address employee);
    event ListingClosed(bytes32 indexed slot, bytes32 indexed entity);
    event ReservationOpened(bytes32 indexed id, bytes32 indexed bank, address indexed buyer, bytes32 slot);
    event ReservationSettled(bytes32 indexed id, Status status, address recipient, uint256 amount);
    event CheckoutPaused(bool paused);
    event ReservationPricesChanged(uint256 singleUnitPrice, uint256 multiUnitPrice, uint256 version);

    constructor(address treasury_, address authorizer_, uint256 fee, uint256 single, uint256 multi, uint256 duration)
        EIP712("BloodBoardPayments", "1")
    {
        if (treasury_ == address(0) || authorizer_ == address(0) || fee == 0 || duration == 0)
            revert InvalidRequest();
        treasury = treasury_;
        authorizer = authorizer_;
        operator = msg.sender;
        listingFee = fee;
        _setReservationPrices(single, multi);
        holdDuration = duration;
    }

    function getListing(bytes32 slot) external view returns (Listing memory) {
        return listings[slot];
    }

    function getReservation(bytes32 id) external view returns (Reservation memory) {
        return reservations[id];
    }

    function getReservationPrices() external view returns (uint256 single, uint256 multi, uint256 version) {
        return (singleUnitPrice, multiUnitPrice, pricingVersion);
    }

    function setReservationPrices(uint256 single, uint256 multi) external {
        if (msg.sender != operator) revert Unauthorized();
        _setReservationPrices(single, multi);
    }

    function _setReservationPrices(uint256 single, uint256 multi) private {
        if (multi == 0 || single < multi) revert InvalidRequest();
        singleUnitPrice = single;
        multiUnitPrice = multi;
        pricingVersion++;
        emit ReservationPricesChanged(single, multi, pricingVersion);
    }

    function setPaused(bool value) external {
        if (msg.sender != operator) revert Unauthorized();
        paused = value;
        emit CheckoutPaused(value);
    }

    function activate(Activation calldata a, bytes calldata signature) external payable nonReentrant {
        if (paused || a.employee != msg.sender || msg.value != listingFee || a.slot == 0 || a.entity == 0 ||
            a.bank == 0 || a.recipient == address(0) || a.units == 0 || a.expiresAt <= block.timestamp ||
            activatedEntity[a.entity]) revert InvalidRequest();
        _authorize(keccak256(abi.encode(ACTIVATION_TYPEHASH, a)), a.deadline, signature);

        Listing storage stock = listings[a.slot];
        if ((stock.bank != 0 && stock.bank != a.bank) || stock.revision != a.revision ||
            stock.committed != a.committed || a.units < stock.held) revert InventoryUnavailable();

        activatedEntity[a.entity] = true;
        stock.entity = a.entity;
        stock.bank = a.bank;
        stock.recipient = a.recipient;
        stock.capacity = stock.committed + a.units;
        stock.expiresAt = a.expiresAt;
        stock.revision++;
        _pay(treasury, msg.value);
        emit ListingActivated(a.slot, a.entity, a.bank, msg.sender);
    }

    function reserve(Quote calldata q, bytes calldata signature) external payable nonReentrant {
        if (paused || q.buyer != msg.sender || q.units == 0 || q.id == 0 ||
            reservations[q.id].status != Status.None || q.pricingVersion != pricingVersion ||
            q.amount != (q.units == 1 ? singleUnitPrice : multiUnitPrice * q.units) ||
            msg.value != q.amount) revert InvalidRequest();
        _authorize(keccak256(abi.encode(QUOTE_TYPEHASH, q)), q.deadline, signature);

        Listing storage stock = listings[q.slot];
        if (stock.entity != q.entity || q.entity == 0 || stock.expiresAt <= block.timestamp ||
            stock.capacity - stock.held - stock.committed < q.units) revert InventoryUnavailable();

        uint256 end = block.timestamp + holdDuration;
        stock.held += q.units;
        reservations[q.id] = Reservation(
            q.slot, q.entity, stock.bank, msg.sender, stock.recipient, q.units, msg.value,
            end < stock.expiresAt ? end : stock.expiresAt, Status.Pending
        );
        emit ReservationOpened(q.id, stock.bank, msg.sender, q.slot);
    }

    // Actions 0 and 1 settle a reservation. Action 2 closes a listing slot.
    function decide(Decision calldata d, bytes calldata signature) external nonReentrant {
        if (d.employee != msg.sender || d.action > 2) revert Unauthorized();
        bytes32 digest = keccak256(abi.encode(DECISION_TYPEHASH, d));
        _authorize(digest, d.deadline, signature);
        if (usedDecision[digest]) revert InvalidRequest();
        usedDecision[digest] = true;

        if (d.action == 2) {
            Listing storage stock = listings[d.id];
            if (stock.entity == 0 || stock.entity != d.entity || stock.bank != d.bank) revert InvalidRequest();
            bytes32 entity = stock.entity;
            stock.entity = 0;
            stock.expiresAt = 0;
            stock.revision++;
            emit ListingClosed(d.id, entity);
            return;
        }
        Reservation storage r = reservations[d.id];
        if (r.entity != d.entity || r.bank != d.bank || (d.action == 0 && r.deadline <= block.timestamp))
            revert InvalidRequest();
        _settle(d.id, r, d.action == 0);
    }

    function refundExpired(bytes32 id) external nonReentrant {
        Reservation storage r = reservations[id];
        if (r.buyer != msg.sender || r.deadline > block.timestamp) revert Unauthorized();
        _settle(id, r, false);
    }

    function _settle(bytes32 id, Reservation storage r, bool accepted) private {
        if (r.status != Status.Pending) revert InvalidRequest();
        Listing storage stock = listings[r.slot];
        stock.held -= r.units;
        if (accepted) stock.committed += r.units;
        r.status = accepted ? Status.Accepted : Status.Refunded;
        address recipient = accepted ? r.recipient : r.buyer;
        _pay(recipient, r.amount);
        emit ReservationSettled(id, r.status, recipient, r.amount);
    }

    function _authorize(bytes32 digest, uint256 deadline, bytes calldata signature) private view {
        if (deadline < block.timestamp || ECDSA.recover(_hashTypedDataV4(digest), signature) != authorizer)
            revert Unauthorized();
    }

    function _pay(address recipient, uint256 amount) private {
        (bool ok,) = recipient.call{value: amount}("");
        if (!ok) revert PaymentFailed();
    }
}
