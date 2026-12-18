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

contract ReentrantERC20 is ERC20 {
    CompetitionEscrow public target;
    bool public attackArmed;
    bool public reentrancyBlocked;

    constructor() ERC20("Reentrant Token", "REENT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function armAttack(CompetitionEscrow _target) external {
        target = _target;
        attackArmed = true;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        if (attackArmed && address(target) != address(0)) {
            attackArmed = false;
            try target.claimPrize() {
                reentrancyBlocked = false;
            } catch {
                reentrancyBlocked = true;
            }
        }
        return super.transfer(to, value);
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
    bytes32 constant RESULT_HASH = keccak256("snapshot:comp-1:v1");

    function setUp() public {
        usdc = new TestUSDC();
        escrow = new CompetitionEscrow(address(usdc), feeRecipient, superAdmin);

        usdc.mint(superAdmin, 10_000_000_000); // 10,000 USDC
        usdc.mint(p1, 100_000_000);
        usdc.mint(p2, 100_000_000);
        usdc.mint(p3, 100_000_000);
        usdc.mint(p4, 100_000_000);
    }

    function _createOpenComp(uint256 entryFee) internal returns (uint256 id) {
        vm.startPrank(superAdmin);
        id = escrow.createCompetition(
            "Weekly #1",
            CompetitionEscrow.Frequency.Weekly,
            entryFee,
            10,
            block.timestamp,
            block.timestamp + 1 days,
            block.timestamp + 1 days,
            block.timestamp + 8 days
        );
        escrow.updateCompetitionStatus(id, CompetitionEscrow.Status.RegistrationOpen);
        vm.stopPrank();
    }

    function _enter(uint256 compId, address user, uint256 squadId, uint256 fee) internal {
        vm.startPrank(user);
        if (fee > 0) usdc.approve(address(escrow), fee);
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

    function testConstructorRejectsZeroAndDuplicateAddresses() public {
        vm.expectRevert(CompetitionEscrow.ZeroAddress.selector);
        new CompetitionEscrow(address(0), feeRecipient, superAdmin);

        vm.expectRevert(CompetitionEscrow.ZeroAddress.selector);
        new CompetitionEscrow(address(usdc), address(0), superAdmin);

        vm.expectRevert(CompetitionEscrow.ZeroAddress.selector);
        new CompetitionEscrow(address(usdc), feeRecipient, address(0));

        vm.expectRevert(CompetitionEscrow.InvalidConstructorAddress.selector);
        new CompetitionEscrow(address(usdc), superAdmin, superAdmin);

        vm.expectRevert(CompetitionEscrow.InvalidConstructorAddress.selector);
        new CompetitionEscrow(address(usdc), address(usdc), superAdmin);

        vm.expectRevert(CompetitionEscrow.InvalidConstructorAddress.selector);
        new CompetitionEscrow(address(usdc), feeRecipient, address(usdc));
    }

    function testEntryPlatformFeeAndAdminContributionCombinedGross() public {
        // 60 USDC participant entries + 40 USDC repeated admin contributions (25 + 15) = 100 USDC gross
        // -> 5 USDC platform fee (5%), 95 USDC net prize pool (never charged twice)
        uint256 id = _createOpenComp(30_000_000);
        _enter(id, p1, 101, 30_000_000);
        _enter(id, p2, 102, 30_000_000);

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 40_000_000);
        escrow.contributeAdminPrize(id, 25_000_000);
        escrow.contributeAdminPrize(id, 15_000_000);
        vm.stopPrank();

        CompetitionEscrow.Competition memory c = escrow.getCompetition(id);
        assertEq(c.participantEntryPool, 60_000_000);
        assertEq(c.adminPrizePool, 40_000_000);
        assertEq(c.platformFeeAccrued, 5_000_000); // 5% of 100 USDC combined gross
        assertEq((c.participantEntryPool + c.adminPrizePool) - c.platformFeeAccrued, 95_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 100_000_000);
    }

    function testOrdinaryTop50SettlementResultHashAndFeeClaim() public {
        uint256 id = _createOpenComp(ENTRY_FEE);
        _enter(id, p1, 1, ENTRY_FEE);
        _enter(id, p2, 2, ENTRY_FEE);
        _enter(id, p3, 3, ENTRY_FEE);
        _enter(id, p4, 4, ENTRY_FEE);

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 20_000_000);
        escrow.contributeAdminPrize(id, 20_000_000);
        vm.stopPrank();

        _advanceToCompleted(id);

        // Gross = 40 + 20 = 60 USDC -> 5% fee = 3 USDC, net prize pool = 57 USDC
        address[] memory winners = new address[](2);
        winners[0] = p1;
        winners[1] = p2;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 35_000_000;
        amounts[1] = 22_000_000;

        vm.startPrank(superAdmin);
        // Zero resultHash rejected
        vm.expectRevert(CompetitionEscrow.InvalidResultHash.selector);
        escrow.settleCompetition(id, winners, amounts, 0, bytes32(0));

        escrow.settleCompetition(id, winners, amounts, 0, RESULT_HASH);
        assertEq(escrow.getCompetition(id).resultHash, RESULT_HASH);

        // Duplicate settlement reverts
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.AlreadySettled.selector, id));
        escrow.settleCompetition(id, winners, amounts, 0, RESULT_HASH);

        escrow.claimPlatformFees(id);
        vm.stopPrank();

        assertEq(usdc.balanceOf(feeRecipient), 3_000_000);

        vm.prank(p1);
        escrow.claimPrize();
        // Duplicate claim reverts
        vm.prank(p1);
        vm.expectRevert(CompetitionEscrow.NothingToClaim.selector);
        escrow.claimPrize();

        vm.prank(p2);
        escrow.claimPrize();

        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testCutoffTieAndRoundingDustLeavesZeroStrandedFunds() public {
        uint256 id = _createOpenComp(ENTRY_FEE);
        _enter(id, p1, 1, ENTRY_FEE);
        _enter(id, p2, 2, ENTRY_FEE);
        _enter(id, p3, 3, ENTRY_FEE);
        _enter(id, p4, 4, ENTRY_FEE);

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 60_000_000);
        escrow.contributeAdminPrize(id, 60_000_000);
        vm.stopPrank();

        _advanceToCompleted(id);

        // Gross = 40 + 60 = 100 USDC -> 5% fee = 5 USDC, net prize pool = 95 USDC
        // 3-way tie: 95_000_000 / 3 = 31_666_666 remainder 2 -> winners[0] receives dust (+2)
        address[] memory winners = new address[](3);
        winners[0] = p1;
        winners[1] = p2;
        winners[2] = p3;
        uint256[] memory amounts = new uint256[](3);
        amounts[0] = 31_666_666;
        amounts[1] = 31_666_666;
        amounts[2] = 31_666_666;

        vm.startPrank(superAdmin);
        escrow.settleCompetition(id, winners, amounts, 1, RESULT_HASH);
        escrow.claimPlatformFees(id);
        vm.stopPrank();

        assertEq(usdc.balanceOf(feeRecipient), 5_000_000);
        assertEq(escrow.claimablePrizes(p1), 31_666_668);
        assertEq(escrow.claimablePrizes(p2), 31_666_666);
        assertEq(escrow.claimablePrizes(p3), 31_666_666);

        vm.prank(p1);
        escrow.claimPrize();
        vm.prank(p2);
        escrow.claimPrize();
        vm.prank(p3);
        escrow.claimPrize();

        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testFreeCompetitionWithAdminFundedPrizePoolIncursFivePercentFee() public {
        uint256 id = _createOpenComp(0);
        _enter(id, p1, 1, 0);
        _enter(id, p2, 2, 0);

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 50_000_000);
        escrow.contributeAdminPrize(id, 50_000_000);
        vm.stopPrank();

        _advanceToCompleted(id);

        // Gross = 50 USDC admin-only -> 5% fee = 2.50 USDC, net prize pool = 47.50 USDC
        address[] memory winners = new address[](1);
        winners[0] = p1;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 47_500_000;

        vm.startPrank(superAdmin);
        escrow.settleCompetition(id, winners, amounts, 0, RESULT_HASH);
        escrow.claimPlatformFees(id);
        vm.stopPrank();

        assertEq(usdc.balanceOf(feeRecipient), 2_500_000);

        vm.prank(p1);
        escrow.claimPrize();
        assertEq(usdc.balanceOf(p1), 147_500_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testRejectsExcessiveWinnersInvalidCutoffTieAndExcessiveDust() public {
        uint256 id = _createOpenComp(ENTRY_FEE);
        _enter(id, p1, 1, ENTRY_FEE);
        _enter(id, p2, 2, ENTRY_FEE);
        _enter(id, p3, 3, ENTRY_FEE);
        _enter(id, p4, 4, ENTRY_FEE);
        _advanceToCompleted(id);

        address[] memory w3 = new address[](3);
        w3[0] = p1;
        w3[1] = p2;
        w3[2] = p3;
        uint256[] memory a3 = new uint256[](3);
        a3[0] = 20_000_000;
        a3[1] = 10_000_000;
        a3[2] = 8_000_000;

        vm.startPrank(superAdmin);
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.TooManyWinners.selector, 3, 2));
        escrow.settleCompetition(id, w3, a3, 0, RESULT_HASH);

        vm.expectRevert(CompetitionEscrow.InvalidCutoffTie.selector);
        escrow.settleCompetition(id, w3, a3, 1, RESULT_HASH);

        address[] memory w2 = new address[](2);
        w2[0] = p1;
        w2[1] = p2;
        uint256[] memory underpaid = new uint256[](2);
        underpaid[0] = 18_000_000;
        underpaid[1] = 10_000_000;
        vm.expectRevert(
            abi.encodeWithSelector(CompetitionEscrow.UnallocatedPoolDustTooLarge.selector, 10_000_000, 1)
        );
        escrow.settleCompetition(id, w2, underpaid, 0, RESULT_HASH);
        vm.stopPrank();
    }

    function testCancelRefundsParticipants100PercentAndReclaimsAdminContribution() public {
        uint256 id = _createOpenComp(ENTRY_FEE);
        _enter(id, p1, 1, ENTRY_FEE);

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 50_000_000);
        escrow.contributeAdminPrize(id, 50_000_000);
        escrow.cancelCompetition(id);
        assertEq(escrow.getCompetition(id).platformFeeAccrued, 0);
        vm.expectRevert(
            abi.encodeWithSelector(
                CompetitionEscrow.InvalidStatusTransition.selector,
                CompetitionEscrow.Status.Cancelled,
                CompetitionEscrow.Status.Settled
            )
        );
        escrow.claimPlatformFees(id);
        escrow.reclaimAdminContributionOnCancel(id);
        // Duplicate admin refund reverts
        vm.expectRevert(CompetitionEscrow.NothingToClaim.selector);
        escrow.reclaimAdminContributionOnCancel(id);
        vm.stopPrank();

        vm.prank(p1);
        escrow.claimRefund(id);

        vm.prank(p1);
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.RefundAlreadyClaimed.selector, id, p1));
        escrow.claimRefund(id);

        assertEq(usdc.balanceOf(p1), 100_000_000);
        assertEq(usdc.balanceOf(superAdmin), 10_000_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testRevokedAdminCanStillReclaimContributionOnCancel() public {
        address delegatedAdmin = makeAddr("delegatedAdmin");
        usdc.mint(delegatedAdmin, 40_000_000);

        uint256 id = _createOpenComp(ENTRY_FEE);
        _enter(id, p1, 1, ENTRY_FEE);

        bytes32 adminRole = escrow.COMPETITION_ADMIN_ROLE();
        vm.prank(superAdmin);
        escrow.grantRole(adminRole, delegatedAdmin);

        vm.startPrank(delegatedAdmin);
        usdc.approve(address(escrow), 40_000_000);
        escrow.contributeAdminPrize(id, 40_000_000);
        vm.stopPrank();

        // Revoke delegatedAdmin before cancelling — funds must NOT be trapped
        vm.startPrank(superAdmin);
        escrow.revokeRole(adminRole, delegatedAdmin);
        escrow.cancelCompetition(id);
        vm.stopPrank();

        vm.prank(delegatedAdmin);
        escrow.reclaimAdminContributionOnCancel(id);

        vm.prank(p1);
        escrow.claimRefund(id);

        assertEq(usdc.balanceOf(delegatedAdmin), 40_000_000);
        assertEq(usdc.balanceOf(p1), 100_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testReentrancyBlockedOnClaimPrize() public {
        ReentrantERC20 malToken = new ReentrantERC20();
        CompetitionEscrow malEscrow = new CompetitionEscrow(address(malToken), feeRecipient, superAdmin);
        malToken.mint(p1, 50_000_000);
        malToken.mint(p2, 50_000_000);

        vm.startPrank(superAdmin);
        uint256 id = malEscrow.createCompetition(
            "Reent Test",
            CompetitionEscrow.Frequency.Weekly,
            ENTRY_FEE,
            4,
            block.timestamp,
            block.timestamp + 1 days,
            block.timestamp + 1 days,
            block.timestamp + 8 days
        );
        malEscrow.updateCompetitionStatus(id, CompetitionEscrow.Status.RegistrationOpen);
        vm.stopPrank();

        vm.startPrank(p1);
        malToken.approve(address(malEscrow), ENTRY_FEE);
        malEscrow.enterCompetition(id, 1);
        vm.stopPrank();

        vm.startPrank(p2);
        malToken.approve(address(malEscrow), ENTRY_FEE);
        malEscrow.enterCompetition(id, 2);
        vm.stopPrank();

        vm.startPrank(superAdmin);
        malEscrow.updateCompetitionStatus(id, CompetitionEscrow.Status.RegistrationClosed);
        malEscrow.updateCompetitionStatus(id, CompetitionEscrow.Status.InProgress);
        malEscrow.updateCompetitionStatus(id, CompetitionEscrow.Status.Completed);

        address[] memory winners = new address[](1);
        winners[0] = p1;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 19_000_000;
        malEscrow.settleCompetition(id, winners, amounts, 0, RESULT_HASH);
        vm.stopPrank();

        malToken.armAttack(malEscrow);
        vm.prank(p1);
        malEscrow.claimPrize();
        assertTrue(malToken.reentrancyBlocked());
    }

    function testFuzzFeeAndSettlementAccounting(uint96 rawEntryFee, uint96 rawAdminPrize) public {
        uint256 fee = bound(uint256(rawEntryFee), 1_000_000, 1_000_000_000_000); // 1 to 1,000,000 USDC
        uint256 adminPrize = bound(uint256(rawAdminPrize), 0, 1_000_000_000_000);

        usdc.mint(p1, fee);
        usdc.mint(p2, fee);
        if (adminPrize > 0) usdc.mint(superAdmin, adminPrize);

        uint256 id = _createOpenComp(fee);
        _enter(id, p1, 1, fee);
        _enter(id, p2, 2, fee);

        if (adminPrize > 0) {
            vm.startPrank(superAdmin);
            usdc.approve(address(escrow), adminPrize);
            escrow.contributeAdminPrize(id, adminPrize);
            vm.stopPrank();
        }

        _advanceToCompleted(id);

        CompetitionEscrow.Competition memory c = escrow.getCompetition(id);
        uint256 gross = c.participantEntryPool + c.adminPrizePool;
        assertEq(c.platformFeeAccrued, (gross * 500) / 10_000);
        uint256 pool = gross - c.platformFeeAccrued;

        address[] memory winners = new address[](1);
        winners[0] = p1;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = pool;

        vm.startPrank(superAdmin);
        escrow.settleCompetition(id, winners, amounts, 0, RESULT_HASH);
        if (c.platformFeeAccrued > 0) escrow.claimPlatformFees(id);
        vm.stopPrank();

        vm.prank(p1);
        escrow.claimPrize();
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testRejectsZeroSquadIdDuplicateEntryAndUnauthorizedAccess() public {
        uint256 id = _createOpenComp(ENTRY_FEE);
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

    function testFlexibleStakeBoundsFeeIsolationSettlementAnd100PctRefund() public {
        // 1. Flexible-stake competition [5 USDC .. 50 USDC]
        vm.startPrank(superAdmin);
        uint256 id = escrow.createFlexibleStakeCompetition(
            "Flex Weekly #1",
            CompetitionEscrow.Frequency.Weekly,
            5_000_000,
            50_000_000,
            10,
            block.timestamp,
            block.timestamp + 1 days,
            block.timestamp + 1 days,
            block.timestamp + 8 days
        );
        escrow.updateCompetitionStatus(id, CompetitionEscrow.Status.RegistrationOpen);
        vm.stopPrank();

        // Out-of-range stakes revert cleanly
        vm.startPrank(p1);
        usdc.approve(address(escrow), 100_000_000);
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.InvalidStakeAmount.selector, 4_000_000, 5_000_000, 50_000_000));
        escrow.enterCompetitionWithStake(id, 101, 4_000_000);
        vm.expectRevert(abi.encodeWithSelector(CompetitionEscrow.InvalidStakeAmount.selector, 51_000_000, 5_000_000, 50_000_000));
        escrow.enterCompetitionWithStake(id, 101, 51_000_000);

        // Valid flexible stakes: p1=10 USDC (0.50 fee, 9.50 net), p2=40 USDC (2.00 fee, 38.00 net)
        escrow.enterCompetitionWithStake(id, 101, 10_000_000);
        vm.stopPrank();

        vm.startPrank(p2);
        usdc.approve(address(escrow), 40_000_000);
        escrow.enterCompetitionWithStake(id, 102, 40_000_000);
        vm.stopPrank();

        // Admin adds 20 USDC -> combined gross = 50 + 20 = 70 USDC -> 5% fee = 3.50 USDC
        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 20_000_000);
        escrow.contributeAdminPrize(id, 20_000_000);
        vm.stopPrank();

        CompetitionEscrow.Competition memory c = escrow.getCompetition(id);
        assertEq(c.participantEntryPool, 50_000_000);
        assertEq(c.platformFeeAccrued, 3_500_000); // 5% of 70 USDC combined gross
        assertEq(c.netParticipantPool, 47_500_000);
        assertEq(c.adminPrizePool, 20_000_000);    // gross admin contribution (100% refundable on cancel)
        assertEq(escrow.participantStake(id, p1), 10_000_000);
        assertEq(escrow.participantStake(id, p2), 40_000_000);

        // Cancel & verify each participant receives 100% of their exact flexible stake back
        uint256 p1Before = usdc.balanceOf(p1);
        uint256 p2Before = usdc.balanceOf(p2);
        uint256 adminBefore = usdc.balanceOf(superAdmin);

        vm.prank(superAdmin);
        escrow.cancelCompetition(id);

        vm.prank(p1);
        escrow.claimRefund(id);
        vm.prank(p2);
        escrow.claimRefund(id);
        vm.prank(superAdmin);
        escrow.reclaimAdminContributionOnCancel(id);

        assertEq(usdc.balanceOf(p1) - p1Before, 10_000_000);
        assertEq(usdc.balanceOf(p2) - p2Before, 40_000_000);
        assertEq(usdc.balanceOf(superAdmin) - adminBefore, 20_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function testPausedContractBlocksStateChangingFlowsAndAllowsEmergencyRefunds() public {
        uint256 id = _createOpenComp(10_000_000);
        _enter(id, p1, 101, 10_000_000);

        // Pause contract
        vm.prank(superAdmin);
        escrow.pause();
        assertTrue(escrow.paused());

        // Creating, entering, contributing, status updates, settling, claiming are blocked while paused
        vm.prank(superAdmin);
        vm.expectRevert();
        escrow.createCompetition(
            "Paused Comp",
            CompetitionEscrow.Frequency.Daily,
            10_000_000,
            4,
            block.timestamp,
            block.timestamp + 1 days,
            block.timestamp + 1 days,
            block.timestamp + 2 days
        );

        vm.startPrank(p2);
        usdc.approve(address(escrow), 10_000_000);
        vm.expectRevert();
        escrow.enterCompetition(id, 102);
        vm.stopPrank();

        vm.startPrank(superAdmin);
        usdc.approve(address(escrow), 5_000_000);
        vm.expectRevert();
        escrow.contributeAdminPrize(id, 5_000_000);
        vm.stopPrank();

        // Emergency cancel & 100% participant refund remain available while paused
        uint256 p1Before = usdc.balanceOf(p1);
        vm.prank(superAdmin);
        escrow.cancelCompetition(id);

        vm.prank(p1);
        escrow.claimRefund(id);
        assertEq(usdc.balanceOf(p1) - p1Before, 10_000_000);
        assertEq(usdc.balanceOf(address(escrow)), 0);

        // Unpause restores normal operations
        vm.prank(superAdmin);
        escrow.unpause();
        assertFalse(escrow.paused());
        uint256 id2 = _createOpenComp(10_000_000);
        assertEq(id2, 2);
    }
}
