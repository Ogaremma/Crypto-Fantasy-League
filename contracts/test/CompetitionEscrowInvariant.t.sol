// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { StdInvariant } from "forge-std/StdInvariant.sol";
import { CompetitionEscrow } from "../src/CompetitionEscrow.sol";
import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract InvariantUSDC is ERC20 {
    constructor() ERC20("USD Coin", "USDC") {}
    function decimals() public pure override returns (uint8) { return 6; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

contract FalseReturnToken {
    function transfer(address, uint256) external pure returns (bool) { return false; }
    function transferFrom(address, address, uint256) external pure returns (bool) { return false; }
    function balanceOf(address) external pure returns (uint256) { return 0; }
}

contract EscrowHandler is Test {
    CompetitionEscrow public escrow;
    InvariantUSDC public usdc;
    address public superAdmin;
    address[] public actors;

    uint256 public totalDepositedToEscrow;
    uint256 public totalWithdrawnFromEscrow;

    constructor(CompetitionEscrow _escrow, InvariantUSDC _usdc, address _superAdmin) {
        escrow = _escrow;
        usdc = _usdc;
        superAdmin = _superAdmin;
        for (uint256 i = 1; i <= 6; i++) {
            address a = address(uint160(0x100 + i));
            actors.push(a);
            usdc.mint(a, 1_000_000_000_000);
        }
        usdc.mint(superAdmin, 10_000_000_000_000);
    }

    function createAndOpen(uint96 rawFee) external {
        uint256 fee = bound(uint256(rawFee), 0, 50_000_000);
        vm.startPrank(superAdmin);
        uint256 id = escrow.createCompetition(
            "Inv Comp",
            CompetitionEscrow.Frequency.Weekly,
            fee,
            10,
            block.timestamp,
            block.timestamp + 1 days,
            block.timestamp + 1 days,
            block.timestamp + 8 days
        );
        escrow.updateCompetitionStatus(id, CompetitionEscrow.Status.RegistrationOpen);
        vm.stopPrank();
    }

    function enter(uint256 compSeed, uint256 actorSeed, uint256 squadSeed) external {
        if (escrow.competitionCount() == 0) return;
        uint256 compId = (compSeed % escrow.competitionCount()) + 1;
        address actor = actors[actorSeed % actors.length];
        uint256 squadId = (squadSeed % 1000) + 1;

        CompetitionEscrow.Competition memory c = escrow.getCompetition(compId);
        if (c.status != CompetitionEscrow.Status.RegistrationOpen) return;
        if (escrow.hasEntered(compId, actor)) return;
        if (c.currentParticipants >= c.maxParticipants) return;

        vm.startPrank(actor);
        if (c.entryFee > 0) usdc.approve(address(escrow), c.entryFee);
        escrow.enterCompetition(compId, squadId);
        vm.stopPrank();

        totalDepositedToEscrow += c.entryFee;
    }

    function contribute(uint256 compSeed, uint96 rawAmount) external {
        if (escrow.competitionCount() == 0) return;
        uint256 compId = (compSeed % escrow.competitionCount()) + 1;
        uint256 amt = bound(uint256(rawAmount), 1_000_000, 100_000_000);
        CompetitionEscrow.Competition memory c = escrow.getCompetition(compId);
        if (c.status == CompetitionEscrow.Status.Settled || c.status == CompetitionEscrow.Status.Cancelled) return;

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), amt);
        escrow.contributeAdminPrize(compId, amt);
        vm.stopPrank();

        totalDepositedToEscrow += amt;
    }

    function cancelAndRefund(uint256 compSeed) external {
        if (escrow.competitionCount() == 0) return;
        uint256 compId = (compSeed % escrow.competitionCount()) + 1;
        CompetitionEscrow.Competition memory c = escrow.getCompetition(compId);
        if (c.status == CompetitionEscrow.Status.Settled || c.status == CompetitionEscrow.Status.Cancelled) return;

        vm.prank(superAdmin);
        escrow.cancelCompetition(compId);

        uint256 adminContrib = escrow.adminContributions(compId, superAdmin);
        if (adminContrib > 0) {
            vm.prank(superAdmin);
            escrow.reclaimAdminContributionOnCancel(compId);
            totalWithdrawnFromEscrow += adminContrib;
        }

        for (uint256 i = 0; i < actors.length; i++) {
            if (escrow.hasEntered(compId, actors[i]) && !escrow.refundClaimed(compId, actors[i])) {
                vm.prank(actors[i]);
                escrow.claimRefund(compId);
                totalWithdrawnFromEscrow += c.entryFee;
            }
        }
    }
}

contract CompetitionEscrowInvariantTest is StdInvariant, Test {
    CompetitionEscrow escrow;
    InvariantUSDC usdc;
    EscrowHandler handler;
    address superAdmin = address(0xA1);
    address feeRecipient = address(0xFEE);

    function setUp() public {
        usdc = new InvariantUSDC();
        escrow = new CompetitionEscrow(address(usdc), feeRecipient, superAdmin);
        handler = new EscrowHandler(escrow, usdc, superAdmin);
        targetContract(address(handler));
    }

    /// @notice Exact conservation of funds: escrow balance always equals deposits minus withdrawals.
    function invariant_ExactConservationOfUsdc() public view {
        assertEq(
            usdc.balanceOf(address(escrow)),
            handler.totalDepositedToEscrow() - handler.totalWithdrawnFromEscrow()
        );
    }

    /// @notice Fee invariant: for every competition, platformFee is 0 when cancelled and exactly 5% of combined gross otherwise.
    function invariant_FeeAccountingNeverDrifts() public view {
        uint256 count = escrow.competitionCount();
        for (uint256 id = 1; id <= count; id++) {
            CompetitionEscrow.Competition memory c = escrow.getCompetition(id);
            if (c.status == CompetitionEscrow.Status.Cancelled) {
                assertEq(c.platformFeeAccrued, 0);
            } else {
                uint256 gross = c.participantEntryPool + c.adminPrizePool;
                assertEq(c.platformFeeAccrued, (gross * 500) / 10_000);
                assertLe(c.platformFeeAccrued * 10_000, gross * 500);
            }
        }
    }

    /// @notice Malicious ERC-20 returning false on transferFrom is rejected by SafeERC20.
    function testMaliciousFalseReturningTokenRejected() public {
        FalseReturnToken badToken = new FalseReturnToken();
        CompetitionEscrow badEscrow = new CompetitionEscrow(address(badToken), feeRecipient, superAdmin);

        vm.startPrank(superAdmin);
        uint256 id = badEscrow.createCompetition(
            "MalToken",
            CompetitionEscrow.Frequency.Weekly,
            10_000_000,
            4,
            block.timestamp,
            block.timestamp + 1 days,
            block.timestamp + 1 days,
            block.timestamp + 8 days
        );
        badEscrow.updateCompetitionStatus(id, CompetitionEscrow.Status.RegistrationOpen);
        vm.stopPrank();

        vm.prank(address(0x999));
        vm.expectRevert();
        badEscrow.enterCompetition(id, 1);
    }
}
