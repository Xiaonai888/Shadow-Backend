import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { supabase } from '../config/supabase.js'
import {
  createReaderDeviceSession,
  listReaderRecoveryDevices,
  recoverReaderDeviceSession,
} from '../services/readerDeviceSessions.service.js'
import { getReaderSecuritySettings, createReaderEmailChallenge, consumeReaderEmailChallenge, verifyReaderPinForUser } from '../services/readerSecurity.service.js'
import { recordReaderLoginIssue } from '../services/readerLoginIssueMonitor.service.js'
import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'
import lifecycleServiceModule from '../services/accountLifecycle.service.cjs'
import { requireReaderDeviceKeyValue } from '../middleware/readerDeviceKey.middleware.js'

const accountLifecycle = lifecycleServiceModule.createAccountLifecycleService(supabase)

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase()
}

function normalizeUsername(username) {
  return String(username || '')
    .trim()
    .replace(/^@+/, '')
}

function escapeLikePattern(value) {
  return String(value || '').replace(/[\\%_]/g, '\\$&')
}

const PROFILE_LINK_TYPES = ['website', 'facebook', 'instagram', 'telegram', 'tiktok', 'youtube', 'x', 'link']

function normalizeProfileLinks(value) {
  const links = Array.isArray(value) ? value : []
  return links.slice(0, 5).map((item) => ({ type: String(item?.type || 'link').trim().toLowerCase(), url: String(item?.url || '').trim() })).filter((item) => PROFILE_LINK_TYPES.includes(item.type) && /^https?:\/\/\S+$/i.test(item.url))
}

function isValidEmail(email) {
  const value = String(email || '')
  if (!value || value.length > 254 || /\s/.test(value)) return false
  const at = value.indexOf('@')
  if (at < 1 || at !== value.lastIndexOf('@')) return false
  const dot = value.indexOf('.', at + 2)
  return dot > at + 1 && dot < value.length - 1
}

function isAllowedEmail(email) {
  const domain = String(email).split('@').pop()
  return ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com'].includes(domain)
}

function calculateAge(dateOfBirth) {
  const value = String(dateOfBirth || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null

  const birthDate = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(birthDate.getTime()) || birthDate.toISOString().slice(0, 10) !== value) return null

  const today = new Date()

  let age = today.getFullYear() - birthDate.getFullYear()
  const monthDiff = today.getMonth() - birthDate.getMonth()

  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
    age -= 1
  }

  return age
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(password, salt, 64).toString('hex')

  return `${salt}:${hash}`
}

function verifyPassword(password, passwordHash) {
  const [salt, storedHash] = String(passwordHash || '').split(':')

  if (!salt || !storedHash) return false

  const hashBuffer = crypto.scryptSync(password, salt, 64)
  const storedBuffer = Buffer.from(storedHash, 'hex')

  if (hashBuffer.length !== storedBuffer.length) return false

  return crypto.timingSafeEqual(hashBuffer, storedBuffer)
}

function hashResetOtp(email, otp) {
  return crypto
    .createHash('sha256')
    .update(`${normalizeEmail(email)}:${String(otp || '').trim()}`)
    .digest('hex')
}

function createResetOtp() {
  return String(crypto.randomInt(100000, 1000000))
}

async function sendPasswordResetOtpEmail({ to, otp }) {
  const apiKey = String(process.env.RESEND_API_KEY || '').trim()
  const from = String(process.env.RESET_FROM_EMAIL || 'Shadow Era Book <onboarding@resend.dev>').trim()

  if (!apiKey) return false

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to,
      subject: 'Your Shadow Era Book password reset code',
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.6;color:#111827">
          <h2>Password reset code</h2>
          <p>Use this 6-digit code to reset your Shadow Era Book password.</p>
          <div style="font-size:32px;font-weight:800;letter-spacing:8px;background:#f5f3fa;border-radius:14px;padding:18px 22px;display:inline-block">${otp}</div>
          <p>This code expires in 10 minutes.</p>
          <p>If you did not request this, you can ignore this email.</p>
        </div>
      `,
      text: `Your Shadow Era Book password reset code is ${otp}. This code expires in 10 minutes.`,
    }),
  })

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(text || 'Failed to send reset code')
  }

  return true
}

const EMAIL_CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000

function hashEmailChangeOtp(userId, email, otp) {
  return crypto
    .createHash('sha256')
    .update(
      `${String(userId || '')}:${normalizeEmail(email)}:${String(otp || '').trim()}`
    )
    .digest('hex')
}

async function sendEmailChangeOtpEmail({ to, otp }) {
  const apiKey = String(process.env.RESEND_API_KEY || '').trim()
  const from = String(
    process.env.EMAIL_FROM ||
      process.env.RESET_FROM_EMAIL ||
      'Shadow Era Book <onboarding@resend.dev>'
  ).trim()

  if (!apiKey) return false

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to,
      subject: 'Verify your new Shadow Era Book email',
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.6;color:#111827">
          <h2>Verify your new email</h2>
          <p>Use this 6-digit code to confirm your new Shadow Era Book email address.</p>
          <div style="font-size:32px;font-weight:800;letter-spacing:8px;background:#f5f3fa;border-radius:14px;padding:18px 22px;display:inline-block">${otp}</div>
          <p>This code expires in 10 minutes.</p>
          <p>If you did not request this change, you can ignore this email.</p>
        </div>
      `,
      text: `Your Shadow Era Book email verification code is ${otp}. This code expires in 10 minutes.`,
    }),
  })

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(body || 'Failed to send email verification code')
  }

  return true
}

function createUserToken(user, session = null) {
  return jwt.sign(
    {
      type: 'reader',
      user_id: user.id,
      email: user.email,
      payment_account_name: user.payment_account_name || '',
      username: user.username,
      role: user.role,
      is_author: Boolean(user.is_author),
            ...(session ? { session_id: session.sessionId, device_id: session.deviceId, jwt_id: session.jwtId } : {}),
    },
    process.env.JWT_SECRET,
    {
      expiresIn: '60d',
    }
  )
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    email_changed_at: user.email_changed_at || null,
    avatar_url: user.avatar_url || null,
    bio: user.bio || '',
    work: user.work || '',
    location: user.location || '',
    social_links: Array.isArray(user.social_links) ? user.social_links : [],
    date_of_birth: user.date_of_birth,
    date_of_birth_updated_at: user.date_of_birth_updated_at || null,
    gender: user.gender,
    custom_gender: user.custom_gender,
    role: user.role,
    is_author: Boolean(user.is_author),

...(user.author_tutorial_progress !== undefined
  ? {
      author_tutorial_progress:
        user.author_tutorial_progress || {},
    }
  : {}),

is_active: Boolean(user.is_active),
    is_email_verified: Boolean(user.is_email_verified),
    created_at: user.created_at,
    updated_at: user.updated_at,
  }
}

function publicUserProfile(user, counts = {}, isFollowing = false) {
  const {
    email,
    email_changed_at,
    date_of_birth,
    date_of_birth_updated_at,
author_tutorial_progress,
...profile
  } = publicUser(user)
  return {
    ...profile,
    followers_count: Number(counts.followers_count || 0),
    following_count: Number(counts.following_count || 0),
    is_following: Boolean(isFollowing),
  }
}

async function getUserFollowCounts(userId) {
  const [{ count: followersCount, error: followersError }, { count: followingCount, error: followingError }] = await Promise.all([
    supabase
      .from('user_follows')
      .select('id', { count: 'exact', head: true })
      .eq('following_user_id', userId),
    supabase
      .from('user_follows')
      .select('id', { count: 'exact', head: true })
      .eq('follower_user_id', userId),
  ])

  if (followersError) throw followersError
  if (followingError) throw followingError

  return {
    followers_count: Number(followersCount || 0),
    following_count: Number(followingCount || 0),
  }
}

async function isFollowingUser(followerUserId, followingUserId) {
  if (!followerUserId || !followingUserId) return false

  const { data, error } = await supabase
    .from('user_follows')
    .select('id')
    .eq('follower_user_id', followerUserId)
    .eq('following_user_id', followingUserId)
    .maybeSingle()

  if (error) throw error

  return Boolean(data)
}

function diagnosticAuthErrorCode(error, fallback) {
  const code = String(error?.code || '').trim().toUpperCase()
  return /^[A-Z0-9_:-]{1,64}$/.test(code) ? code : fallback
}

export async function registerUser(req, res) {
  const mark = (stage, errorCode) => markRequestDiagnostic({
    feature: 'reader_register',
    stage,
    ...(errorCode ? { error_code: errorCode } : {}),
  })
  mark('validate_request')
  try {
    if (!process.env.JWT_SECRET) {
      mark('configuration', 'JWT_SECRET_MISSING')
      return res.status(500).json({
        ok: false,
        message: 'JWT_SECRET is missing',
      })
    }

    const name = String(req.body.name || '').trim()
    const username = normalizeUsername(req.body.username)
    const email = normalizeEmail(req.body.email)
    const password = String(req.body.password || '')
    const confirmPassword = String(req.body.confirmPassword || '')
    const dateOfBirth = String(req.body.date_of_birth || req.body.dateOfBirth || '').trim()
    const gender = String(req.body.gender || '').trim()
    const customGender = String(req.body.custom_gender || req.body.customGender || '').trim() || null

    if (!name || !username || !email || !password || !confirmPassword || !dateOfBirth || !gender) {
      mark('validate_required_fields', 'REGISTER_REQUIRED_FIELDS')
      return res.status(400).json({
        ok: false,
        message: 'Please fill in all required fields',
      })
    }

    if (!isValidEmail(email)) {
      mark('validate_email', 'REGISTER_EMAIL_INVALID')
      return res.status(400).json({
        ok: false,
        message: 'Email is not valid',
      })
    }

    if (!isAllowedEmail(email)) {
  mark('validate_email_domain', 'REGISTER_EMAIL_DOMAIN_NOT_ALLOWED')
  return res.status(400).json({
    ok: false,
    message: 'Only Gmail, Yahoo, Outlook, Hotmail, and iCloud accounts are allowed',
  })
}

    if (username.length < 3 || username.length > 30) {
  mark('validate_username', 'REGISTER_USERNAME_LENGTH')
  return res.status(400).json({
    ok: false,
    message: 'Username must be 3–30 characters.',
  })
}

if (!/^[A-Za-z0-9_]+$/.test(username)) {
  mark('validate_username', 'REGISTER_USERNAME_FORMAT')
  return res.status(400).json({
    ok: false,
    message: 'Username can only contain English letters, numbers, and underscores.',
  })
}

    if (password.length < 6) {
      mark('validate_password', 'REGISTER_PASSWORD_TOO_SHORT')
      return res.status(400).json({
        ok: false,
        message: 'Password must be at least 6 characters',
      })
    }

    if (password !== confirmPassword) {
      mark('validate_password', 'REGISTER_PASSWORD_MISMATCH')
      return res.status(400).json({
        ok: false,
        message: 'Password and confirm password do not match',
      })
    }

    if (!['female', 'male', 'custom'].includes(gender)) {
      mark('validate_gender', 'REGISTER_GENDER_INVALID')
      return res.status(400).json({
        ok: false,
        message: 'Gender is not valid',
      })
    }

    if (gender === 'custom' && !customGender) {
      mark('validate_gender', 'REGISTER_CUSTOM_GENDER_REQUIRED')
      return res.status(400).json({
        ok: false,
        message: 'Please select custom gender',
      })
    }

    const age = calculateAge(dateOfBirth)

    if (age === null || age < 0) {
      mark('validate_birth_date', 'REGISTER_BIRTH_DATE_INVALID')
      return res.status(400).json({
        ok: false,
        message: 'Date of birth is not valid',
      })
    }

    mark('check_existing_account')
    const [
  { data: existingEmail, error: emailLookupError },
  { data: existingUsername, error: usernameLookupError },
] = await Promise.all([
  supabase
    .from('users')
    .select('id')
    .eq('email', email)
    .maybeSingle(),
  supabase
    .from('users')
    .select('id')
    .ilike('username', escapeLikePattern(username))
    .maybeSingle(),
])

if (emailLookupError) throw emailLookupError
if (usernameLookupError) throw usernameLookupError

if (existingEmail) {
  mark('check_existing_account', 'REGISTER_EMAIL_EXISTS')
  return res.status(409).json({
    ok: false,
    message: 'Email already exists',
  })
}

if (existingUsername) {
  mark('check_existing_account', 'REGISTER_USERNAME_EXISTS')
  return res.status(409).json({
    ok: false,
    message: 'This username is already taken.',
  })
}

    mark('hash_password')
    const passwordHash = hashPassword(password)

    mark('insert_account')
    const { data, error } = await supabase
      .from('users')
      .insert({
        name,
        username,
        email,
        password_hash: passwordHash,
        date_of_birth: dateOfBirth,
        gender,
        custom_gender: gender === 'custom' ? customGender : null,
        avatar_url: null,
        bio: '',
        work: '',
        location: '',
        social_links: [],
        role: 'reader',
        is_author: false,
        is_active: true,
        is_email_verified: false,
        updated_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (error) throw error

    mark('create_device_session')
    const session = await createReaderDeviceSession({
      req,
      userId: data.id,
      deviceKey: req.body.deviceKey,
    })
    mark('issue_token')
    const token = createUserToken(data, session)

    return res.status(200).json({
      ok: true,
      token,
      user: publicUser(data),
      deviceKey: session.deviceKey,
    })

  } catch (error) {
    markRequestDiagnostic({ error_code: diagnosticAuthErrorCode(error, 'REGISTER_FAILED') })
    console.error('REGISTER USER ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to create account',
      error: error.message,
    })
  }
}

export async function loginUser(req, res) {
  const mark = (stage, errorCode) => markRequestDiagnostic({
    feature: 'reader_login',
    stage,
    ...(errorCode ? { error_code: errorCode } : {}),
  })
  mark('validate_request')
  let verifiedUserId = ''
  try {
    if (!process.env.JWT_SECRET) {
      recordReaderLoginIssue({ code: 'LOGIN_OTHER', source: 'LOGIN' })
      mark('configuration', 'JWT_SECRET_MISSING')
      return res.status(500).json({
        ok: false,
        message: 'JWT_SECRET is missing',
      })
    }

    const identifier = String(req.body.identifier || req.body.email || '').trim()
    const password = String(req.body.password || '')

    if (!identifier || !password) {
      recordReaderLoginIssue({ code: 'LOGIN_OTHER', source: 'LOGIN' })
      mark('validate_required_fields', 'LOGIN_REQUIRED_FIELDS')
      return res.status(400).json({
        ok: false,
        message: 'Email/username and password are required',
      })
    }

    const isEmailLogin = isValidEmail(identifier)

    let query = supabase
      .from('users')
      .select('*')
      .eq('is_active', true)

    if (isEmailLogin) {
      query = query.eq('email', normalizeEmail(identifier))
    } else {
      query = query.ilike(
        'username',
        escapeLikePattern(normalizeUsername(identifier))
      )
    }

    mark('lookup_account')
    const { data, error } = await query.maybeSingle()

    if (error) throw error

    mark('verify_credentials')
    if (!data || !verifyPassword(password, data.password_hash)) {
      recordReaderLoginIssue({ code: 'INVALID_CREDENTIALS', source: 'LOGIN' })
      mark('verify_credentials', 'INVALID_CREDENTIALS')
      return res.status(401).json({
        ok: false,
        message: 'Email, username, or password is incorrect',
      })
    }
    verifiedUserId = data.id

mark('check_account_access')
if (!(await accountLifecycle.canAccess(data.id))) {
  mark('check_account_access', 'ACCOUNT_ACCESS_DISABLED')
  return res.status(403).json({
    ok: false,
    code: 'ACCOUNT_ACCESS_DISABLED',
    message: 'Account is no longer active',
  })
}

mark('load_security_settings')
const settings = await getReaderSecuritySettings(data.id)
    const recoveryRequested = req.body?.device_recovery === true
    const emailRequired = recoveryRequested || Boolean(settings.email_2fa_enabled)
    const pinRequired = Boolean(settings.pin_hash)

    if (emailRequired || pinRequired) {
      const deviceKey = requireReaderDeviceKeyValue(req.body?.deviceKey)
      mark('check_challenge_limit')
      const { count, error: countError } = await supabase
        .from('reader_security_challenges')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', data.id)
        .eq('purpose', 'login')
        .gte('created_at', new Date(Date.now() - 60 * 60 * 1000).toISOString())
      if (countError) throw countError
      if (Number(count || 0) >= 5) {
        recordReaderLoginIssue({ userId: verifiedUserId, code: 'READER_LOGIN_CHALLENGE_LIMIT', source: 'LOGIN' })
        mark('check_challenge_limit', 'READER_LOGIN_CHALLENGE_LIMIT')
        return res.status(429).json({
          ok: false,
          code: 'READER_LOGIN_CHALLENGE_LIMIT',
          message: 'Too many login verification requests. Please try again later.',
        })
      }

      let challengeId
      let expiresAt
      if (emailRequired) {
        mark('create_email_challenge')
        const result = await createReaderEmailChallenge({
          userId: data.id,
          email: data.email,
          purpose: 'login',
          deviceKey,
        })
        challengeId = result.challengeId
        expiresAt = result.expiresAt

        if (recoveryRequested) {
          const { data: marked, error: markError } =
            await supabase
              .from('reader_security_challenges')
              .update({
                device_recovery_requested: true,
              })
              .eq('id', challengeId)
              .eq('user_id', data.id)
              .eq('purpose', 'login')
              .is('consumed_at', null)
              .select('id')
              .single()

          if (markError || !marked) {
            throw markError || new Error(
              'READER_RECOVERY_MARK_FAILED'
            )
          }
        }
      } else {
        challengeId = crypto.randomUUID()
        expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
        mark('create_pin_challenge')
        const { error: challengeError } = await supabase
          .from('reader_security_challenges')
          .insert({
            id: challengeId,
            user_id: data.id,
            purpose: 'login',
            device_key_hash: crypto.createHash('sha256').update(deviceKey).digest('hex'),
            expires_at: expiresAt,
          })
        if (challengeError) throw challengeError
      }

      return res.status(202).json({
        ok: true,
        verification_required: true,
        challenge_id: challengeId,
        email_required: emailRequired,
        pin_required: pinRequired,
        device_recovery: recoveryRequested,
        expires_at: expiresAt,
        deviceKey,
      })
    }

    mark('create_device_session')
    const session = await createReaderDeviceSession({
      req,
      userId: data.id,
      deviceKey: req.body.deviceKey,
    })
    mark('issue_token')
    const token = createUserToken(data, session)

    return res.status(200).json({
      ok: true,
      token,
      user: publicUser(data),
      deviceKey: session.deviceKey,
    })

  } catch (error) {
    markRequestDiagnostic({ error_code: diagnosticAuthErrorCode(error, 'LOGIN_FAILED') })
    recordReaderLoginIssue({
      userId: verifiedUserId,
      code: error.code || 'LOGIN_OTHER',
      source: 'LOGIN',
    })
    if (error.code === 'READER_SESSION_LIMIT_REACHED') {
      return res.status(409).json({
        ok: false,
        code: 'READER_SESSION_LIMIT_REACHED',
        message: 'Maximum 5 active sessions. Please log out another device.',
      })
    }
    if (['READER_EMAIL_CODE_RATE_LIMIT', 'READER_EMAIL_CODE_COOLDOWN'].includes(error.code)) {
      return res.status(429).json({ ok: false, code: error.code, message: error.message })
    }
    console.error('LOGIN USER ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Login failed',
      error: error.message,
    })
  }
}


function readerRecoveryProofKey() {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is missing')
  }

  return crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update('shadow-reader-device-recovery-proof-v1')
    .digest()
}

function readerRecoveryCredentialVersion(user, settings) {
  return crypto
    .createHmac('sha256', readerRecoveryProofKey())
    .update(
      JSON.stringify([
        user.password_hash || '',
        user.email || '',
        settings.pin_hash || '',
        Boolean(settings.email_2fa_enabled),
      ])
    )
    .digest('hex')
}

async function completeReaderRecovery(
  req,
  res,
  challengeId,
  deviceKey
) {
  let proof

  try {
    proof = jwt.verify(
      String(req.body.recovery_proof || ''),
      readerRecoveryProofKey(),
      {
        algorithms: ['HS256'],
        audience: 'shadow-reader-device-recovery-v1',
      }
    )
  } catch {
    return res.status(401).json({
      ok: false,
      code: 'READER_RECOVERY_RESTART_REQUIRED',
    })
  }

  const keyHash = crypto
    .createHash('sha256')
    .update(deviceKey)
    .digest('hex')

  if (
    proof?.type !== 'reader_device_recovery' ||
    proof.challenge_id !== challengeId ||
    proof.device_hash !== keyHash ||
    !proof.sub
  ) {
    return res.status(401).json({
      ok: false,
      code: 'READER_RECOVERY_RESTART_REQUIRED',
    })
  }

  const target = req.body?.target_device_id

  if (
    target != null &&
    (
      typeof target !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target)
    )
  ) {
    return res.status(400).json({
      ok: false,
      code: 'READER_RECOVERY_TARGET_INVALID',
    })
  }

  const { data: user, error } = await supabase
    .from('users')
    .select('*')
    .eq('id', proof.sub)
    .eq('is_active', true)
    .maybeSingle()

  if (error) throw error

  if (
    !user ||
    !(await accountLifecycle.canAccess(user.id))
  ) {
    return res.status(403).json({
      ok: false,
      code: 'ACCOUNT_ACCESS_DISABLED',
    })
  }

  const settings = await getReaderSecuritySettings(
    user.id
  )

  if (
    proof.credential_version !==
    readerRecoveryCredentialVersion(user, settings)
  ) {
    return res.status(401).json({
      ok: false,
      code: 'READER_RECOVERY_RESTART_REQUIRED',
    })
  }

  try {
    const session = await recoverReaderDeviceSession({
      req,
      userId: user.id,
      deviceKey,
      challengeId,
      targetDeviceId: target,
    })

    return res.status(200).json({
      ok: true,
      token: createUserToken(user, session),
      user: publicUser(user),
      deviceKey: session.deviceKey,
    })
  } catch (err) {
    const reason = String(err?.message || '')

    if (
      /READER_RECOVERY_(TARGET_INVALID|TARGET_STALE|PROOF_INVALID|PROOF_ALREADY_USED|OVER_LIMIT_REVIEW_REQUIRED|ACCOUNT_UNAVAILABLE)|READER_SESSION_LIMIT_REACHED/.test(reason)
    ) {
      return res.status(409).json({
        ok: false,
        code: 'READER_RECOVERY_RESTART_REQUIRED',
      })
    }

    throw err
  }
}

export async function verifyReaderLogin(req, res) {
  const mark = (stage, errorCode) => markRequestDiagnostic({
    feature: 'reader_login_verify',
    stage,
    ...(errorCode ? { error_code: errorCode } : {}),
  })
  mark('validate_request')
  let verifiedUserId = ''
  try {
    const challengeId = String(req.body?.challenge_id || '')
    const deviceKey = String(req.body?.deviceKey || '')
    const code = String(req.body?.code || '')
    const pin = String(req.body?.pin || '')
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(challengeId) ||
        !/^[a-f0-9]{64}$/.test(deviceKey)) {
      recordReaderLoginIssue({ code: 'READER_LOGIN_CHALLENGE_INVALID', source: 'VERIFY' })
      return res.status(400).json({ ok: false, code: 'READER_LOGIN_CHALLENGE_INVALID' })
    }

    if (req.body?.recovery_proof != null) {
      return await completeReaderRecovery(
        req,
        res,
        challengeId,
        deviceKey
      )
    }

    mark('lookup_login_challenge')
    const { data: challenge, error: challengeError } = await supabase
      .from('reader_security_challenges')
      .select('id,user_id,email_code_hash,device_key_hash,expires_at,consumed_at,device_recovery_requested')
      .eq('id', challengeId)
      .eq('purpose', 'login')
      .is('consumed_at', null)
      .maybeSingle()
    if (challengeError) throw challengeError
    if (!challenge || new Date(challenge.expires_at).getTime() <= Date.now() ||
        !/^[a-f0-9]{64}$/.test(String(challenge.device_key_hash || ''))) {
      recordReaderLoginIssue({ code: 'READER_LOGIN_CHALLENGE_EXPIRED', source: 'VERIFY' })
      return res.status(401).json({ ok: false, code: 'READER_LOGIN_CHALLENGE_EXPIRED' })
    }
    mark('verify_device_key')
    const actualKeyHash = crypto.createHash('sha256').update(deviceKey).digest('hex')
    if (!crypto.timingSafeEqual(
      Buffer.from(actualKeyHash, 'hex'),
      Buffer.from(challenge.device_key_hash, 'hex')
    )) {
      recordReaderLoginIssue({ code: 'READER_LOGIN_DEVICE_MISMATCH', source: 'VERIFY' })
      return res.status(401).json({ ok: false, code: 'READER_LOGIN_DEVICE_MISMATCH' })
    }

    mark('lookup_account')
    const { data: user, error: userError } = await supabase.from('users')
      .select('*').eq('id', challenge.user_id).eq('is_active', true).maybeSingle()
    if (userError) throw userError
    if (!user) {
      recordReaderLoginIssue({ code: 'READER_LOGIN_CHALLENGE_INVALID', source: 'VERIFY' })
      return res.status(401).json({ ok: false, code: 'READER_LOGIN_CHALLENGE_INVALID' })
    }
    verifiedUserId = user.id

mark('check_account_access')
if (!(await accountLifecycle.canAccess(user.id))) {
  return res.status(403).json({
    ok: false,
    code: 'ACCOUNT_ACCESS_DISABLED',
    message: 'Account is no longer active',
  })
}

mark('load_security_settings')
const settings = await getReaderSecuritySettings(user.id)
        if (
      (
        settings.email_2fa_enabled ||
        challenge.device_recovery_requested
      ) &&
      !challenge.email_code_hash
    ) {
      recordReaderLoginIssue({ userId: verifiedUserId, code: 'READER_LOGIN_RESTART_REQUIRED', source: 'VERIFY' })
      return res.status(401).json({ ok: false, code: 'READER_LOGIN_RESTART_REQUIRED' })
    }
    mark('verify_pin')
    if (settings.pin_hash) {
      if (!/^(?:\d{4}|\d{6})$/.test(pin)) {
        recordReaderLoginIssue({ userId: verifiedUserId, code: 'READER_PIN_INVALID_FORMAT', source: 'VERIFY' })
        return res.status(400).json({ ok: false, code: 'READER_PIN_INVALID_FORMAT', message: 'Enter your existing 4-digit PIN or new 6-digit PIN.' })
      }
      const pinResult = await verifyReaderPinForUser(user.id, pin)
      if (!pinResult.ok) {
        recordReaderLoginIssue({ userId: verifiedUserId, code: pinResult.code, source: 'VERIFY' })
        return res.status(pinResult.code === 'READER_PIN_LOCKED' ? 429 : 401).json({
          ok: false,
          code: pinResult.code,
          locked_until: pinResult.lockedUntil || null,
          message: 'PIN is incorrect or temporarily locked.',
        })
      }
    }

    if (challenge.email_code_hash) {
      mark('verify_email_code')
      const verified = await consumeReaderEmailChallenge({
        userId: user.id,
        challengeId,
        purpose: 'login',
        code,
        deviceKey,
      })
      if (!verified.ok) {
        recordReaderLoginIssue({ userId: verifiedUserId, code: verified.code, source: 'VERIFY' })
        return res.status(401).json({ ok: false, code: verified.code, message: 'Invalid or expired email code.' })
      }
    } else {
      mark('consume_login_challenge')
      const { data: consumed, error: consumeError } = await supabase
        .from('reader_security_challenges')
        .update({ consumed_at: new Date().toISOString() })
        .eq('id', challengeId)
        .eq('user_id', user.id)
        .eq('purpose', 'login')
        .is('consumed_at', null)
        .gt('expires_at', new Date().toISOString())
        .select('id')
        .maybeSingle()
      if (consumeError) throw consumeError
      if (!consumed) {
        recordReaderLoginIssue({ userId: verifiedUserId, code: 'READER_LOGIN_CHALLENGE_EXPIRED', source: 'VERIFY' })
        return res.status(401).json({ ok: false, code: 'READER_LOGIN_CHALLENGE_EXPIRED' })
      }
    }

    if (challenge.device_recovery_requested === true) {
      const selection = await listReaderRecoveryDevices(
        user.id,
        deviceKey
      )

      const recoveryProof = jwt.sign(
        {
          type: 'reader_device_recovery',
          challenge_id: challengeId,
          device_hash: actualKeyHash,
          credential_version:
            readerRecoveryCredentialVersion(
              user,
              settings
            ),
        },
        readerRecoveryProofKey(),
        {
          algorithm: 'HS256',
          audience: 'shadow-reader-device-recovery-v1',
          subject: String(user.id),
          expiresIn: '4m',
        }
      )

      return res.status(200).json({
        ok: true,
        recovery_selection_required: true,
        recovery_proof: recoveryProof,
        recovery_user_id: user.id,
        ...selection,
      })
    }

    mark('create_device_session')
    const session = await createReaderDeviceSession({ req, userId: user.id, deviceKey })
    mark('issue_token')
    const token = createUserToken(user, session)
    return res.status(200).json({ ok: true, token, user: publicUser(user), deviceKey: session.deviceKey })
  } catch (error) {
    markRequestDiagnostic({ error_code: diagnosticAuthErrorCode(error, 'READER_LOGIN_VERIFICATION_UNAVAILABLE') })
    recordReaderLoginIssue({
      userId: verifiedUserId,
      code: error.code === 'READER_SESSION_LIMIT_REACHED'
        ? 'READER_SESSION_LIMIT_REACHED'
        : 'READER_LOGIN_VERIFICATION_UNAVAILABLE',
      source: 'VERIFY',
    })
    if (error.code === 'READER_SESSION_LIMIT_REACHED') {
      return res.status(409).json({
        ok: false,
        code: 'READER_SESSION_LIMIT_REACHED',
        message: 'Maximum 5 active sessions. Please log out another device.',
      })
    }
    console.error('VERIFY READER LOGIN ERROR:', error)
    return res.status(503).json({
      ok: false,
      code: 'READER_LOGIN_VERIFICATION_UNAVAILABLE',
      message: 'Login verification is temporarily unavailable.',
    })
  }
}

export async function requestPasswordReset(req, res) {
  try {
    const email = normalizeEmail(req.body.email)

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({
        ok: false,
        message: 'Valid email is required',
      })
    }

    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id, email, is_active')
      .eq('email', email)
      .eq('is_active', true)
      .maybeSingle()

    if (userError) throw userError

    if (!user) {
      return res.status(200).json({
        ok: true,
        message: 'If this email exists, a reset code has been sent.',
        email_sent: true,
      })
    }

    await supabase
      .from('password_reset_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .is('used_at', null)

    const otp = createResetOtp()
    const otpHash = hashResetOtp(user.email, otp)
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

    const { error: insertError } = await supabase
      .from('password_reset_tokens')
      .insert({
        user_id: user.id,
        token_hash: otpHash,
        expires_at: expiresAt,
        attempt_count: 0,
      })

    if (insertError) throw insertError

    const emailSent = await sendPasswordResetOtpEmail({ to: user.email, otp })

    return res.status(200).json({
      ok: true,
      message: 'If this email exists, a reset code has been sent.',
      email_sent: emailSent,
    })
  } catch (error) {
    console.error('REQUEST PASSWORD RESET ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to request password reset',
      error: error.message,
    })
  }
}

export async function resetPassword(req, res) {
  try {
    const email = normalizeEmail(req.body.email)
    const otp = String(req.body.otp || '').trim()
    const password = String(req.body.password || '')
    const confirmPassword = String(req.body.confirmPassword || '')

    if (!email || !isValidEmail(email)) {
      return res.status(400).json({
        ok: false,
        message: 'Valid email is required',
      })
    }

    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        ok: false,
        message: 'A valid 6-digit code is required',
      })
    }

    if (password.length < 6) {
      return res.status(400).json({
        ok: false,
        message: 'Password must be at least 6 characters',
      })
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        ok: false,
        message: 'Password and confirm password do not match',
      })
    }

    const { data: user, error: userError } = await supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .eq('is_active', true)
      .maybeSingle()

    if (userError) throw userError

    if (!user) {
      return res.status(400).json({
        ok: false,
        message: 'Reset code is invalid or expired',
      })
    }

    const otpHash = hashResetOtp(email, otp)

    const { data: resetRow, error: resetError } = await supabase
      .from('password_reset_tokens')
      .select('id, user_id, token_hash, expires_at, used_at, attempt_count')
      .eq('user_id', user.id)
      .is('used_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (resetError) throw resetError

    if (!resetRow || new Date(resetRow.expires_at).getTime() < Date.now()) {
      return res.status(400).json({
        ok: false,
        message: 'Reset code is invalid or expired',
      })
    }

    if (Number(resetRow.attempt_count || 0) >= 5) {
      await supabase
        .from('password_reset_tokens')
        .update({ used_at: new Date().toISOString() })
        .eq('id', resetRow.id)

      return res.status(400).json({
        ok: false,
        message: 'Too many wrong attempts. Please request a new code.',
      })
    }

    if (resetRow.token_hash !== otpHash) {
      await supabase
        .from('password_reset_tokens')
        .update({ attempt_count: Number(resetRow.attempt_count || 0) + 1 })
        .eq('id', resetRow.id)

      return res.status(400).json({
        ok: false,
        message: 'Reset code is incorrect',
      })
    }

    const passwordHash = hashPassword(password)
    const updatedAt = new Date().toISOString()

    const { data: updatedUser, error: updateUserError } = await supabase
      .from('users')
      .update({
        password_hash: passwordHash,
        updated_at: updatedAt,
      })
      .eq('id', user.id)
      .eq('is_active', true)
      .select()
      .single()

    if (updateUserError) throw updateUserError

    const { error: updateTokenError } = await supabase
      .from('password_reset_tokens')
      .update({ used_at: updatedAt })
      .eq('id', resetRow.id)

    if (updateTokenError) throw updateTokenError

    return res.status(200).json({
      ok: true,
      message: 'Password reset successfully',
      user: publicUser(updatedUser),
    })
  } catch (error) {
    console.error('RESET PASSWORD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to reset password',
      error: error.message,
    })
  }
}

export async function changePassword(req, res) {
  try {
    const userId = req.user?.user_id
    const currentPassword = String(req.body.current_password || req.body.currentPassword || '')
    const newPassword = String(req.body.new_password || req.body.newPassword || '')
    const confirmPassword = String(req.body.confirm_password || req.body.confirmPassword || '')

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({
        ok: false,
        message: 'Current password, new password, and confirmation are required',
      })
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        ok: false,
        message: 'New password must be at least 6 characters',
      })
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        ok: false,
        message: 'New password and confirm password do not match',
      })
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({
        ok: false,
        message: 'New password must be different from current password',
      })
    }

    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id, password_hash')
      .eq('id', userId)
      .eq('is_active', true)
      .maybeSingle()

    if (userError) throw userError

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    if (!verifyPassword(currentPassword, user.password_hash)) {
      return res.status(401).json({
        ok: false,
        message: 'Current password is incorrect',
      })
    }

    const { error: updateError } = await supabase
      .from('users')
      .update({
        password_hash: hashPassword(newPassword),
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId)
      .eq('is_active', true)

    if (updateError) throw updateError

    return res.status(200).json({
      ok: true,
      message: 'Password changed successfully',
    })
  } catch (error) {
    console.error('CHANGE PASSWORD ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to change password',
      error: error.message,
    })
  }
}


export async function requestEmailChange(req, res) {
  try {
    const userId = req.user?.user_id
    const currentPassword = String(
      req.body.current_password || req.body.currentPassword || ''
    )
    const newEmail = normalizeEmail(req.body.new_email || req.body.newEmail)

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!currentPassword || !newEmail) {
      return res.status(400).json({
        ok: false,
        message: 'Current password and new email are required',
      })
    }

    if (!isValidEmail(newEmail)) {
      return res.status(400).json({
        ok: false,
        message: 'Email is not valid',
      })
    }

    if (!isAllowedEmail(newEmail)) {
      return res.status(400).json({
        ok: false,
        message: 'Only Gmail, Yahoo, Outlook, Hotmail, and iCloud accounts are allowed',
      })
    }

    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id, email, password_hash, email_changed_at, is_active')
      .eq('id', userId)
      .eq('is_active', true)
      .maybeSingle()

    if (userError) throw userError

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    if (!verifyPassword(currentPassword, user.password_hash)) {
      return res.status(401).json({
        ok: false,
        message: 'Current password is incorrect',
      })
    }

    if (newEmail === normalizeEmail(user.email)) {
      return res.status(400).json({
        ok: false,
        message: 'New email must be different from current email',
      })
    }

    if (user.email_changed_at) {
      const lastChangedAt = new Date(user.email_changed_at).getTime()
      const nextChangeAt = lastChangedAt + EMAIL_CHANGE_COOLDOWN_MS

      if (Number.isFinite(lastChangedAt) && Date.now() < nextChangeAt) {
        return res.status(429).json({
          ok: false,
          code: 'EMAIL_CHANGE_COOLDOWN',
          message: 'Email can only be changed once every 30 days',
          next_change_at: new Date(nextChangeAt).toISOString(),
        })
      }
    }

    const { data: existingUser, error: existingUserError } = await supabase
      .from('users')
      .select('id')
      .eq('email', newEmail)
      .neq('id', userId)
      .maybeSingle()

    if (existingUserError) throw existingUserError

    if (existingUser) {
      return res.status(409).json({
        ok: false,
        message: 'Email already exists',
      })
    }

    const nowIso = new Date().toISOString()

    const { error: invalidateError } = await supabase
      .from('email_change_tokens')
      .update({ used_at: nowIso })
      .eq('user_id', userId)
      .is('used_at', null)

    if (invalidateError) throw invalidateError

    const otp = createResetOtp()
    const otpHash = hashEmailChangeOtp(userId, newEmail, otp)
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

    const { data: tokenRow, error: insertError } = await supabase
      .from('email_change_tokens')
      .insert({
        user_id: userId,
        new_email: newEmail,
        token_hash: otpHash,
        expires_at: expiresAt,
        attempt_count: 0,
      })
      .select('id')
      .single()

    if (insertError) throw insertError

    const emailSent = await sendEmailChangeOtpEmail({
      to: newEmail,
      otp,
    })

    if (!emailSent) {
      await supabase
        .from('email_change_tokens')
        .update({ used_at: new Date().toISOString() })
        .eq('id', tokenRow.id)

      return res.status(503).json({
        ok: false,
        message: 'Email service is not available right now',
      })
    }

    return res.status(200).json({
      ok: true,
      message: 'Verification code sent to your new email',
      email_sent: true,
      new_email: newEmail,
      expires_at: expiresAt,
    })
  } catch (error) {
    console.error('REQUEST EMAIL CHANGE ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to request email change',
      error: error.message,
    })
  }
}

export async function confirmEmailChange(req, res) {
  try {
    const userId = req.user?.user_id
    const newEmail = normalizeEmail(req.body.new_email || req.body.newEmail)
    const otp = String(req.body.otp || '').trim()

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!isValidEmail(newEmail)) {
      return res.status(400).json({
        ok: false,
        message: 'Email is not valid',
      })
    }

    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        ok: false,
        message: 'A valid 6-digit code is required',
      })
    }

    const { data: user, error: userError } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .eq('is_active', true)
      .maybeSingle()

    if (userError) throw userError

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    if (newEmail === normalizeEmail(user.email)) {
      return res.status(400).json({
        ok: false,
        message: 'New email must be different from current email',
      })
    }

    if (user.email_changed_at) {
      const lastChangedAt = new Date(user.email_changed_at).getTime()
      const nextChangeAt = lastChangedAt + EMAIL_CHANGE_COOLDOWN_MS

      if (Number.isFinite(lastChangedAt) && Date.now() < nextChangeAt) {
        return res.status(429).json({
          ok: false,
          code: 'EMAIL_CHANGE_COOLDOWN',
          message: 'Email can only be changed once every 30 days',
          next_change_at: new Date(nextChangeAt).toISOString(),
        })
      }
    }

    const { data: tokenRow, error: tokenError } = await supabase
      .from('email_change_tokens')
      .select('id, new_email, token_hash, expires_at, used_at, attempt_count')
      .eq('user_id', userId)
      .eq('new_email', newEmail)
      .is('used_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (tokenError) throw tokenError

    if (!tokenRow || new Date(tokenRow.expires_at).getTime() < Date.now()) {
      if (tokenRow?.id) {
        await supabase
          .from('email_change_tokens')
          .update({ used_at: new Date().toISOString() })
          .eq('id', tokenRow.id)
      }

      return res.status(400).json({
        ok: false,
        message: 'Verification code is invalid or expired',
      })
    }

    if (Number(tokenRow.attempt_count || 0) >= 5) {
      await supabase
        .from('email_change_tokens')
        .update({ used_at: new Date().toISOString() })
        .eq('id', tokenRow.id)

      return res.status(400).json({
        ok: false,
        message: 'Too many wrong attempts. Please request a new code.',
      })
    }

    const otpHash = hashEmailChangeOtp(userId, newEmail, otp)

    if (tokenRow.token_hash !== otpHash) {
      const nextAttemptCount = Number(tokenRow.attempt_count || 0) + 1
      const updatePayload = {
        attempt_count: nextAttemptCount,
      }

      if (nextAttemptCount >= 5) {
        updatePayload.used_at = new Date().toISOString()
      }

      await supabase
        .from('email_change_tokens')
        .update(updatePayload)
        .eq('id', tokenRow.id)

      return res.status(400).json({
        ok: false,
        message:
          nextAttemptCount >= 5
            ? 'Too many wrong attempts. Please request a new code.'
            : 'Verification code is incorrect',
      })
    }

    const { data: existingUser, error: existingUserError } = await supabase
      .from('users')
      .select('id')
      .eq('email', newEmail)
      .neq('id', userId)
      .maybeSingle()

    if (existingUserError) throw existingUserError

    if (existingUser) {
      return res.status(409).json({
        ok: false,
        message: 'Email already exists',
      })
    }

    const now = new Date()
    const nowIso = now.toISOString()

    const { data: updatedUser, error: updateUserError } = await supabase
      .from('users')
      .update({
        email: newEmail,
        email_changed_at: nowIso,
        is_email_verified: true,
        updated_at: nowIso,
      })
      .eq('id', userId)
      .eq('is_active', true)
      .select()
      .single()

    if (updateUserError) throw updateUserError

    const { error: usedError } = await supabase
      .from('email_change_tokens')
      .update({ used_at: nowIso })
      .eq('user_id', userId)
      .is('used_at', null)

    if (usedError) throw usedError

    return res.status(200).json({
      ok: true,
      message: 'Email changed successfully',
      user: publicUser(updatedUser),
      token: createUserToken(updatedUser, {
        sessionId: req.user.session_id,
        deviceId: req.user.device_id,
        jwtId: req.user.jwt_id,
      }),
      next_change_at: new Date(
        now.getTime() + EMAIL_CHANGE_COOLDOWN_MS
      ).toISOString(),
    })
  } catch (error) {
    console.error('CONFIRM EMAIL CHANGE ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to change email',
      error: error.message,
    })
  }
}

export async function getMeSummary(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const mailCutoff = new Date()
    mailCutoff.setDate(mailCutoff.getDate() - 365)

    const reminderCutoff = new Date()
    reminderCutoff.setDate(reminderCutoff.getDate() - 7)

    const [
      userResult,
      walletResult,
      authorPageResult,
      unreadResult,
    ] = await Promise.all([
      supabase
        .from('users')
        .select(
          'id, name, username, email, email_changed_at, avatar_url, bio, work, location, social_links, date_of_birth, date_of_birth_updated_at, gender, custom_gender, role, is_author, is_active, is_email_verified, created_at, updated_at, author_tutorial_progress'
        )
        .eq('id', userId)
        .eq('is_active', true)
        .maybeSingle(),

      supabase
        .from('user_wallets')
        .select(
          'diamond_balance, gem_balance, voucher_balance'
        )
        .eq('user_id', userId)
        .maybeSingle(),

      supabase
        .from('author_pages')
        .select(
          'id, user_id, page_name, page_username, page_slug, bio, avatar_url, cover_url, status, total_stories, total_followers, created_at, updated_at'
        )
        .eq('user_id', userId)
        .maybeSingle(),

      supabase
        .from('reader_mails')
        .select('id', {
          count: 'exact',
          head: true,
        })
        .eq('user_id', userId)
        .eq('is_read', false)
        .is('deleted_at', null)
        .gte('created_at', mailCutoff.toISOString())
        .or(
          `reference_id.is.null,reference_id.not.ilike.daily_checkin_reminder_%,created_at.gte.${reminderCutoff.toISOString()}`
        ),
    ])

    const error =
      userResult.error ||
      walletResult.error ||
      authorPageResult.error ||
      unreadResult.error

    if (error) throw error

    if (!userResult.data) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    const wallet = walletResult.data || {}
    const coinBalance = Number(
      wallet.gem_balance || 0
    )
    const authorPage =
      authorPageResult.data || null
    const inboxUnreadCount = Math.max(
      0,
      Number(unreadResult.count || 0)
    )

    res.setHeader(
      'Cache-Control',
      'private, no-store'
    )

    return res.status(200).json({
      ok: true,
      user: publicUser(userResult.data),
      wallet: {
        diamond_balance: Number(
          wallet.diamond_balance || 0
        ),
        gem_balance: coinBalance,
        coin_balance: coinBalance,
        voucher_balance: Number(
          wallet.voucher_balance || 0
        ),
      },
      has_author_page: Boolean(authorPage),
      author_page: authorPage,
      inbox_unread_count: inboxUnreadCount,
    })
  } catch (error) {
    console.error(
      'GET ME SUMMARY ERROR:',
      error
    )

    return res.status(500).json({
      ok: false,
      message: 'Failed to load account summary',
      error: error.message,
    })
  }
}



export async function getCurrentUser(req, res) {
  try {
    const userId = req.user?.user_id
    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const [userResult, binanceResult] = await Promise.all([
      supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .eq('is_active', true)
        .maybeSingle(),
      supabase
        .from('reader_binance_payment_profiles')
        .select('binance_account_name,binance_uid')
        .eq('user_id', userId)
        .maybeSingle(),
    ])

    if (userResult.error) throw userResult.error
    if (binanceResult.error) throw binanceResult.error
    if (!userResult.data) {
      return res.status(404).json({ ok: false, message: 'User not found' })
    }

    return res.status(200).json({
      ok: true,
      user: {
        ...publicUser(userResult.data),
        payment_account_name: userResult.data.payment_account_name || '',
        binance_name: binanceResult.data?.binance_account_name || '',
        binance_uid: binanceResult.data?.binance_uid || '',
      },
    })
  } catch (error) {
    console.error('GET CURRENT USER ERROR:', String(error?.message || error).slice(0, 200))
    return res.status(500).json({ ok: false, message: 'Failed to fetch user' })
  }
}

export async function updateUserAvatar(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const avatarUrl = String(req.body.avatar_url || req.body.avatarUrl || '').trim()

    if (!avatarUrl) {
      return res.status(400).json({
        ok: false,
        message: 'Avatar URL is required',
      })
    }

    const { data, error } = await supabase
      .from('users')
      .update({
        avatar_url: avatarUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId)
      .eq('is_active', true)
      .select()
      .single()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Profile photo updated',
      user: publicUser(data),
    })
  } catch (error) {
    console.error('UPDATE USER AVATAR ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to update profile photo',
      error: error.message,
    })
  }
}

export async function updateUserProfile(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const name = String(req.body.name || '').trim()
    const bio = String(req.body.bio || '').trim()
    const work = String(req.body.work || '').trim()
    const location = String(req.body.location || '').trim()
    const socialLinks = normalizeProfileLinks(req.body.social_links || req.body.socialLinks)

    if (!name) {
      return res.status(400).json({
        ok: false,
        message: 'Display name is required',
      })
    }

    if (name.length < 2) {
      return res.status(400).json({
        ok: false,
        message: 'Display name must be at least 2 characters',
      })
    }

    if (bio.length > 180) {
      return res.status(400).json({
        ok: false,
        message: 'Bio must be 180 characters or less',
      })
    }

    if (work.length > 80 || location.length > 80) {
      return res.status(400).json({
        ok: false,
        message: 'Work and location must be 80 characters or less',
      })
    }

    const { data: currentUser, error: currentUserError } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .eq('is_active', true)
      .maybeSingle()

    if (currentUserError) throw currentUserError

    if (!currentUser) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    const username =
      req.body.username === undefined
        ? currentUser.username
        : normalizeUsername(req.body.username)

    if (!username) {
      return res.status(400).json({
        ok: false,
        message: 'Username is required',
      })
    }

    if (username.length < 3 || username.length > 30) {
  return res.status(400).json({
    ok: false,
    message: 'Username must be 3–30 characters.',
  })
}

if (!/^[A-Za-z0-9_]+$/.test(username)) {
  return res.status(400).json({
    ok: false,
    message: 'Username can only contain English letters, numbers, and underscores.',
  })
}

    const now = new Date()
    const nowIso = now.toISOString()
    const isNameChanged = name !== String(currentUser.name || '').trim()
    const isUsernameChanged = username !== currentUser.username

    if (isNameChanged && currentUser.name_changed_at) {
      const nextNameChangeAt = new Date(currentUser.name_changed_at).getTime() + 14 * 24 * 60 * 60 * 1000

      if (now.getTime() < nextNameChangeAt) {
        return res.status(429).json({
          ok: false,
          message: 'Display name can only be changed once every 2 weeks',
        })
      }
    }

    if (isUsernameChanged && currentUser.username_changed_at) {
      const nextUsernameChangeAt = new Date(currentUser.username_changed_at).getTime() + 7 * 24 * 60 * 60 * 1000

      if (now.getTime() < nextUsernameChangeAt) {
        return res.status(429).json({
          ok: false,
          message: 'Username can only be changed once every 1 week',
        })
      }
    }

    if (isUsernameChanged) {
      const { data: existingUser, error: existingUserError } = await supabase
        .from('users')
        .select('id')
        .ilike('username', escapeLikePattern(username))
        .neq('id', userId)
        .maybeSingle()

      if (existingUserError) throw existingUserError

      if (existingUser) {
        return res.status(409).json({
          ok: false,
          message: 'Username already exists',
        })
      }
    }

    const updatePayload = {
      name,
      username,
      bio,
      work,
      location,
      social_links: socialLinks,
      updated_at: nowIso,
    }

    if (isNameChanged) updatePayload.name_changed_at = nowIso
    if (isUsernameChanged) updatePayload.username_changed_at = nowIso

    const { data, error } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('id', userId)
      .eq('is_active', true)
      .select()
      .single()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Profile updated',
      user: publicUser(data),
      token: isUsernameChanged
        ? createUserToken(data, {
            sessionId: req.user.session_id,
            deviceId: req.user.device_id,
            jwtId: req.user.jwt_id,
          })
        : undefined,
    })
  } catch (error) {
    console.error('UPDATE USER PROFILE ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to update profile',
      error: error.message,
    })
  }
}

export async function updateDateOfBirth(req, res) {
  try {
    const userId = req.user?.user_id
    const dateOfBirth = String(
      req.body.date_of_birth || req.body.dateOfBirth || ''
    ).trim()

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      return res.status(400).json({
        ok: false,
        message: 'Date of birth is not valid',
      })
    }

    const birthDate = new Date(`${dateOfBirth}T00:00:00Z`)
    const normalizedDate = Number.isNaN(birthDate.getTime())
      ? ''
      : birthDate.toISOString().slice(0, 10)
    const age = calculateAge(dateOfBirth)

    if (
      normalizedDate !== dateOfBirth ||
      age === null ||
      age < 0 ||
      age > 120
    ) {
      return res.status(400).json({
        ok: false,
        message: 'Date of birth is not valid',
      })
    }

    const { data: currentUser, error: currentUserError } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .eq('is_active', true)
      .maybeSingle()

    if (currentUserError) throw currentUserError

    if (!currentUser) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    if (String(currentUser.date_of_birth || '') === dateOfBirth) {
      return res.status(200).json({
        ok: true,
        message: 'Date of birth is unchanged',
        user: publicUser(currentUser),
      })
    }

    const now = new Date()
    const nowIso = now.toISOString()
    const cooldownMs = 7 * 24 * 60 * 60 * 1000

    if (currentUser.date_of_birth_updated_at) {
      const lastChangedAt = new Date(
        currentUser.date_of_birth_updated_at
      ).getTime()
      const nextChangeAt = lastChangedAt + cooldownMs

      if (Number.isFinite(lastChangedAt) && now.getTime() < nextChangeAt) {
        return res.status(429).json({
          ok: false,
          code: 'DATE_OF_BIRTH_CHANGE_COOLDOWN',
          message: 'Date of birth can only be changed once every 7 days',
          next_change_at: new Date(nextChangeAt).toISOString(),
        })
      }
    }

    const { data, error } = await supabase
      .from('users')
      .update({
        date_of_birth: dateOfBirth,
        date_of_birth_updated_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', userId)
      .eq('is_active', true)
      .select()
      .single()

    if (error) throw error

    return res.status(200).json({
      ok: true,
      message: 'Date of birth updated',
      user: publicUser(data),
      next_change_at: new Date(
        now.getTime() + cooldownMs
      ).toISOString(),
    })
  } catch (error) {
    console.error('UPDATE DATE OF BIRTH ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to update date of birth',
      error: error.message,
    })
  }
}



export async function updatePaymentProfile(req, res) {
  try {
    const userId = req.user?.user_id
    if (!userId) {
      return res.status(401).json({ ok: false, message: 'Unauthorized' })
    }

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? req.body
      : {}
    const hasBank = Object.prototype.hasOwnProperty.call(body, 'payment_account_name')
    const hasBinanceName = Object.prototype.hasOwnProperty.call(body, 'binance_name')
    const hasBinanceUid = Object.prototype.hasOwnProperty.call(body, 'binance_uid')

    if (!hasBank && !hasBinanceName && !hasBinanceUid) {
      return res.status(400).json({ ok: false, message: 'Payment profile details are required' })
    }
    if (hasBinanceName !== hasBinanceUid) {
      return res.status(400).json({ ok: false, message: 'Binance Name and UID must be provided together' })
    }
    if ((hasBank && typeof body.payment_account_name !== 'string') ||
        (hasBinanceName && typeof body.binance_name !== 'string') ||
        (hasBinanceUid && typeof body.binance_uid !== 'string')) {
      return res.status(400).json({ ok: false, message: 'Invalid payment profile field type' })
    }

    const [userResult, binanceResult] = await Promise.all([
      supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .eq('is_active', true)
        .maybeSingle(),
      supabase
        .from('reader_binance_payment_profiles')
        .select('binance_account_name,binance_uid')
        .eq('user_id', userId)
        .maybeSingle(),
    ])
    if (userResult.error) throw userResult.error
    if (binanceResult.error) throw binanceResult.error
    if (!userResult.data) {
      return res.status(404).json({ ok: false, message: 'User not found' })
    }

    const bankName = hasBank
      ? body.payment_account_name.trim().toUpperCase()
      : String(userResult.data.payment_account_name || '')
    const binanceName = hasBinanceName
      ? body.binance_name.trim()
      : String(binanceResult.data?.binance_account_name || '')
    const binanceUid = hasBinanceUid
      ? body.binance_uid.trim()
      : String(binanceResult.data?.binance_uid || '')

    if ((bankName && (bankName.length < 2 || bankName.length > 80)) ||
        (binanceName && (binanceName.length < 2 || binanceName.length > 80))) {
      return res.status(400).json({ ok: false, message: 'Payment account names must contain 2–80 characters' })
    }
    if ((binanceName && !binanceUid) || (!binanceName && binanceUid)) {
      return res.status(400).json({ ok: false, message: 'Binance Name and UID are both required' })
    }
    if (binanceUid && !/^[0-9]{5,20}$/.test(binanceUid)) {
      return res.status(400).json({ ok: false, message: 'Binance UID must contain 5–20 digits' })
    }
    if (!bankName && !binanceName) {
      return res.status(400).json({ ok: false, message: 'Bank or Binance account details are required' })
    }

    if (hasBinanceName && (
      binanceName !== String(binanceResult.data?.binance_account_name || '') ||
      binanceUid !== String(binanceResult.data?.binance_uid || '')
    )) {
      const { error } = await supabase
        .from('reader_binance_payment_profiles')
        .upsert({
          user_id: userId,
          binance_account_name: binanceName,
          binance_uid: binanceUid,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' })
      if (error) throw error
    }

    let savedUser = userResult.data
    if (hasBank && bankName !== String(userResult.data.payment_account_name || '')) {
      const { data, error } = await supabase
        .from('users')
        .update({
          payment_account_name: bankName,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId)
        .eq('is_active', true)
        .select()
        .single()
      if (error) throw error
      savedUser = data
    }

    return res.status(200).json({
      ok: true,
      message: 'Payment profile saved',
      user: {
        ...publicUser(savedUser),
        payment_account_name: bankName,
        binance_name: binanceName,
        binance_uid: binanceUid,
      },
    })
  } catch (error) {
    console.error('UPDATE PAYMENT PROFILE ERROR:', String(error?.message || error).slice(0, 200))
    return res.status(500).json({ ok: false, message: 'Failed to save payment profile' })
  }
}

async function getPublicActiveFrame(user) {
  const { data: selection, error: selectionError } = await supabase
    .from('reader_profile_frame_selections')
    .select('frame_id')
    .eq('user_id', user.id)
    .maybeSingle()
  if (selectionError) throw selectionError
  if (!selection?.frame_id) return null

  const { data: frame, error: frameError } = await supabase
    .from('profile_frames')
    .select('id, name, image_url, access_tier')
    .eq('id', selection.frame_id)
    .eq('is_active', true)
    .maybeSingle()
  if (frameError) throw frameError
  if (!frame) return null
  if (frame.access_tier === 'free') return frame
  if (frame.access_tier === 'premium') {
    return user.is_premium === true && user.premium_expires_at && Date.parse(user.premium_expires_at) > Date.now() ? frame : null
  }
  if (!['coins', 'diamonds'].includes(frame.access_tier)) return null

  const { data: purchase, error: purchaseError } = await supabase
    .from('reader_profile_frame_purchases')
    .select('expires_at')
    .eq('user_id', user.id)
    .eq('frame_id', frame.id)
    .eq('currency', frame.access_tier)
    .order('purchased_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (purchaseError) throw purchaseError
  return purchase && (frame.access_tier === 'diamonds' || (purchase.expires_at && Date.parse(purchase.expires_at) > Date.now())) ? frame : null
}

export async function getPublicUserProfile(req, res) {
  try {
    const currentUserId = req.user?.user_id || ''
    const username = normalizeUsername(req.params.username)

    if (!username) {
      return res.status(400).json({
        ok: false,
        message: 'Username is required',
      })
    }

    const { data: user, error } = await supabase
      .from('users')
      .select('*')
      .eq('username', username)
      .eq('is_active', true)
      .maybeSingle()

    if (error) throw error

    if (!user) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    const [counts, isFollowing, activeFrame] = await Promise.all([
      getUserFollowCounts(user.id),
      isFollowingUser(currentUserId, user.id),
      getPublicActiveFrame(user).catch((frameError) => {
        console.error('GET PUBLIC USER FRAME ERROR:', frameError)
        return null
      }),
    ])

    return res.status(200).json({
      ok: true,
      user: { ...publicUserProfile(user, counts, isFollowing), profile_frame: activeFrame },
    })
  } catch (error) {
    console.error('GET PUBLIC USER PROFILE ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to fetch profile',
      error: error.message,
    })
  }
}

export async function followUser(req, res) {
  try {
    const followerUserId = req.user?.user_id
    const username = normalizeUsername(req.params.username)

    if (!followerUserId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!username) {
      return res.status(400).json({
        ok: false,
        message: 'Username is required',
      })
    }

    const { data: targetUser, error: targetError } = await supabase
      .from('users')
      .select('*')
      .eq('username', username)
      .eq('is_active', true)
      .maybeSingle()

    if (targetError) throw targetError

    if (!targetUser) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    if (targetUser.id === followerUserId) {
      return res.status(400).json({
        ok: false,
        message: 'You cannot follow yourself',
      })
    }

    const { error: followError } = await supabase
      .from('user_follows')
      .insert({
        follower_user_id: followerUserId,
        following_user_id: targetUser.id,
      })

    if (followError && followError.code !== '23505') throw followError

    const counts = await getUserFollowCounts(targetUser.id)

    return res.status(200).json({
      ok: true,
      message: 'User followed',
      is_following: true,
      ...counts,
    })
  } catch (error) {
    console.error('FOLLOW USER ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to follow user',
      error: error.message,
    })
  }
}

export async function unfollowUser(req, res) {
  try {
    const followerUserId = req.user?.user_id
    const username = normalizeUsername(req.params.username)

    if (!followerUserId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!username) {
      return res.status(400).json({
        ok: false,
        message: 'Username is required',
      })
    }

    const { data: targetUser, error: targetError } = await supabase
      .from('users')
      .select('*')
      .eq('username', username)
      .eq('is_active', true)
      .maybeSingle()

    if (targetError) throw targetError

    if (!targetUser) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    const { error: deleteError } = await supabase
      .from('user_follows')
      .delete()
      .eq('follower_user_id', followerUserId)
      .eq('following_user_id', targetUser.id)

    if (deleteError) throw deleteError

    const counts = await getUserFollowCounts(targetUser.id)

    return res.status(200).json({
      ok: true,
      message: 'User unfollowed',
      is_following: false,
      ...counts,
    })
  } catch (error) {
    console.error('UNFOLLOW USER ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to unfollow user',
      error: error.message,
    })
  }
}

function normalizePage(value, fallback = 1) {
  const number = Number(value)

  if (!Number.isFinite(number) || number <= 0) return fallback

  return Math.floor(number)
}

function normalizeListLimit(value, fallback = 20, max = 50) {
  const number = Number(value)

  if (!Number.isFinite(number) || number <= 0) return fallback

  return Math.min(Math.floor(number), max)
}

function publicFollowUser(user, isFollowing = false, isFollowedBy = false) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    avatar_url: user.avatar_url || null,
    bio: user.bio || '',
    work: user.work || '',
    location: user.location || '',
    is_author: Boolean(user.is_author),
    is_premium: Boolean(user.is_premium),
    is_following: Boolean(isFollowing),
    is_followed_by: Boolean(isFollowedBy),
    can_follow_back: Boolean(isFollowedBy && !isFollowing),
  }
}

async function getUserByUsername(username) {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('username', username)
    .eq('is_active', true)
    .maybeSingle()

  if (error) throw error

  return data
}

async function enrichFollowUsers(users, currentUserId) {
  const userIds = [
    ...new Set(
      users
        .map((user) => String(user?.id || '').trim())
        .filter(Boolean)
    ),
  ]

  if (!userIds.length || !currentUserId) {
    return users.map((user) =>
      publicFollowUser(user, false, false)
    )
  }

  const [
    followingResult,
    followedByResult,
  ] = await Promise.all([
    supabase
      .from('user_follows')
      .select('following_user_id')
      .eq('follower_user_id', currentUserId)
      .in('following_user_id', userIds),
    supabase
      .from('user_follows')
      .select('follower_user_id')
      .eq('following_user_id', currentUserId)
      .in('follower_user_id', userIds),
  ])

  if (followingResult.error) {
    throw followingResult.error
  }

  if (followedByResult.error) {
    throw followedByResult.error
  }

  const followingIds = new Set(
    (followingResult.data || []).map((item) =>
      String(item.following_user_id)
    )
  )

  const followedByIds = new Set(
    (followedByResult.data || []).map((item) =>
      String(item.follower_user_id)
    )
  )

  return users.map((user) => {
    const userId = String(user?.id || '')

    return publicFollowUser(
      user,
      followingIds.has(userId),
      followedByIds.has(userId)
    )
  })
}

export async function getUserFollowers(req, res) {
  try {
    const currentUserId = req.user?.user_id || ''
    const username = normalizeUsername(req.params.username)
    const q = String(req.query.q || '').trim()
    const page = normalizePage(req.query.page)
    const limit = normalizeListLimit(req.query.limit)
    const from = (page - 1) * limit
    const to = from + limit - 1

    if (!username) {
      return res.status(400).json({
        ok: false,
        message: 'Username is required',
      })
    }

    const targetUser = await getUserByUsername(username)

    if (!targetUser) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    let query = supabase
      .from('user_follows')
      .select('follower:users!user_follows_follower_user_id_fkey!inner(id, name, username, avatar_url, bio, work, location, is_author)', { count: 'exact' })
      .eq('follower.is_active', true)
      .eq('following_user_id', targetUser.id)
      .order('created_at', { ascending: false })

    if (q) {
      query = query.or(`name.ilike.%${q}%,username.ilike.%${q}%`, {
        foreignTable: 'follower',
      })
    }

    const { data, error, count } = await query.range(from, to)

    if (error) throw error

    const users = (data || []).map((item) => item.follower).filter(Boolean)
    const usersWithFollowStatus = await enrichFollowUsers(users, currentUserId)

    return res.status(200).json({
      ok: true,
      users: usersWithFollowStatus,
      page,
      limit,
      total: Number(count || 0),
      has_next: to + 1 < Number(count || 0),
    })
  } catch (error) {
    console.error('GET USER FOLLOWERS ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load followers',
      error: error.message,
    })
  }
}

export async function getUserFollowing(req, res) {
  try {
    const currentUserId = req.user?.user_id || ''
    const username = normalizeUsername(req.params.username)
    const q = String(req.query.q || '').trim()
    const page = normalizePage(req.query.page)
    const limit = normalizeListLimit(req.query.limit)
    const from = (page - 1) * limit
    const to = from + limit - 1

    if (!username) {
      return res.status(400).json({
        ok: false,
        message: 'Username is required',
      })
    }

    const targetUser = await getUserByUsername(username)

    if (!targetUser) {
      return res.status(404).json({
        ok: false,
        message: 'User not found',
      })
    }

    let query = supabase
      .from('user_follows')
      .select('following:users!user_follows_following_user_id_fkey!inner(id, name, username, avatar_url, bio, work, location, is_author)', { count: 'exact' })
      .eq('following.is_active', true)
      .eq('follower_user_id', targetUser.id)
      .order('created_at', { ascending: false })

    if (q) {
      query = query.or(`name.ilike.%${q}%,username.ilike.%${q}%`, {
        foreignTable: 'following',
      })
    }

    const { data, error, count } = await query.range(from, to)

    if (error) throw error

    const users = (data || []).map((item) => item.following).filter(Boolean)
    const usersWithFollowStatus = await enrichFollowUsers(users, currentUserId)

    return res.status(200).json({
      ok: true,
      users: usersWithFollowStatus,
      page,
      limit,
      total: Number(count || 0),
      has_next: to + 1 < Number(count || 0),
    })
  } catch (error) {
    console.error('GET USER FOLLOWING ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load following',
      error: error.message,
    })
  }
}

export async function getUserSuggestions(req, res) {
  try {
    const currentUserId = req.user?.user_id || ''
    const q = String(req.query.q || '').trim()
    const page = normalizePage(req.query.page)
    const limit = normalizeListLimit(req.query.limit)
    const from = (page - 1) * limit
    const fetchLimit = limit * 4

    if (!currentUserId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    const { data: followingRows, error: followingError } = await supabase
      .from('user_follows')
      .select('following_user_id')
      .eq('follower_user_id', currentUserId)

    if (followingError) throw followingError

    const followingIds = new Set(
      (followingRows || []).map((item) => item.following_user_id)
    )

    let query = supabase
      .from('users')
      .select('id, name, username, avatar_url, bio, work, location, is_author, created_at')
      .eq('is_active', true)
      .neq('id', currentUserId)
      .order('created_at', { ascending: false })
      .range(0, fetchLimit - 1)

    if (q) {
      query = query.or(`name.ilike.%${q}%,username.ilike.%${q}%`)
    }

    const { data, error } = await query

    if (error) throw error

    const suggestions = (data || [])
      .filter((user) => !followingIds.has(user.id))
      .slice(from, from + limit)

    const users = suggestions.map((user) => publicFollowUser(user, false, false))

    return res.status(200).json({
      ok: true,
      users,
      page,
      limit,
      total: users.length,
      has_next: users.length === limit,
    })
  } catch (error) {
    console.error('GET USER SUGGESTIONS ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load suggestions',
      error: error.message,
    })
  }
}

