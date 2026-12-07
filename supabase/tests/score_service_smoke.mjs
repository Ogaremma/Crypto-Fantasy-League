import { createClient } from '@supabase/supabase-js';
import { scoreCompetitionById } from '../../backend/scoring/service.ts';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const admin = createClient(url, service, { auth: { persistSession:false, autoRefreshToken:false } });
const { data: comp } = await admin.from('competitions').select('id').order('created_at',{ascending:false}).limit(1).single();
if(!comp) throw new Error('no comp');
const r = await scoreCompetitionById(comp.id);
console.log('RESULT=' + JSON.stringify(r));
const r2 = await scoreCompetitionById(comp.id); // idempotency
console.log('RESULT2=' + JSON.stringify(r2));
const { data: scores } = await admin.from('competition_scores').select('user_id,total_score,rank,metadata').eq('competition_id', comp.id).order('rank',{ascending:true});
console.log('SCORES=' + JSON.stringify(scores));
const { data: wallets } = await admin.from('points_wallets').select('user_id,balance').order('updated_at',{ascending:false}).limit(5);
console.log('WALLETS=' + JSON.stringify(wallets));
const { data: ledger } = await admin.from('points_ledger').select('idempotency_key,delta,balance_after').ilike('idempotency_key', `competition_score:${comp.id}:%`);
console.log('LEDGER=' + JSON.stringify(ledger));
