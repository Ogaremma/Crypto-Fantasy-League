// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { AccessControl } from "@openzeppelin/contracts/access/AccessControl.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { Pausable } from "@openzeppelin/contracts/utils/Pausable.sol";

/// @title CompetitionEscrow
/// @notice Audited-design USDC competition escrow for Crypto Fantasy League (Base Sepolia).
/// @dev Financial invariants:
///      1. USDC-only (no ETH deposits/mixing).
///      2. 5% platform fee (500 bps) applies to total gross competition funding (participant entries + admin contributions).
///      3. Remaining 95% of combined gross funding is available for competition prizes (including free-to-play admin-funded competitions).
///      4. Admins cannot arbitrarily withdraw participant or escrowed prize funds.
///      5. Settlement is one-shot (immutable once settled) and pull-based (claimPrize).
///      6. Cancelled competitions refund 100% of participant entries and 100% of admin contributions (0% platform fee retained).
contract CompetitionEscrow is AccessControl, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    bytes32 public constant COMPETITION_ADMIN_ROLE = keccak256("COMPETITION_ADMIN_ROLE");
    bytes32 public constant SETTLER_ROLE = keccak256("SETTLER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    uint256 public constant PLATFORM_FEE_BPS = 500; // 5%
    uint256 public constant BPS_DENOMINATOR = 10_000;

    enum Status {
        Upcoming,
        RegistrationOpen,
        RegistrationClosed,
        InProgress,
        Completed,
        Settled,
        Cancelled
    }

    enum Frequency {
        Daily,
        Weekly
    }

    struct Competition {
        uint256 id;
        string name;
        Frequency frequency;
        uint256 entryFee;
        uint256 minEntryStake;
        uint256 maxEntryStake;
        uint256 maxParticipants;
        uint256 currentParticipants;
        uint256 registrationOpensAt;
        uint256 registrationClosesAt;
        uint256 competitionStartsAt;
        uint256 competitionEndsAt;
        Status status;
        uint256 participantEntryPool; // gross participant entry fees / stakes
        uint256 platformFeeAccrued;   // 5% of combined gross funding (participantEntryPool + adminPrizePool)
        uint256 netParticipantPool;   // 95% of participantEntryPool (informational; total net prize pool = gross - platformFeeAccrued)
        uint256 adminPrizePool;       // gross admin prize contributions (100% refundable on cancel)
        uint256 totalDistributed;
        bytes32 resultHash;           // immutable keccak256 commitment to finalized scoring snapshot
        bool platformFeeClaimed;
    }

    IERC20 public immutable usdc;
    address public immutable platformFeeRecipient;
    uint256 public competitionCount;

    mapping(uint256 => Competition) private _competitions;
    mapping(uint256 => mapping(address => bool)) public hasEntered;
    mapping(uint256 => mapping(address => uint256)) public entrySquadId;
    mapping(uint256 => mapping(address => uint256)) public participantStake;
    mapping(uint256 => mapping(address => bool)) public refundClaimed;
    mapping(uint256 => mapping(address => uint256)) public adminContributions;
    mapping(address => uint256) public claimablePrizes;

    // Events
    event CompetitionCreated(
        uint256 indexed competitionId,
        string name,
        Frequency frequency,
        uint256 entryFee,
        uint256 maxParticipants,
        uint256 registrationOpensAt,
        uint256 registrationClosesAt,
        uint256 competitionStartsAt,
        uint256 competitionEndsAt
    );
    event CompetitionStatusUpdated(uint256 indexed competitionId, Status previousStatus, Status newStatus);
    event CompetitionEntered(
        uint256 indexed competitionId,
        address indexed participant,
        uint256 indexed squadId,
        uint256 entryFee,
        uint256 platformFee
    );
    event AdminPrizeContributed(
        uint256 indexed competitionId,
        address indexed administrator,
        uint256 amount
    );
    event CompetitionSettled(
        uint256 indexed competitionId,
        uint256 winnerCount,
        uint256 totalDistributed,
        bytes32 indexed resultHash
    );
    event PrizeAllocated(uint256 indexed competitionId, address indexed winner, uint256 amount);
    event PrizeClaimed(address indexed winner, uint256 amount);
    event PlatformFeeClaimed(uint256 indexed competitionId, address indexed recipient, uint256 amount);
    event CompetitionCancelled(uint256 indexed competitionId, address indexed cancelledBy);
    event EntryRefunded(uint256 indexed competitionId, address indexed participant, uint256 amount);
    event AdminContributionReclaimed(uint256 indexed competitionId, address indexed administrator, uint256 amount);

    // Errors
    error ZeroAddress();
    error InvalidConstructorAddress();
    error ZeroAmount();
    error InvalidSchedule();
    error InvalidMaxParticipants();
    error InvalidStakeBounds(uint256 minStake, uint256 maxStake);
    error InvalidStakeAmount(uint256 provided, uint256 minStake, uint256 maxStake);
    error CompetitionNotFound(uint256 competitionId);
    error InvalidStatusTransition(Status from, Status to);
    error RegistrationNotOpen(uint256 competitionId);
    error RegistrationWindowClosed(uint256 competitionId);
    error CompetitionFull(uint256 competitionId);
    error AlreadyEntered(uint256 competitionId, address participant);
    error InvalidSquadId();
    error AlreadySettled(uint256 competitionId);
    error InvalidSettlementInput();
    error DuplicateWinner(address winner);
    error NotAParticipant(uint256 competitionId, address account);
    error PayoutExceedsPool(uint256 requested, uint256 available);
    error TooManyWinners(uint256 provided, uint256 maxAllowed);
    error InvalidCutoffTie();
    error InvalidResultHash();
    error UnallocatedPoolDustTooLarge(uint256 dust, uint256 maxAllowedDust);
    error NothingToClaim();
    error RefundNotAvailable(uint256 competitionId);
    error RefundAlreadyClaimed(uint256 competitionId, address participant);

    constructor(address _usdc, address _platformFeeRecipient, address _superAdmin) {
        if (_usdc == address(0) || _platformFeeRecipient == address(0) || _superAdmin == address(0)) {
            revert ZeroAddress();
        }
        if (_platformFeeRecipient == _usdc || _superAdmin == _usdc || _platformFeeRecipient == _superAdmin) {
            revert InvalidConstructorAddress();
        }
        usdc = IERC20(_usdc);
        platformFeeRecipient = _platformFeeRecipient;

        _grantRole(DEFAULT_ADMIN_ROLE, _superAdmin);
        _grantRole(COMPETITION_ADMIN_ROLE, _superAdmin);
        _grantRole(SETTLER_ROLE, _superAdmin);
        _grantRole(PAUSER_ROLE, _superAdmin);
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    function getCompetition(uint256 competitionId) external view returns (Competition memory) {
        Competition memory comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        return comp;
    }

    function createCompetition(
        string calldata name,
        Frequency frequency,
        uint256 entryFee,
        uint256 maxParticipants,
        uint256 registrationOpensAt,
        uint256 registrationClosesAt,
        uint256 competitionStartsAt,
        uint256 competitionEndsAt
    ) external onlyRole(COMPETITION_ADMIN_ROLE) whenNotPaused returns (uint256 competitionId) {
        return _createCompetition(
            name,
            frequency,
            entryFee,
            entryFee,
            entryFee,
            maxParticipants,
            registrationOpensAt,
            registrationClosesAt,
            competitionStartsAt,
            competitionEndsAt
        );
    }

    /// @notice Create a flexible-stake competition enforcing explicit [minEntryStake, maxEntryStake] USDC bounds.
    function createFlexibleStakeCompetition(
        string calldata name,
        Frequency frequency,
        uint256 minEntryStake,
        uint256 maxEntryStake,
        uint256 maxParticipants,
        uint256 registrationOpensAt,
        uint256 registrationClosesAt,
        uint256 competitionStartsAt,
        uint256 competitionEndsAt
    ) external onlyRole(COMPETITION_ADMIN_ROLE) whenNotPaused returns (uint256 competitionId) {
        if (minEntryStake == 0 || maxEntryStake < minEntryStake) {
            revert InvalidStakeBounds(minEntryStake, maxEntryStake);
        }
        return _createCompetition(
            name,
            frequency,
            minEntryStake,
            minEntryStake,
            maxEntryStake,
            maxParticipants,
            registrationOpensAt,
            registrationClosesAt,
            competitionStartsAt,
            competitionEndsAt
        );
    }

    function _createCompetition(
        string calldata name,
        Frequency frequency,
        uint256 entryFee,
        uint256 minEntryStake,
        uint256 maxEntryStake,
        uint256 maxParticipants,
        uint256 registrationOpensAt,
        uint256 registrationClosesAt,
        uint256 competitionStartsAt,
        uint256 competitionEndsAt
    ) internal returns (uint256 competitionId) {
        if (maxParticipants < 2) revert InvalidMaxParticipants();
        if (
            registrationOpensAt >= registrationClosesAt ||
            registrationClosesAt > competitionStartsAt ||
            competitionStartsAt >= competitionEndsAt
        ) {
            revert InvalidSchedule();
        }

        competitionCount++;
        competitionId = competitionCount;

        _competitions[competitionId] = Competition({
            id: competitionId,
            name: name,
            frequency: frequency,
            entryFee: entryFee,
            minEntryStake: minEntryStake,
            maxEntryStake: maxEntryStake,
            maxParticipants: maxParticipants,
            currentParticipants: 0,
            registrationOpensAt: registrationOpensAt,
            registrationClosesAt: registrationClosesAt,
            competitionStartsAt: competitionStartsAt,
            competitionEndsAt: competitionEndsAt,
            status: Status.Upcoming,
            participantEntryPool: 0,
            platformFeeAccrued: 0,
            netParticipantPool: 0,
            adminPrizePool: 0,
            totalDistributed: 0,
            resultHash: bytes32(0),
            platformFeeClaimed: false
        });

        emit CompetitionCreated(
            competitionId,
            name,
            frequency,
            entryFee,
            maxParticipants,
            registrationOpensAt,
            registrationClosesAt,
            competitionStartsAt,
            competitionEndsAt
        );
    }

    function updateCompetitionStatus(
        uint256 competitionId,
        Status newStatus
    ) external onlyRole(COMPETITION_ADMIN_ROLE) whenNotPaused {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        Status prev = comp.status;

        bool valid = (prev == Status.Upcoming && newStatus == Status.RegistrationOpen) ||
            (prev == Status.RegistrationOpen && newStatus == Status.RegistrationClosed) ||
            (prev == Status.RegistrationClosed && newStatus == Status.InProgress) ||
            (prev == Status.InProgress && newStatus == Status.Completed);

        if (!valid) revert InvalidStatusTransition(prev, newStatus);

        comp.status = newStatus;
        emit CompetitionStatusUpdated(competitionId, prev, newStatus);
    }

    /// @notice Enter a fixed-fee competition by transferring exact USDC entryFee to escrow.
    function enterCompetition(
        uint256 competitionId,
        uint256 squadId
    ) external nonReentrant whenNotPaused {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        if (comp.minEntryStake != comp.maxEntryStake) {
            revert InvalidStakeAmount(comp.entryFee, comp.minEntryStake, comp.maxEntryStake);
        }
        _enterCompetition(comp, competitionId, squadId, comp.entryFee);
    }

    /// @notice Enter a competition with an explicit USDC stake within [minEntryStake, maxEntryStake].
    function enterCompetitionWithStake(
        uint256 competitionId,
        uint256 squadId,
        uint256 stakeAmount
    ) external nonReentrant whenNotPaused {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        _enterCompetition(comp, competitionId, squadId, stakeAmount);
    }

    function _enterCompetition(
        Competition storage comp,
        uint256 competitionId,
        uint256 squadId,
        uint256 stakeAmount
    ) internal {
        if (comp.status != Status.RegistrationOpen) revert RegistrationNotOpen(competitionId);
        if (block.timestamp < comp.registrationOpensAt || block.timestamp > comp.registrationClosesAt) {
            revert RegistrationWindowClosed(competitionId);
        }
        if (comp.currentParticipants >= comp.maxParticipants) revert CompetitionFull(competitionId);
        if (squadId == 0) revert InvalidSquadId();
        if (hasEntered[competitionId][msg.sender]) revert AlreadyEntered(competitionId, msg.sender);
        if (stakeAmount < comp.minEntryStake || stakeAmount > comp.maxEntryStake) {
            revert InvalidStakeAmount(stakeAmount, comp.minEntryStake, comp.maxEntryStake);
        }

        hasEntered[competitionId][msg.sender] = true;
        entrySquadId[competitionId][msg.sender] = squadId;
        participantStake[competitionId][msg.sender] = stakeAmount;
        comp.currentParticipants++;

        uint256 feeDelta = 0;
        if (stakeAmount > 0) {
            comp.participantEntryPool += stakeAmount;
            uint256 grossFunding = comp.participantEntryPool + comp.adminPrizePool;
            uint256 newTotalFee = (grossFunding * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
            feeDelta = newTotalFee - comp.platformFeeAccrued;
            comp.platformFeeAccrued = newTotalFee;
            comp.netParticipantPool =
                comp.participantEntryPool - ((comp.participantEntryPool * PLATFORM_FEE_BPS) / BPS_DENOMINATOR);

            usdc.safeTransferFrom(msg.sender, address(this), stakeAmount);
        }

        emit CompetitionEntered(competitionId, msg.sender, squadId, stakeAmount, feeDelta);
    }

    /// @notice Admin-funded prize pool contribution (5% platform fee applies to combined gross funding on settlement; 100% refundable on cancel).
    function contributeAdminPrize(
        uint256 competitionId,
        uint256 amount
    ) external onlyRole(COMPETITION_ADMIN_ROLE) nonReentrant whenNotPaused {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        if (amount == 0) revert ZeroAmount();
        if (comp.status == Status.Settled || comp.status == Status.Cancelled) {
            revert InvalidStatusTransition(comp.status, comp.status);
        }

        comp.adminPrizePool += amount;
        adminContributions[competitionId][msg.sender] += amount;
        uint256 grossFunding = comp.participantEntryPool + comp.adminPrizePool;
        comp.platformFeeAccrued = (grossFunding * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;

        usdc.safeTransferFrom(msg.sender, address(this), amount);

        emit AdminPrizeContributed(competitionId, msg.sender, amount);
    }

    /// @notice One-shot authorized settlement allocating prizes to verified top-50% participants.
    /// @dev Enforces on-chain:
    ///      - Base winner cap = max(1, currentParticipants / 2) (top 50%).
    ///      - Additional `cutoffTieCount` winners are allowed ONLY when the final `cutoffTieCount + 1`
    ///        winners share an identical equal payout (genuine equal-split cutoff tie).
    ///      - Integer-division rounding dust (`availablePool - sum(amounts)`) must be `< winners.length`
    ///        and is deterministically awarded to `winners[0]` so zero USDC is ever stranded in escrow.
    function settleCompetition(
        uint256 competitionId,
        address[] calldata winners,
        uint256[] calldata amounts,
        uint256 cutoffTieCount,
        bytes32 resultHash
    ) external onlyRole(SETTLER_ROLE) nonReentrant whenNotPaused {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        if (comp.status == Status.Settled) revert AlreadySettled(competitionId);
        if (comp.status != Status.Completed) revert InvalidStatusTransition(comp.status, Status.Settled);
        if (resultHash == bytes32(0)) revert InvalidResultHash();
        if (winners.length == 0 || winners.length != amounts.length) revert InvalidSettlementInput();
        if (comp.currentParticipants == 0) revert InvalidSettlementInput();

        uint256 baseWinnerCap = comp.currentParticipants <= 1 ? 1 : comp.currentParticipants / 2;
        uint256 maxAllowedWinners = baseWinnerCap + cutoffTieCount;
        if (winners.length > maxAllowedWinners || winners.length > comp.currentParticipants) {
            revert TooManyWinners(winners.length, maxAllowedWinners);
        }

        // If cutoffTieCount > 0, the final (cutoffTieCount + 1) winners MUST share identical equal payouts.
        if (cutoffTieCount > 0) {
            uint256 tiedGroupSize = cutoffTieCount + 1;
            if (winners.length < tiedGroupSize) revert InvalidCutoffTie();
            uint256 tiedStart = winners.length - tiedGroupSize;
            uint256 expectedTiedAmount = amounts[tiedStart];
            for (uint256 k = tiedStart + 1; k < winners.length; k++) {
                if (amounts[k] != expectedTiedAmount) revert InvalidCutoffTie();
            }
        }

        uint256 grossFunding = comp.participantEntryPool + comp.adminPrizePool;
        uint256 availablePool = grossFunding - comp.platformFeeAccrued;
        uint256 total = 0;

        for (uint256 i = 0; i < winners.length; i++) {
            address w = winners[i];
            uint256 amt = amounts[i];
            if (w == address(0) || amt == 0) revert InvalidSettlementInput();
            if (!hasEntered[competitionId][w]) revert NotAParticipant(competitionId, w);

            for (uint256 j = 0; j < i; j++) {
                if (winners[j] == w) revert DuplicateWinner(w);
            }

            total += amt;
        }

        if (total > availablePool) revert PayoutExceedsPool(total, availablePool);

        // Rounding dust must strictly be integer-division remainder (< winners.length).
        // Deterministically credit dust to winners[0] so zero funds are stranded in escrow.
        uint256 dust = availablePool - total;
        if (availablePool > 0 && dust >= winners.length) {
            revert UnallocatedPoolDustTooLarge(dust, winners.length - 1);
        }

        for (uint256 i = 0; i < winners.length; i++) {
            uint256 payout = amounts[i] + (i == 0 ? dust : 0);
            claimablePrizes[winners[i]] += payout;
            emit PrizeAllocated(competitionId, winners[i], payout);
        }

        comp.totalDistributed = availablePool;
        comp.resultHash = resultHash;
        comp.status = Status.Settled;

        emit CompetitionStatusUpdated(competitionId, Status.Completed, Status.Settled);
        emit CompetitionSettled(competitionId, winners.length, availablePool, resultHash);
    }

    /// @notice Pull-based prize withdrawal for settled competition winners.
    function claimPrize() external nonReentrant whenNotPaused {
        uint256 amount = claimablePrizes[msg.sender];
        if (amount == 0) revert NothingToClaim();

        claimablePrizes[msg.sender] = 0;
        usdc.safeTransfer(msg.sender, amount);

        emit PrizeClaimed(msg.sender, amount);
    }

    /// @notice Claim accrued 5% platform fee ONLY after competition settles (never touches prize pools).
    function claimPlatformFees(
        uint256 competitionId
    ) external onlyRole(COMPETITION_ADMIN_ROLE) nonReentrant whenNotPaused {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        if (comp.status != Status.Settled) revert InvalidStatusTransition(comp.status, Status.Settled);
        if (comp.platformFeeClaimed || comp.platformFeeAccrued == 0) revert NothingToClaim();

        uint256 feeAmount = comp.platformFeeAccrued;
        comp.platformFeeClaimed = true;

        usdc.safeTransfer(platformFeeRecipient, feeAmount);
        emit PlatformFeeClaimed(competitionId, platformFeeRecipient, feeAmount);
    }

    /// @notice Cancel an unsettled competition to unlock 100% participant refunds.
    function cancelCompetition(uint256 competitionId) external onlyRole(COMPETITION_ADMIN_ROLE) {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        if (comp.status == Status.Settled || comp.status == Status.Cancelled) {
            revert InvalidStatusTransition(comp.status, Status.Cancelled);
        }

        Status prev = comp.status;
        comp.status = Status.Cancelled;
        comp.platformFeeAccrued = 0;

        emit CompetitionStatusUpdated(competitionId, prev, Status.Cancelled);
        emit CompetitionCancelled(competitionId, msg.sender);
    }

    /// @notice Pull-based 100% entry fee refund for participants of a cancelled competition.
    function claimRefund(uint256 competitionId) external nonReentrant {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        if (comp.status != Status.Cancelled) revert RefundNotAvailable(competitionId);
        if (!hasEntered[competitionId][msg.sender]) revert NotAParticipant(competitionId, msg.sender);
        if (refundClaimed[competitionId][msg.sender]) revert RefundAlreadyClaimed(competitionId, msg.sender);

        refundClaimed[competitionId][msg.sender] = true;
        uint256 refundAmount = participantStake[competitionId][msg.sender];
        if (refundAmount > 0) {
            usdc.safeTransfer(msg.sender, refundAmount);
        }

        emit EntryRefunded(competitionId, msg.sender, refundAmount);
    }

    /// @notice Allows an admin contributor to reclaim their own prize contribution ONLY if the competition is cancelled.
    /// @dev Intentionally not gated by COMPETITION_ADMIN_ROLE so contributors whose role was later revoked cannot have funds trapped.
    function reclaimAdminContributionOnCancel(
        uint256 competitionId
    ) external nonReentrant {
        Competition storage comp = _competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        if (comp.status != Status.Cancelled) revert RefundNotAvailable(competitionId);

        uint256 amount = adminContributions[competitionId][msg.sender];
        if (amount == 0) revert NothingToClaim();

        adminContributions[competitionId][msg.sender] = 0;
        comp.adminPrizePool -= amount;
        usdc.safeTransfer(msg.sender, amount);

        emit AdminContributionReclaimed(competitionId, msg.sender, amount);
    }
}
