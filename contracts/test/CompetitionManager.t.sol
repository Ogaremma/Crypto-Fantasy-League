// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Test, console } from "forge-std/Test.sol";
import {
    CompetitionManager,
    CompetitionStatus,
    CompetitionFrequency,
    Competition
} from "../src/CompetitionManager.sol";
import { IERC20 } from "../src/interfaces/IERC20.sol";

contract MockUSDC is IERC20 {
    string public name = "Mock USDC";
    string public symbol = "USDC";
    uint8 public decimals = 6;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(uint256 initialSupply) {
        totalSupply = initialSupply;
        balanceOf[msg.sender] = initialSupply;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "Insufficient balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(balanceOf[from] >= amount, "Insufficient balance");
        require(allowance[from][msg.sender] >= amount, "Insufficient allowance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        allowance[from][msg.sender] -= amount;
        emit Transfer(from, to, amount);
        return true;
    }

    function mint(address to, uint256 amount) external {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }
}

contract CompetitionManagerTest is Test {
    CompetitionManager manager;
    MockUSDC usdc;
    address admin = address(0x1);
    address user1 = address(0x2);
    address user2 = address(0x3);
    address platformFeeRecipient = address(0x4);

    uint256 ENTRY_FEE = 10_000_000; // 10 USDC (6 decimals)

    function setUp() public {
        usdc = new MockUSDC(1_000_000_000); // 1000 USDC
        manager = new CompetitionManager(address(usdc), platformFeeRecipient);

        // Give users USDC
        usdc.mint(user1, 100_000_000); // 100 USDC
        usdc.mint(user2, 100_000_000); // 100 USDC

        // Users approve manager to spend (simulated via deposit)
        // In this simplified version, deposit tracks internal balance
    }

    function testCreateCompetition() public {
        uint256 competitionId = manager.createCompetition(
            "Daily #1",
            CompetitionFrequency.Daily,
            ENTRY_FEE,
            10,
            uint256(block.timestamp) + 100,
            uint256(block.timestamp) + 1000,
            uint256(block.timestamp) + 2000,
            uint256(block.timestamp) + 10000
        );

        assertEq(competitionId, 1);

        Competition memory comp = manager.getCompetition(1);
        assertEq(comp.id, 1);
        assertEq(comp.entryFee, ENTRY_FEE);
        assertEq(comp.maxParticipants, 10);
        assertEq(uint256(comp.status), uint256(CompetitionStatus.Upcoming));
    }

    function testDepositAndWithdraw() public {
        // Simulate deposit by calling internal tracking
        // Note: This simplified version doesn't use actual ERC20 transfer
        vm.prank(user1);
        manager.deposit(50_000_000);

        assertEq(manager.getUserBalance(user1), 50_000_000);

        vm.prank(user1);
        manager.withdraw(20_000_000);

        assertEq(manager.getUserBalance(user1), 30_000_000);
    }

    function testEnterCompetition() public {
        uint256 competitionId = manager.createCompetition(
            "Daily #1",
            CompetitionFrequency.Daily,
            ENTRY_FEE,
            10,
            uint256(block.timestamp) + 100,
            uint256(block.timestamp) + 1000,
            uint256(block.timestamp) + 2000,
            uint256(block.timestamp) + 10000
        );

        // Update status to RegistrationOpen
        vm.prank(admin);
        manager.updateCompetitionStatus(competitionId, CompetitionStatus.RegistrationOpen);

        // Deposit funds
        vm.prank(user1);
        manager.deposit(50_000_000);

        // Enter competition
        vm.prank(user1);
        manager.enterCompetition(competitionId, 1);

        Competition memory comp = manager.getCompetition(competitionId);
        assertEq(comp.currentParticipants, 1);
        assertEq(comp.prizePool, ENTRY_FEE - (ENTRY_FEE * 500 / 10000));
        assertEq(comp.platformFee, ENTRY_FEE * 500 / 10000);
        assertEq(manager.getUserBalance(user1), 50_000_000 - ENTRY_FEE);
        assertEq(manager.getUserEntry(competitionId, user1), 1);
    }

    function testEnterCompetitionTwiceFails() public {
        uint256 competitionId = manager.createCompetition(
            "Daily #1",
            CompetitionFrequency.Daily,
            ENTRY_FEE,
            10,
            uint256(block.timestamp) + 100,
            uint256(block.timestamp) + 1000,
            uint256(block.timestamp) + 2000,
            uint256(block.timestamp) + 10000
        );

        vm.prank(admin);
        manager.updateCompetitionStatus(competitionId, CompetitionStatus.RegistrationOpen);

        vm.prank(user1);
        manager.deposit(50_000_000);

        vm.prank(user1);
        manager.enterCompetition(competitionId, 1);

        vm.prank(user1);
        vm.expectRevert();
        manager.enterCompetition(competitionId, 2);
    }

    function testCompetitionFull() public {
        uint256 competitionId = manager.createCompetition(
            "Daily #1",
            CompetitionFrequency.Daily,
            ENTRY_FEE,
            2, // Max 2 participants
            uint256(block.timestamp) + 100,
            uint256(block.timestamp) + 1000,
            uint256(block.timestamp) + 2000,
            uint256(block.timestamp) + 10000
        );

        vm.prank(admin);
        manager.updateCompetitionStatus(competitionId, CompetitionStatus.RegistrationOpen);

        // User 1 enters
        vm.prank(user1);
        manager.deposit(50_000_000);
        vm.prank(user1);
        manager.enterCompetition(competitionId, 1);

        // User 2 enters
        vm.prank(user2);
        manager.deposit(50_000_000);
        vm.prank(user2);
        manager.enterCompetition(competitionId, 2);

        // User 3 tries to enter - should fail
        address user3 = address(0x5);
        vm.prank(user3);
        manager.deposit(50_000_000);
        vm.prank(user3);
        vm.expectRevert();
        manager.enterCompetition(competitionId, 3);
    }

    function testPlatformFeeCalculation() public {
        uint256 competitionId = manager.createCompetition(
            "Daily #1",
            CompetitionFrequency.Daily,
            ENTRY_FEE,
            10,
            uint256(block.timestamp) + 100,
            uint256(block.timestamp) + 1000,
            uint256(block.timestamp) + 2000,
            uint256(block.timestamp) + 10000
        );

        vm.prank(admin);
        manager.updateCompetitionStatus(competitionId, CompetitionStatus.RegistrationOpen);

        vm.prank(user1);
        manager.deposit(50_000_000);
        vm.prank(user1);
        manager.enterCompetition(competitionId, 1);

        Competition memory comp = manager.getCompetition(competitionId);
        uint256 expectedFee = (ENTRY_FEE * 500) / 10000; // 5%
        uint256 expectedPrizePool = ENTRY_FEE - expectedFee;

        assertEq(comp.platformFee, expectedFee);
        assertEq(comp.prizePool, expectedPrizePool);
    }
}
