import { describe, expect, it, vi, beforeEach } from "vitest";

// Interfaces for type safety
interface ClarityResponse<T> {
  ok: boolean;
  value: T;
}

interface PayoutRecord {
  totalReturns: number;
  distributed: boolean;
  claimDeadline: number;
  oracleVerified: boolean;
  createdAt: number;
}

interface ClaimRecord {
  claimedAmount: number;
  claimedAt: number;
  percentage: number;
}

interface RevenueDistribution {
  share: number;
  received: number;
  lastPayout: number;
}

interface ContractState {
  payouts: Map<number, PayoutRecord>;
  claims: Map<string, ClaimRecord>;
  revenueDistributions: Map<string, RevenueDistribution>;
  totalHeld: number;
  oracle: string;
  admin: string;
}

// Mock contract implementation
class PayoutContractMock {
  private state: ContractState = {
    payouts: new Map(),
    claims: new Map(),
    revenueDistributions: new Map(),
    totalHeld: 0,
    oracle: "oracle",
    admin: "deployer",
  };

  private ERR_UNAUTHORIZED = 6000;
  private ERR_NO_MILESTONE = 6001;
  private ERR_INVALID_CLAIM = 6002;
  private ERR_INSUFFICIENT_FUNDS = 6004;
  private ERR_CLAIMED_ALREADY = 6006;
  private ERR_INVALID_PERCENTAGE = 6007;
  private ERR_ORACLE_ONLY = 6008;
  private ERR_POOL_NOT_FOUND = 6009;

  getPayout(poolId: number): ClarityResponse<PayoutRecord | null> {
    return { ok: true, value: this.state.payouts.get(poolId) ?? null };
  }

  getClaim(poolId: number, investor: string): ClarityResponse<ClaimRecord | null> {
    const key = `${poolId}-${investor}`;
    return { ok: true, value: this.state.claims.get(key) ?? null };
  }

  getRevenueShare(poolId: number, recipient: string): ClarityResponse<RevenueDistribution | null> {
    const key = `${poolId}-${recipient}`;
    return { ok: true, value: this.state.revenueDistributions.get(key) ?? null };
  }

  getTotalHeld(): ClarityResponse<number> {
    return { ok: true, value: this.state.totalHeld };
  }

  isClaimable(poolId: number): ClarityResponse<boolean> {
    const payout = this.state.payouts.get(poolId);
    if (!payout) return { ok: true, value: false };
    const claimable = payout.oracleVerified && !payout.distributed && 1 <= payout.claimDeadline;
    return { ok: true, value: claimable };
  }

  distributePayout(caller: string, poolId: number, totalReturns: number, isAcademy: boolean): ClarityResponse<number> {
    if (!this.isOracleOrAdmin(caller)) return { ok: false, value: this.ERR_ORACLE_ONLY };
    if (totalReturns <= 0) return { ok: false, value: this.ERR_INVALID_CLAIM };
    // Mock pool lock check (simulating investment contract dependency)
    const poolLocked = true; // Assume locked for test simplicity
    if (!poolLocked) return { ok: false, value: 6003 }; // ERR_POOL_UNLOCKED
    this.state.payouts.set(poolId, {
      totalReturns,
      distributed: false,
      claimDeadline: 101,
      oracleVerified: true,
      createdAt: 1,
    });
    this.state.totalHeld += totalReturns;
    return { ok: true, value: totalReturns };
  }

  claimInvestorShare(caller: string, poolId: number, isAcademy: boolean): ClarityResponse<number> {
    const payout = this.state.payouts.get(poolId);
    if (!payout) return { ok: false, value: this.ERR_NO_MILESTONE };
    if (!payout.oracleVerified) return { ok: false, value: this.ERR_NO_MILESTONE };
    if (payout.distributed) return { ok: false, value: this.ERR_INVALID_CLAIM };
    if (1 > payout.claimDeadline) return { ok: false, value: this.ERR_INVALID_CLAIM };
    const key = `${poolId}-${caller}`;
    if (this.state.claims.has(key)) return { ok: false, value: this.ERR_CLAIMED_ALREADY };
    // Mock stake and totalPooled from investment contract
    const invested = 300;
    const totalPooled = 1000;
    const percentage = Math.floor((invested * 100) / totalPooled); // 30%
    const shareAmount = Math.floor((payout.totalReturns * percentage) / 100); // 30% of totalReturns
    if (this.state.totalHeld < shareAmount) return { ok: false, value: this.ERR_INSUFFICIENT_FUNDS };
    this.state.claims.set(key, { claimedAmount: shareAmount, claimedAt: 1, percentage });
    this.state.totalHeld -= shareAmount;
    return { ok: true, value: shareAmount };
  }

  setRevenueShare(caller: string, poolId: number, recipient: string, sharePercent: number): ClarityResponse<boolean> {
    if (caller !== this.state.admin) return { ok: false, value: this.ERR_UNAUTHORIZED };
    if (sharePercent > 20 || sharePercent <= 0) return { ok: false, value: this.ERR_INVALID_PERCENTAGE };
    const key = `${poolId}-${recipient}`;
    this.state.revenueDistributions.set(key, { share: sharePercent, received: 0, lastPayout: 1 });
    return { ok: true, value: true };
  }

  payoutRevenueShare(caller: string, poolId: number, recipient: string): ClarityResponse<number> {
    if (!this.isOracleOrAdmin(caller)) return { ok: false, value: this.ERR_UNAUTHORIZED };
    const distKey = `${poolId}-${recipient}`;
    const dist = this.state.revenueDistributions.get(distKey);
    const payout = this.state.payouts.get(poolId);
    if (!dist || !payout) return { ok: false, value: this.ERR_POOL_NOT_FOUND };
    if (!payout.oracleVerified) return { ok: false, value: this.ERR_NO_MILESTONE };
    const shareAmount = Math.floor((payout.totalReturns * dist.share) / 100);
    if (this.state.totalHeld < shareAmount) return { ok: false, value: this.ERR_INSUFFICIENT_FUNDS };
    this.state.revenueDistributions.set(distKey, { ...dist, received: dist.received + shareAmount, lastPayout: 1 });
    this.state.totalHeld -= shareAmount;
    return { ok: true, value: shareAmount };
  }

  setOracle(caller: string, newOracle: string): ClarityResponse<boolean> {
    if (caller !== this.state.admin) return { ok: false, value: this.ERR_UNAUTHORIZED };
    this.state.oracle = newOracle;
    return { ok: true, value: true };
  }

  emergencyWithdraw(caller: string, amount: number): ClarityResponse<number> {
    if (caller !== this.state.admin) return { ok: false, value: this.ERR_UNAUTHORIZED };
    if (this.state.totalHeld < amount) return { ok: false, value: this.ERR_INSUFFICIENT_FUNDS };
    this.state.totalHeld -= amount;
    return { ok: true, value: amount };
  }

  private isOracleOrAdmin(caller: string): boolean {
    return caller === this.state.oracle || caller === this.state.admin;
  }
}

// Test setup
const accounts = {
  deployer: "deployer",
  oracle: "oracle",
  admin: "deployer",
  investor1: "wallet_1",
  academyOwner: "wallet_2",
  recipient: "wallet_3",
};

describe("Payout Contract", () => {
  let contract: PayoutContractMock;

  beforeEach(() => {
    contract = new PayoutContractMock();
    vi.resetAllMocks();
  });

  it("should distribute payout by oracle", () => {
    const result = contract.distributePayout(accounts.oracle, 1, 1000, true);
    expect(result).toEqual({ ok: true, value: 1000 });
    expect(contract.getTotalHeld()).toEqual({ ok: true, value: 1000 });
    const payout = contract.getPayout(1);
    expect(payout.ok).toBe(true);
    expect(payout.value?.totalReturns).toBe(1000);
    expect(payout.value?.oracleVerified).toBe(true);
  });

  it("should prevent non-oracle distribution", () => {
    const result = contract.distributePayout(accounts.investor1, 1, 1000, true);
    expect(result).toEqual({ ok: false, value: 6008 });
  });

  it("should allow investor to claim share", () => {
    contract.distributePayout(accounts.oracle, 1, 1000, true);
    const claimResult = contract.claimInvestorShare(accounts.investor1, 1, true);
    expect(claimResult).toEqual({ ok: true, value: 300 }); // 30% of 1000
    expect(contract.getTotalHeld().value).toBe(700);
    const claim = contract.getClaim(1, accounts.investor1);
    expect(claim.ok).toBe(true);
    expect(claim.value?.claimedAmount).toBe(300);
  });

  it("should prevent double claim", () => {
    contract.distributePayout(accounts.oracle, 1, 1000, true);
    contract.claimInvestorShare(accounts.investor1, 1, true);
    const secondClaim = contract.claimInvestorShare(accounts.investor1, 1, true);
    expect(secondClaim).toEqual({ ok: false, value: 6006 });
  });

  it("should set and payout revenue share", () => {
    contract.setRevenueShare(accounts.admin, 1, accounts.recipient, 10);
    contract.distributePayout(accounts.oracle, 1, 1000, true);
    const payoutResult = contract.payoutRevenueShare(accounts.admin, 1, accounts.recipient);
    expect(payoutResult).toEqual({ ok: true, value: 100 });
    const share = contract.getRevenueShare(1, accounts.recipient);
    expect(share.ok).toBe(true);
    expect(share.value?.received).toBe(100);
  });

  it("should prevent invalid revenue share percentage", () => {
    const result = contract.setRevenueShare(accounts.admin, 1, accounts.recipient, 25);
    expect(result).toEqual({ ok: false, value: 6007 });
  });

  it("should allow admin to set oracle", () => {
    const result = contract.setOracle(accounts.admin, "new-oracle");
    expect(result).toEqual({ ok: true, value: true });
  });

  it("should allow admin emergency withdraw", () => {
    contract.distributePayout(accounts.oracle, 1, 500, true);
    const withdrawResult = contract.emergencyWithdraw(accounts.admin, 300);
    expect(withdrawResult).toEqual({ ok: true, value: 300 });
    expect(contract.getTotalHeld().value).toBe(200);
  });

  it("should check claimable status", () => {
    contract.distributePayout(accounts.oracle, 1, 1000, true);
    const claimable = contract.isClaimable(1);
    expect(claimable).toEqual({ ok: true, value: true });
  });
});