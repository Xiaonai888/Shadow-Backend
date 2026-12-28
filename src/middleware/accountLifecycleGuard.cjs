const { LifecycleError } = require('../services/accountLifecycle.service.cjs');

function createAccountLifecycleGuard({ lifecycle, getVerifiedUserId }) {
    if (typeof lifecycle?.canAccess !== 'function' || typeof getVerifiedUserId !== 'function') throw new TypeError('Lifecycle service and verified identity resolver required');

    async function assertAccess(userId, { readOnly = false } = {}) {
        const check = readOnly && typeof lifecycle.canAccessCached === 'function'
            ? lifecycle.canAccessCached.bind(lifecycle)
            : lifecycle.canAccess.bind(lifecycle);
        if (!await check(userId)) throw new LifecycleError(403, 'ACCOUNT_ACCESS_DISABLED');
    }

    async function middleware(req, res, next) {
        try {
            const userId = await getVerifiedUserId(req);
            if (!userId) throw new LifecycleError(401, 'AUTHENTICATION_REQUIRED');
            // Cache GET-only access checks; every mutation requires fresh authorization.
            await assertAccess(userId, { readOnly: req.method === 'GET' });
        } catch (error) {
            const known = error instanceof LifecycleError;
            return res.status(known ? error.status : 503).json({ error: known ? error.code : 'ACCOUNT_LIFECYCLE_UNAVAILABLE' });
        }
        return next();
    }

    return Object.freeze({ assertAccess, middleware });
}

module.exports = { createAccountLifecycleGuard };
