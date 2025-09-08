import { describe, expect, it, vi, beforeEach } from "vitest";

// Interfaces for type safety
interface ClarityResponse<T> {
  ok: boolean;
  value: T;
}

interface PoolRecord {
  totalPooled: number;
  targetFunding: number;
  minInvestment: number;
  maxInvestors: number;
  investors: Array<{ investor: string; amount: number }>;
  active: boolean;
  locked: boolean;
  createdAt: number;
}

interface InvestorStake {
  invested: number;
  entryTime: number;
  sharePercentage: number;
}

interface ContractState {
  academyPools: Map<number, PoolRecord>;
  playerPools: Map<number, PoolRecord>;
  investorStakes: Map<string, InvestorStake>;
  nextPoolId: number;
  contractBalance: number;
  admin: string;
  paused: boolean;
}

// Mock contract implementation
class InvestmentContractMock {
  private state: ContractState = {
    academyPools: new Map(),
    playerPools: new Map(),
    investorStakes: new Map(),
    nextPoolId: 0,
    contractBalance: 0,
    admin: "deployer",
    paused: false,
  };

  private ERR_UNAUTHORIZED = 4000;
  private ERR_INVALID_AMOUNT = 4001;
  private ERR_ACAD_INACTIVE = 4002;
  private ERR_PLAYER_INVALID = 4003;
  private ERR_POOL_FULL = 4004;
  private ERR_INVALID_ID = 4005;
  private ERR_INSUFFICIENT_STX = 4006;
  private ERR_MIN_INV_NOT_MET = 4007;
  private ERR_INVESTOR_LIMIT = 4008;
  private ERR_WITHDRAW_UNLOCKED = 4009;
  private ERR_ACAD_NOT_FOUND = 4010;

  getAcademyPool(academyId: number): ClarityResponse<PoolRecord | null> {
    return { ok: true, value: this.state.academyPools.get(academyId) ?? null };
  }

  getPlayerPool(playerId: number): ClarityResponse<PoolRecord | null> {
    return { ok: true, value: this.state.playerPools.get(playerId) ?? null };
  }

  getInvestorStake(poolId: number, investor: string): ClarityResponse<InvestorStake | null> {
    const key = `${poolId}-${investor}`;
    return { ok: true, value: this.state.investorStakes.get(key) ?? null };
  }

  getContractBalance(): ClarityResponse<number> {
    return { ok: true, value: this.state.contractBalance };
  }

  calculateShare(poolId: number, investor: string, isAcademy: boolean): ClarityResponse<number> {
    const key = `${poolId}-${investor}`;
    const stake = this.state.investorStakes.get(key);
    if (!stake) {
      return { ok: false, value: 0 };
    }
    return { ok: true, value: stake.sharePercentage };
  }

  createAcademyPool(caller: string, target: number, minInv: number, maxInv: number): ClarityResponse<number> {
    if (target <= 0) return { ok: false, value: this.ERR_INVALID_AMOUNT };
    if (minInv > 1000000 || minInv <= 0) return { ok: false, value: this.ERR_MIN_INV_NOT_MET };
    if (maxInv > 200) return { ok: false, value: this.ERR_INVALID_ID };
    const newId = this.state.nextPoolId + 1;
    this.state.academyPools.set(newId, {
      totalPooled: 0,
      targetFunding: target,
      minInvestment: minInv,
      maxInvestors: maxInv,
      investors: [],
      active: true,
      locked: false,
      createdAt: 1,
    });
    this.state.nextPoolId = newId;
    return { ok: true, value: newId };
  }

  investInAcademy(caller: string, academyId: number, amount: number): ClarityResponse<number> {
    if (this.state.paused) return { ok: false, value: this.ERR_ACAD_INACTIVE };
    const pool = this.state.academyPools.get(academyId);
    if (!pool) return { ok: false, value: this.ERR_ACAD_NOT_FOUND };
    if (!pool.active) return { ok: false, value: this.ERR_ACAD_INACTIVE };
    const newPooled = pool.totalPooled + amount;
    if (newPooled > pool.targetFunding) return { ok: false, value: this.ERR_POOL_FULL };
    if (pool.investors.length >= pool.maxInvestors) return { ok: false, value: this.ERR_POOL_FULL };
    if (amount < pool.minInvestment) return { ok: false, value: this.ERR_MIN_INV_NOT_MET };
    if (amount > 100000000) return { ok: false, value: this.ERR_INVALID_AMOUNT };
    if (pool.investors.length >= 200) return { ok: false, value: this.ERR_INVESTOR_LIMIT };
    this.state.contractBalance += amount;
    const newInvestors = [...pool.investors, { investor: caller, amount }];
    this.state.academyPools.set(academyId, { ...pool, totalPooled: newPooled, investors: newInvestors });
    const key = `${academyId}-${caller}`;
    this.state.investorStakes.set(key, { invested: amount, entryTime: 1, sharePercentage: Math.floor((amount * 10000) / pool.targetFunding) });
    return { ok: true, value: newPooled };
  }

  createPlayerPool(caller: string, playerId: number, academyId: number, target: number, minInv: number, maxInv: number): ClarityResponse<number> {
    if (target <= 0) return { ok: false, value: this.ERR_INVALID_AMOUNT };
    if (minInv > 1000000 || minInv <= 0) return { ok: false, value: this.ERR_MIN_INV_NOT_MET };
    if (maxInv > 100) return { ok: false, value: this.ERR_INVALID_ID };
    this.state.playerPools.set(playerId, {
      totalPooled: 0,
      targetFunding: target,
      minInvestment: minInv,
      maxInvestors: maxInv,
      investors: [],
      academyId,
      active: true,
      locked: false,
      createdAt: 1,
    });
    return { ok: true, value: playerId };
  }

  investInPlayer(caller: string, playerId: number, amount: number): ClarityResponse<number> {
    if (this.state.paused) return { ok: false, value: this.ERR_ACAD_INACTIVE };
    const pool = this.state.playerPools.get(playerId);
    if (!pool) return { ok: false, value: this.ERR_PLAYER_INVALID };
    if (!pool.active) return { ok: false, value: this.ERR_ACAD_INACTIVE };
    const newPooled = pool.totalPooled + amount;
    if (newPooled > pool.targetFunding) return { ok: false, value: this.ERR_POOL_FULL };
    if (pool.investors.length >= pool.maxInvestors) return { ok: false, value: this.ERR_POOL_FULL };
    if (amount < pool.minInvestment) return { ok: false, value: this.ERR_MIN_INV_NOT_MET };
    if (amount > 50000000) return { ok: false, value: this.ERR_INVALID_AMOUNT };
    if (pool.investors.length >= 100) return { ok: false, value: this.ERR_INVESTOR_LIMIT };
    this.state.contractBalance += amount;
    const newInvestors = [...pool.investors, { investor: caller, amount }];
    this.state.playerPools.set(playerId, { ...pool, totalPooled: newPooled, investors: newInvestors });
    const key = `${playerId}-${caller}`;
    this.state.investorStakes.set(key, { invested: amount, entryTime: 1, sharePercentage: Math.floor((amount * 10000) / pool.targetFunding) });
    return { ok: true, value: newPooled };
  }

  lockPool(caller: string, poolId: number, isAcademy: boolean): ClarityResponse<boolean> {
    if (isAcademy) {
      const pool = this.state.academyPools.get(poolId);
      if (!pool || !pool.active) return { ok: false, value: this.ERR_ACAD_INACTIVE };
      this.state.academyPools.set(poolId, { ...pool, locked: true });
    } else {
      const pool = this.state.playerPools.get(poolId);
      if (!pool || !pool.active) return { ok: false, value: this.ERR_PLAYER_INVALID };
      this.state.playerPools.set(poolId, { ...pool, locked: true });
    }
    return { ok: true, value: true };
  }

  withdrawFunds(caller: string, poolId: number, amount: number, isAcademy: boolean): ClarityResponse<number> {
    if (this.state.contractBalance < amount) return { ok: false, value: this.ERR_INSUFFICIENT_STX };
    const pool = isAcademy ? this.state.academyPools.get(poolId) : this.state.playerPools.get(poolId);
    if (!pool || !pool.locked) return { ok: false, value: this.ERR_WITHDRAW_UNLOCKED };
    this.state.contractBalance -= amount;
    return { ok: true, value: amount };
  }

  pauseInvestments(caller: string): ClarityResponse<boolean> {
    if (caller !== this.state.admin) return { ok: false, value: this.ERR_UNAUTHORIZED };
    this.state.paused = true;
    return { ok: true, value: true };
  }
}

// Test setup
const accounts = {
  deployer: "deployer",
  academyOwner: "wallet_1",
  investor1: "wallet_2",
  investor2: "wallet_3",
  playerOwner: "wallet_4",
};

describe("Investment Contract", () => {
  let contract: InvestmentContractMock;

  beforeEach(() => {
    contract = new InvestmentContractMock();
    vi.resetAllMocks();
  });

  it("should create an academy pool successfully", () => {
    const result = contract.createAcademyPool(accounts.academyOwner, 10000, 100, 50);
    expect(result).toEqual({ ok: true, value: 1 });
    const pool = contract.getAcademyPool(1);
    expect(pool.ok).toBe(true);
    expect(pool.value).toEqual(expect.objectContaining({
      totalPooled: 0,
      targetFunding: 10000,
      minInvestment: 100,
      maxInvestors: 50,
      active: true,
      locked: false,
    }));
  });

  it("should allow investment in academy pool", () => {
    contract.createAcademyPool(accounts.academyOwner, 10000, 100, 50);
    const investResult = contract.investInAcademy(accounts.investor1, 1, 500);
    expect(investResult).toEqual({ ok: true, value: 500 });
    expect(contract.getContractBalance()).toEqual({ ok: true, value: 500 });
    const pool = contract.getAcademyPool(1);
    expect(pool.ok).toBe(true);
    expect(pool.value?.totalPooled).toBe(500);
    const stake = contract.getInvestorStake(1, accounts.investor1);
    expect(stake.ok).toBe(true);
    expect(stake.value?.invested).toBe(500);
  });

  it("should prevent investment below min amount", () => {
    contract.createAcademyPool(accounts.academyOwner, 10000, 100, 50);
    const investResult = contract.investInAcademy(accounts.investor1, 1, 50);
    expect(investResult).toEqual({ ok: false, value: 4007 });
  });

  it("should prevent overfunding the pool", () => {
    contract.createAcademyPool(accounts.academyOwner, 1000, 100, 50);
    contract.investInAcademy(accounts.investor1, 1, 600);
    contract.investInAcademy(accounts.investor2, 1, 400);
    const overInvest = contract.investInAcademy(accounts.investor1, 1, 100);
    expect(overInvest).toEqual({ ok: false, value: 4004 });
  });

  it("should create a player pool and invest", () => {
    contract.createPlayerPool(accounts.playerOwner, 101, 1, 5000, 50, 20);
    const investResult = contract.investInPlayer(accounts.investor1, 101, 200);
    expect(investResult).toEqual({ ok: true, value: 200 });
    const pool = contract.getPlayerPool(101);
    expect(pool.ok).toBe(true);
    expect(pool.value?.totalPooled).toBe(200);
  });

  it("should lock pool and allow withdrawal", () => {
    contract.createAcademyPool(accounts.academyOwner, 1000, 100, 5);
    contract.investInAcademy(accounts.investor1, 1, 1000);
    contract.lockPool(accounts.academyOwner, 1, true);
    const withdrawResult = contract.withdrawFunds(accounts.academyOwner, 1, 800, true);
    expect(withdrawResult).toEqual({ ok: true, value: 800 });
    expect(contract.getContractBalance().value).toBe(200);
  });

  it("should prevent withdrawal from unlocked pool", () => {
    contract.createAcademyPool(accounts.academyOwner, 1000, 100, 5);
    contract.investInAcademy(accounts.investor1, 1, 1000);
    const withdrawResult = contract.withdrawFunds(accounts.academyOwner, 1, 500, true);
    expect(withdrawResult).toEqual({ ok: false, value: 4009 });
  });

  it("should calculate investor share percentage", () => {
    contract.createAcademyPool(accounts.academyOwner, 1000, 100, 5);
    contract.investInAcademy(accounts.investor1, 1, 300);
    contract.investInAcademy(accounts.investor2, 1, 700);
    const share1 = contract.calculateShare(1, accounts.investor1, true);
    expect(share1).toEqual({ ok: true, value: 3000 });
  });

  it("should pause investments by admin", () => {
    const pauseResult = contract.pauseInvestments(accounts.deployer);
    expect(pauseResult).toEqual({ ok: true, value: true });
    contract.createAcademyPool(accounts.academyOwner, 1000, 100, 5);
    const investResult = contract.investInAcademy(accounts.investor1, 1, 100);
    expect(investResult).toEqual({ ok: false, value: 4002 });
  });

  it("should prevent non-admin pause", () => {
    const pauseResult = contract.pauseInvestments(accounts.investor1);
    expect(pauseResult).toEqual({ ok: false, value: 4000 });
  });
});