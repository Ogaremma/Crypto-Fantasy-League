// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { IERC20 } from "./interfaces/IERC20.sol";

/// @notice Competition status enum
enum CompetitionStatus {
    Upcoming,
    RegistrationOpen,
    RegistrationClosed,
    InProgress,
    Completed,
    Settled,
    Cancelled
}

/// @notice Competition frequency
enum CompetitionFrequency {
    Daily,
    Weekly
}

/// @notice Competition data structure
struct Competition {
    uint256 id;
    string name;
    CompetitionFrequency frequency;
    uint256 entryFee;
    uint256 maxParticipants;
    uint256 currentParticipants;
    uint256 registrationOpensAt;
    uint256 registrationClosesAt;
    uint256 competitionStartsAt;
    uint256 competitionEndsAt;
    CompetitionStatus status;
    uint256 prizePool;
    uint256 platformFee;
}

/// @title CompetitionManager
/// @notice Manages fantasy crypto competitions with USDC entry fees
contract CompetitionManager {
    /// @notice User deposit balance
    mapping(address => uint256) userBalances;

    /// @notice USDC token contract
    IERC20 immutable usdc;

    /// @notice Platform fee recipient
    address immutable platformFeeRecipient;

    /// @notice Platform fee in basis points (500 = 5%)
    uint256 constant PLATFORM_FEE_BPS = 500;

    /// @notice All competitions
    mapping(uint256 => Competition) competitions;

    /// @notice User entries: competitionId => userAddress => squadId
    mapping(uint256 => mapping(address => uint256)) userEntries;

    /// @notice Competition counter
    uint256 competitionCount;

    /// @notice Events
    event CompetitionCreated(
        uint256 indexed competitionId,
        string name,
        CompetitionFrequency frequency,
        uint256 entryFee,
        uint256 registrationOpensAt,
        uint256 registrationClosesAt,
        uint256 competitionStartsAt,
        uint256 competitionEndsAt
    );

    event CompetitionEntered(uint256 indexed competitionId, address indexed user, uint256 squadId, uint256 entryFee);

    event Deposited(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event PlatformFeeCollected(uint256 competitionId, uint256 amount);
    event CompetitionStatusUpdated(uint256 indexed competitionId, CompetitionStatus status);

    error InsufficientBalance(uint256 required, uint256 available);
    error CompetitionNotFound(uint256 competitionId);
    error CompetitionNotOpen(uint256 competitionId);
    error CompetitionFull(uint256 competitionId);
    error AlreadyEntered(uint256 competitionId);
    error InvalidSquad(uint256 squadId);
    error ZeroAmount();
    error TransferFailed();
    error Unauthorized();

    constructor(address _usdc, address _platformFeeRecipient) {
        require(_usdc != address(0), "USDC address cannot be zero");
        require(_platformFeeRecipient != address(0), "Platform fee recipient cannot be zero");
        usdc = IERC20(_usdc);
        platformFeeRecipient = _platformFeeRecipient;
    }

    /// @notice Create a new competition (admin only)
    function createCompetition(
        string calldata name,
        CompetitionFrequency frequency,
        uint256 entryFee,
        uint256 maxParticipants,
        uint256 registrationOpensAt,
        uint256 registrationClosesAt,
        uint256 competitionStartsAt,
        uint256 competitionEndsAt
    ) external returns (uint256 competitionId) {
        // TODO: Add access control
        competitionCount++;
        competitionId = competitionCount;

        competitions[competitionId] = Competition({
            id: competitionId,
            name: name,
            frequency: frequency,
            entryFee: entryFee,
            maxParticipants: maxParticipants,
            currentParticipants: 0,
            registrationOpensAt: registrationOpensAt,
            registrationClosesAt: registrationClosesAt,
            competitionStartsAt: competitionStartsAt,
            competitionEndsAt: competitionEndsAt,
            status: CompetitionStatus.Upcoming,
            prizePool: 0,
            platformFee: 0
        });

        emit CompetitionCreated(
            competitionId,
            name,
            frequency,
            entryFee,
            registrationOpensAt,
            registrationClosesAt,
            competitionStartsAt,
            competitionEndsAt
        );
    }

    /// @notice Deposit USDC to platform balance (for testing)
    function deposit(uint256 amount) external {
        require(amount > 0, "Zero amount");
        userBalances[msg.sender] += amount;
        emit Deposited(msg.sender, amount);
    }

    /// @notice Deposit ETH to platform balance (payable)
    function depositETH() external payable {
        uint256 amount = msg.value;
        require(amount > 0, "Zero amount");
        userBalances[msg.sender] += amount;
        emit Deposited(msg.sender, amount);
    }

    /// @notice Withdraw USDC from platform balance
    function withdraw(uint256 amount) external {
        require(amount > 0, "Zero amount");
        require(userBalances[msg.sender] >= amount, "Insufficient balance");

        userBalances[msg.sender] -= amount;
        // In production: usdc.transfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// @notice Get user's platform balance
    function getUserBalance(address user) external view returns (uint256) {
        return userBalances[user];
    }

    /// @notice Get user's squad ID for a competition
    function getUserEntry(uint256 competitionId, address user) external view returns (uint256) {
        return userEntries[competitionId][user];
    }

    /// @notice Enter a competition using platform balance
    function enterCompetition(uint256 competitionId, uint256 squadId) external {
        Competition storage comp = competitions[competitionId];
        if (comp.id == 0) revert CompetitionNotFound(competitionId);
        if (comp.status != CompetitionStatus.RegistrationOpen) revert CompetitionNotOpen(competitionId);
        if (comp.currentParticipants >= comp.maxParticipants) revert CompetitionFull(competitionId);
        if (userEntries[competitionId][msg.sender] != 0) revert AlreadyEntered(competitionId);
        if (userBalances[msg.sender] < comp.entryFee) {
            revert InsufficientBalance(comp.entryFee, userBalances[msg.sender]);
        }

        // Deduct entry fee
        userBalances[msg.sender] -= comp.entryFee;

        // Calculate platform fee
        uint256 platformFee = (comp.entryFee * PLATFORM_FEE_BPS) / 10000;
        comp.platformFee += platformFee;
        comp.prizePool += comp.entryFee - platformFee;
        comp.currentParticipants++;

        // Record entry
        userEntries[competitionId][msg.sender] = squadId;

        emit CompetitionEntered(competitionId, msg.sender, squadId, comp.entryFee);
        if (platformFee > 0) {
            emit PlatformFeeCollected(competitionId, platformFee);
        }
    }

    /// @notice Get competition details
    function getCompetition(uint256 competitionId) external view returns (Competition memory) {
        require(competitions[competitionId].id != 0, "Competition not found");
        return competitions[competitionId];
    }

    /// @notice Update competition status (admin/oracle)
    function updateCompetitionStatus(uint256 competitionId, CompetitionStatus newStatus) external {
        // TODO: Add access control
        Competition storage comp = competitions[competitionId];
        require(comp.id != 0, "Competition not found");
        comp.status = newStatus;
        emit CompetitionStatusUpdated(competitionId, newStatus);
    }

    /// @notice Claim platform fees (admin only)
    function claimPlatformFees(uint256 competitionId) external {
        // TODO: Add access control
        Competition storage comp = competitions[competitionId];
        require(comp.id != 0, "Competition not found");
        require(comp.platformFee > 0, "No fees to claim");
        require(comp.status == CompetitionStatus.Settled, "Competition not settled");

        uint256 amount = comp.platformFee;
        comp.platformFee = 0;
        // In production: usdc.transfer(platformFeeRecipient, amount);
    }
}
