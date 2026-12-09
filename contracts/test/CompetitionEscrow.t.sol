// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test } from "forge-std/Test.sol";
import { CompetitionEscrow } from "../src/CompetitionEscrow.sol";
import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract TestUSDC is ERC20 {
    constructor() ERC20("USD Coin", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract CompetitionEscrowTest is Test {
    CompetitionEscrow escrow;
    TestUSDC usdc;

    address superAdmin = address(0xA1);
    address feeRecipient = address(0xFEE);
    address p1 = address(0x1);
    address p2 = address(0x2);
    address p3 = address(0x3);
    address p4 = address(0x4);
    address attacker = address(0xBAD);

    uint256 constant ENTRY_FEE = 10_000_000; // 10 USDC

    function setUp() public {
        usdc = new TestUSDC();
        escrow = new CompetitionEscrow(address(usdc), feeRecipient, superAdmin);

        usdc.mint(superAdmin, 1_000_000_000); // 1000 USDC
        usdc.mint(p1, 100_000_000);
        usdc.mint(p2, 100_000_000);
        usdc.mint(p3, 100_000_000);
        usdc.mint(p4, 100_000_000);
    }

    function _createOpenComp() internal returns (uint256 id) {
        vm.startPrank(superAdmin);
        id = escrow.createCompetition(
            "Weekly #1",
            CompetitionEscrow.Frequency.Weekly,
            ENTRY_FEE,
            10,
            block.timestamp,
            block.timestamp + 1 days,
            block.timestamp + 1 days,
            block.timestamp + 8 days
        );
        escrow.updateCompetitionStatus(id, CompetitionEscrow.Status.RegistrationOpen);
        vm.stopPrank();
    }

    function _enter(uint256 compId, address user, uint256 squadId) internal {
        vm.startPrank(user);
        usdc.approve(address(escrow), ENTRY_FEE);
        escrow.enterCompetition(compId, squadId);
        vm.stopPrank();
    }

    function _advanceToCompleted(uint256 id) internal {
        vm.startPrank(superAdmin);
        escrow.updateCompetitionStatus(id, CompetitionEscrow.Status.RegistrationClosed);
        escrow.updateCompetitionStatus(id, CompetitionEscrow.Status.InProgress);
        escrow.updateCompetitionStatus(id, CompetitionEscrow.Status.Completed);
        vm.stopPrank();
    }

    function testEntryPlatformFeeAndSeparateAdminContribution() public {
        uint256 id = _createOpenComp();
        _enter(id, p1, 101);
        _enter(id, p2, 102);

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 100_000_000);
        escrow.contributeAdminPrize(id, 100_000_000);
        vm.stopPrank();

        CompetitionEscrow.Competition memory c = escrow.getCompetition(id);
        assertEq(c.participantEntryPool, 20_000_000);
        assertEq(c.platformFeeAccrued, 1_000_000); // 5% of 20 USDC ONLY
        assertEq(c.netParticipantPool, 19_000_000);
        assertEq(c.adminPrizePool, 100_000_000);   // 0% fee
        assertEq(usdc.balanceOf(address(escrow)), 120_000_000);
    }

    function testOrdinaryTop50SettlementAndFeeClaim() public {
        uint256 id = _createOpenComp();
        _enter(id, p1, 1);
        _enter(id, p2, 2);
        _enter(id, p3, 3);
        _enter(id, p4, 4);

        // Net participant pool = 38 USDC + admin 20 USDC = 58 USDC; fee = 2 USDC
        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 20_000_000);
        escrow.contributeAdminPrize(id, 20_000_000);
        vm.stopPrank();

        _advanceToCompleted(id);

        // 4 participants -> top 50% cap = 2 winners
        address[] memory winners = new address[](2);
        winners[0] = p1;
        winners[1] = p2;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 35_000_000;
        amounts[1] = 23_000_000;

        vm.startPrank(superAdmin);
        escrow.settleCompetition(id, winners, amounts, 0);

        // Duplicate settlement reverts
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.AlreadySettled.selector, id));
        escrow.settleCompetition(id, winners, amounts, 0);

        escrow.claimPlatformFees(id);
        vm.stopPrank();

        assertEq(usdc.balanceOf(feeRecipient), 2_000_000);

        vm.prank(p1);
        escrow.claimPrize();
        vm.prank(p2);
        escrow.claimPrize();

        assertEq(usdc.balanceOf(p1), 100_000_000 - ENTRY_FEE + 35_000_000);
        assertEq(usdc.balanceOf(p2), 100_000_000 - ENTRY_FEE + 23_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testCutoffTieAndRoundingDustLeavesZeroStrandedFunds() public {
        uint256 id = _createOpenComp();
        _enter(id, p1, 1);
        _enter(id, p2, 2);
        _enter(id, p3, 3);
        _enter(id, p4, 4);

        // Net participant pool = 38 USDC + admin 62 USDC = 100 USDC exactly
        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 62_000_000);
        escrow.contributeAdminPrize(id, 62_000_000);
        vm.stopPrank();

        _advanceToCompleted(id);

        // 4 participants (base cap = 2), 3-way tie for 1st => cutoffTieCount = 1 (3 winners total)
        // 100_000_000 / 3 = 33_333_333 each (sum = 99_999_999, dust = 1 -> goes to winners[0])
        address[] memory winners = new address[](3);
        winners[0] = p1;
        winners[1] = p2;
        winners[2] = p3;
        uint256[] memory amounts = new uint256[](3);
        amounts[0] = 33_333_333;
        amounts[1] = 33_333_333;
        amounts[2] = 33_333_333;

        vm.startPrank(superAdmin);
        escrow.settleCompetition(id, winners, amounts, 1);
        escrow.claimPlatformFees(id);
        vm.stopPrank();

        assertEq(escrow.claimablePrizes(p1), 33_333_334); // includes 1 base-unit rounding dust
        assertEq(escrow.claimablePrizes(p2), 33_333_333);
        assertEq(escrow.claimablePrizes(p3), 33_333_333);

        vm.prank(p1);
        escrow.claimPrize();
        vm.prank(p2);
        escrow.claimPrize();
        vm.prank(p3);
        escrow.claimPrize();

        // Zero stranded USDC in contract!
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testRejectsExcessiveWinnersInvalidCutoffTieAndExcessiveDust() public {
        uint256 id = _createOpenComp();
        _enter(id, p1, 1);
        _enter(id, p2, 2);
        _enter(id, p3, 3);
        _enter(id, p4, 4);
        _advanceToCompleted(id); // availablePool = 38_000_000

        address[] memory w3 = new address[](3);
        w3[0] = p1;
        w3[1] = p2;
        w3[2] = p3;
        uint256[] memory a3 = new uint256[](3);
        a3[0] = 20_000_000;
        a3[1] = 10_000_000;
        a3[2] = 8_000_000;

        vm.startPrank(superAdmin);
        // 3 winners with cutoffTieCount = 0 exceeds top-50% cap of 2
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.TooManyWinners.selector, 3, 2));
        escrow.settleCompetition(id, w3, a3, 0);

        // Claiming cutoffTieCount = 1 when last 2 amounts (10 vs 8) are NOT equal reverts
        vm.expectRevert(CompetitionEscrow.InvalidCutoffTie.selector);
        escrow.settleCompetition(id, w3, a3, 1);

        // Underpaying pool by 10 USDC (dust = 10_000_000 >= 2) reverts
        address[] memory w2 = new address[](2);
        w2[0] = p1;
        w2[1] = p2;
        uint256[] memory underpaid = new uint256[](2);
        underpaid[0] = 18_000_000;
        underpaid[1] = 10_000_000;
        vm.expectRevert(
            abi.encodeWithSelector(CompetitionEscrow.UnallocatedPoolDustTooLarge.selector, 10_000_000, 1)
        );
        escrow.settleCompetition(id, w2, underpaid, 0);
        vm.stopPrank();
    }

    function testCancelRefundsParticipants100PercentAndReclaimsAdminContribution() public {
        uint256 id = _createOpenComp();
        _enter(id, p1, 1);

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 50_000_000);
        escrow.contributeAdminPrize(id, 50_000_000);
        escrow.cancelCompetition(id);
        escrow.reclaimAdminContributionOnCancel(id);
        vm.stopPrank();

        vm.prank(p1);
        escrow.claimRefund(id);

        vm.prank(p1);
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.RefundAlreadyClaimed.selector, id, p1));
        escrow.claimRefund(id);

        assertEq(usdc.balanceOf(p1), 100_000_000);
        assertEq(usdc.balanceOf(superAdmin), 1_000_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testRejectsZeroSquadIdDuplicateEntryAndUnauthorizedAccess() public {
        uint256 id = _createOpenComp();
        vm.startPrank(p1);
        usdc.approve(address(escrow), ENTRY_FEE * 2);
        vm.expectRevert(CompetitionEscrow.InvalidSquadId.selector);
        escrow.enterCompetition(id, 0);

        escrow.enterCompetition(id, 42);
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.AlreadyEntered.selector, id, p1));
        escrow.enterCompetition(id, 43);
        vm.stopPrank();

        vm.prank(attacker);
        vm.expectRevert();
        escrow.pause();

        vm.prank(superAdmin);
        escrow.pause();

        vm.startPrank(p2);
        usdc.approve(address(escrow), ENTRY_FEE);
        vm.expectRevert();
        escrow.enterCompetition(id, 99);
        vm.stopPrank();
    }
}
