/** @jest-environment node */
import { fetchSupabaseWithTimeout } from '@backend/supabase/fetch';
describe('Supabase HTTP cancellation and deadline propagation',()=>{
  const original=global.fetch;
  afterEach(()=>{global.fetch=original;jest.restoreAllMocks();});
  test('caller cancellation remains effective alongside database deadline',async()=>{
    const deadline=new AbortController();
    const caller=new AbortController();
    jest.spyOn(AbortSignal,'timeout').mockReturnValue(deadline.signal);
    global.fetch=jest.fn((_url,options)=>new Promise((_resolve,reject)=>options?.signal?.addEventListener('abort',()=>reject(new Error('cancelled'))))) as typeof fetch;
    const pending=fetchSupabaseWithTimeout('http://127.0.0.1:54321',{signal:caller.signal});
    caller.abort();
    await expect(pending).rejects.toThrow('cancelled');
    expect(AbortSignal.timeout).toHaveBeenCalledWith(12000);
  });
  test('deadline aborts a stalled request even when the caller has not cancelled',async()=>{
    const deadline=new AbortController();
    const caller=new AbortController();
    jest.spyOn(AbortSignal,'timeout').mockReturnValue(deadline.signal);
    global.fetch=jest.fn((_url,options)=>new Promise((_resolve,reject)=>options?.signal?.addEventListener('abort',()=>reject(new Error('deadline'))))) as typeof fetch;
    const pending=fetchSupabaseWithTimeout('http://127.0.0.1:54321',{signal:caller.signal});
    deadline.abort();
    await expect(pending).rejects.toThrow('deadline');
    expect(caller.signal.aborted).toBe(false);
  });
});
