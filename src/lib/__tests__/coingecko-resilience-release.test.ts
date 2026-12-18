/** @jest-environment node */
import { CoinGeckoMarketDataProvider, resetCoinGeckoRateLimitState, CoinGeckoRateLimitError } from '@backend/market-data/providers/coingecko';
import { buildTierBoard } from '@backend/market-data/catalogue';
import { syncTierBoardToCoins, resetTierSyncMemo } from '@backend/market-data/tier-sync';

jest.mock('@backend/supabase/server', () => ({ getSupabaseServiceClient: jest.fn(() => ({ from: jest.fn() })) }));
describe('Release upstream and tier synchronization safety', () => {
  const originalFetch=global.fetch;
  const originalTimeout=process.env.MARKET_DATA_TIMEOUT_MS;
  const originalKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
  beforeEach(()=>{resetCoinGeckoRateLimitState();resetTierSyncMemo();process.env.SUPABASE_SERVICE_ROLE_KEY='local-unit-fixture';});
  afterEach(()=>{global.fetch=originalFetch;if(originalTimeout===undefined)delete process.env.MARKET_DATA_TIMEOUT_MS;else process.env.MARKET_DATA_TIMEOUT_MS=originalTimeout;if(originalKey===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=originalKey;});
  test('429 performs one request and cooldown rejects the next without retries',async()=>{
    const fetcher=jest.fn(async()=>new Response('',{status:429,headers:{'retry-after':'30'}}));
    global.fetch=fetcher as typeof fetch;
    const provider=new CoinGeckoMarketDataProvider();
    await expect(provider.listAssets({page:1,perPage:250,sort:'market_cap_desc'})).rejects.toBeInstanceOf(CoinGeckoRateLimitError);
    await expect(provider.listAssets({page:1,perPage:250,sort:'market_cap_desc'})).rejects.toBeInstanceOf(CoinGeckoRateLimitError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  test('hung upstream requests are aborted and bounded',async()=>{
    process.env.MARKET_DATA_TIMEOUT_MS='20';
    global.fetch=jest.fn((_url,options)=>new Promise((_resolve,reject)=>options?.signal?.addEventListener('abort',()=>reject(new Error('aborted'))))) as typeof fetch;
    const start=Date.now();
    await expect(new CoinGeckoMarketDataProvider().getAssetsByIds(['bitcoin'])).rejects.toThrow('aborted');
    expect(Date.now()-start).toBeLessThan(2000);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
  test('stale/incomplete boards never erase database rankings',async()=>{
    const empty=buildTierBoard([],new Date().toISOString());
    expect((await syncTierBoardToCoins({force:true,board:empty})).ok).toBe(false);
    const asset={provider:'coingecko' as const,providerAssetId:'bitcoin',symbol:'BTC',name:'Bitcoin',currentPriceUsd:100,marketCapUsd:100000000,volume24hUsd:1000000,change24hPct:1,marketCapRank:1,observedAt:new Date().toISOString()};
    const partial=buildTierBoard([asset],asset.observedAt);
    const result=await syncTierBoardToCoins({force:true,board:partial});
    expect(result.ok).toBe(false);expect(result.untiered).toBe(0);expect(result.error).toMatch(/incomplete/);
    const stale={...partial,isStale:true};
    expect((await syncTierBoardToCoins({force:true,board:stale})).ok).toBe(false);
  });
});
