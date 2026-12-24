// Account and active-account storage: existing RPCs and table permissions only.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWN_ERRORS = new Set(['ACCOUNT_BUSY','ACCOUNT_LIMIT','ACCOUNT_NOT_FOUND','INVALID_ACCOUNT','INVALID_ID']);
const check = (result) => {
  if (result?.error) {
    const message = result.error?.message;
    throw Error(typeof message === 'string' && KNOWN_ERRORS.has(message) ? message : 'ACCOUNT_STORE_FAILED');
  }
  if (!result || !Object.hasOwn(result, 'data')) throw Error('ACCOUNT_STORE_FAILED');
  return result.data;
};
export function createAccountStore(client) {
  const table = () => client.schema('public').from('binance_bot_accounts');
  return {
    async activeId() {
      const row = check(await client.schema('public').from('binance_bot_active_account')
        .select('account_id').eq('singleton',true).maybeSingle());
      // No selected account is valid. An unexpected ID shape is not.
      if (row == null || row.account_id == null) return null;
      if (typeof row.account_id !== 'string' || !UUID.test(row.account_id)) throw Error('ACCOUNT_STORE_FAILED');
      return row.account_id;
    },
    async selectActive(id) {
      if (typeof id !== 'string' || !UUID.test(id)) throw Error('INVALID_ID');
      const selected = check(await client.schema('public').rpc('binance_bot_select_account',{p_id:id}));
      // Never report a successful account switch if the RPC returns null,
      // false or another account ID, even when PostgREST reports no error.
      if (typeof selected !== 'string' || !UUID.test(selected) ||
          selected.toLowerCase() !== id.toLowerCase()) throw Error('ACCOUNT_STORE_FAILED');
      return selected;
    },
    async list() {
      const rows = check(await table().select('id,name,connected').order('created_at').limit(10));
      if (!Array.isArray(rows) || rows.length > 10) throw Error('ACCOUNT_STORE_FAILED');
      return rows;
    },
    async insert(row) {
      const ok = check(await client.schema('public').rpc('binance_bot_add_account',{
        p_id:row.id,p_name:row.name,p_credentials:row.credentials
      }));
      if (ok !== true) throw Error('ACCOUNT_STORE_FAILED');
    },
    async disconnect(id) {
      if (typeof id !== 'string' || !UUID.test(id)) throw Error('INVALID_ID');
      const rows = check(await table().update({connected:false,credentials:null}).eq('id',id).select('id'));
      if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.id?.toLowerCase?.() !== id.toLowerCase())
        throw Error(rows?.length === 0 ? 'ACCOUNT_NOT_FOUND' : 'ACCOUNT_STORE_FAILED');
    },
  };
}
