const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = new Set(['all', 'recoverable', 'expired_pending_purge', 'restored']);

class LifecycleError extends Error {
    constructor(status, code) {
        super(code);
        this.status = status;
        this.code = code;
    }
}

function recordId(value) {
    const id = String(value ?? '');
    if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
        throw new LifecycleError(400, 'INVALID_RECORD_ID');
    }
    return id;
}

const READ_ACCESS_TTL_MS = 2000;
const READ_ACCESS_CACHE_LIMIT = 2048;

function createAccountLifecycleService(supabase, options = {}) {
    if (!supabase || typeof supabase.rpc !== 'function') throw new TypeError('Service-role Supabase client required');
    const clock = typeof options.now === 'function' ? options.now : Date.now;
    const allowedReadCache = new Map();
    const pendingReadChecks = new Map();
    let revision = 0;

    function verifyUserId(userId) {
        if (typeof userId !== 'string' || !UUID.test(userId)) throw new LifecycleError(401, 'INVALID_ACCOUNT_ID');
    }

    function invalidateReadAccess(userId) {
        revision += 1;
        if (typeof userId === 'string' && UUID.test(userId)) {
            allowedReadCache.delete(userId);
            pendingReadChecks.delete(userId);
        } else {
            allowedReadCache.clear();
            pendingReadChecks.clear();
        }
    }

    async function rpc(name, args) {
        let result;
        try {
            result = await supabase.rpc(name, args);
        } catch {
            throw new LifecycleError(503, 'ACCOUNT_LIFECYCLE_UNAVAILABLE');
        }
        if (!result || result.error) {
            if (name === 'shadow_deleted_account_restore' && result?.error?.code === 'P0001') {
                throw new LifecycleError(409, 'ACCOUNT_NOT_RECOVERABLE');
            }
            throw new LifecycleError(503, 'ACCOUNT_LIFECYCLE_UNAVAILABLE');
        }
        return result.data;
    }

    async function canAccess(userId) {
        verifyUserId(userId);
        const data = await rpc('shadow_reader_account_access', { p_user_id: userId });
        if (typeof data !== 'boolean') throw new LifecycleError(503, 'ACCOUNT_LIFECYCLE_UNAVAILABLE');
        // Fresh denials immediately invalidate any prior positive read cache.
        if (data === false) invalidateReadAccess(userId);
        return data;
    }

    async function canAccessCached(userId) {
        verifyUserId(userId);
        const now = clock();
        const cachedUntil = allowedReadCache.get(userId);
        if (cachedUntil && cachedUntil > now) return true;
        allowedReadCache.delete(userId);
        const pending = pendingReadChecks.get(userId);
        if (pending) return pending;
        // Never let pending or completed caches grow without bound.
        if (pendingReadChecks.size >= READ_ACCESS_CACHE_LIMIT) return canAccess(userId);

        const before = revision;
        const task = (async () => {
            const allowed = await canAccess(userId);
            if (allowed && before === revision) {
                if (allowedReadCache.size >= READ_ACCESS_CACHE_LIMIT) {
                    allowedReadCache.delete(allowedReadCache.keys().next().value);
                }
                allowedReadCache.set(userId, clock() + READ_ACCESS_TTL_MS);
            }
            return allowed;
        })();
        pendingReadChecks.set(userId, task);
        try {
            return await task;
        } finally {
            if (pendingReadChecks.get(userId) === task) pendingReadChecks.delete(userId);
        }
    }

    return Object.freeze({
        canAccess,
        canAccessCached,
        invalidateReadAccess,
        async list({ search = '', page = 1, status = 'all', dateFrom = '', dateTo = '' } = {}) {
            if (typeof search !== 'string' || search.length > 254 || !STATUSES.has(status) || !/^[0-9]+$/.test(String(page)) || !Number.isSafeInteger(Number(page)) || Number(page) < 1 || Number(page) > 100000) {
                throw new LifecycleError(400, 'INVALID_LIST_PARAMETERS');
            }
            const validDate = value => value === '' || (typeof value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) && !value.startsWith('0000-') && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value);
            if (!validDate(dateFrom) || !validDate(dateTo) || (dateFrom && dateTo && dateFrom > dateTo)) throw new LifecycleError(400, 'INVALID_DATE_RANGE');
            const data = await rpc('shadow_deleted_accounts_list_v2', { p_search: search.trim(), p_page: Number(page), p_status: status, p_date_from: dateFrom || null, p_date_to: dateTo || null });
            if (!data || !Array.isArray(data.items)) throw new LifecycleError(503, 'ACCOUNT_LIFECYCLE_UNAVAILABLE');
            return data;
        },
        async details(id) {
            const data = await rpc('shadow_deleted_account_details', { p_record_id: recordId(id) });
            if (data == null) throw new LifecycleError(404, 'DELETION_RECORD_NOT_FOUND');
            return data;
        },
        async restore(id, adminId) {
            if (typeof adminId !== 'string' || !adminId.trim() || adminId.length > 128) throw new LifecycleError(403, 'ADMIN_ID_REQUIRED');
            const data = await rpc('shadow_deleted_account_restore', { p_record_id: recordId(id), p_admin_id: adminId.trim() });
            if (data == null) throw new LifecycleError(503, 'ACCOUNT_LIFECYCLE_UNAVAILABLE');
            // Admin restore has no userId; invalidate all worker-local entries.
            invalidateReadAccess();
            return { restored: true, record_id: recordId(id) };
        }
    });
}

module.exports = { createAccountLifecycleService, LifecycleError };
