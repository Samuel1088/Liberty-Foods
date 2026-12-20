const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');

// Load environment variables from project root .env if present
const ENV_PATH = path.join(__dirname, '..', '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(ENV_PATH)) {
    process.loadEnvFile(ENV_PATH);
}

const db = require('./db/database');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const IS_VERCEL = Boolean(process.env.VERCEL);
const TRUST_PROXY = process.env.TRUST_PROXY === 'true' || IS_VERCEL;
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PORT = Number(process.env.ADMIN_PORT) || 4000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const UPLOADS_DIR = IS_VERCEL
    ? path.join('/tmp', 'libertyfoods-uploads')
    : path.join(PUBLIC_DIR, 'IMG', 'uploads');

// --- CONFIGURATION ---
function resolveJwtSecret() {
    if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32) {
        return process.env.JWT_SECRET;
    }
    if (IS_VERCEL) {
        console.warn('[Security Warning] JWT_SECRET env var not set; using /tmp fallback. Set JWT_SECRET in Vercel Environment Variables.');
    }
    const secretFile = IS_VERCEL ? path.join('/tmp', '.jwt_secret') : path.join(__dirname, 'data', '.jwt_secret');
    try {
        if (fs.existsSync(secretFile)) {
            const stored = fs.readFileSync(secretFile, 'utf8').trim();
            if (stored.length >= 32) return stored;
        }
        const generated = crypto.randomBytes(32).toString('hex');
        fs.mkdirSync(path.dirname(secretFile), { recursive: true });
        fs.writeFileSync(secretFile, generated, { mode: 0o600 });
        return generated;
    } catch (err) {
        console.warn('Could not persist JWT secret to disk, using ephemeral secret.');
        return crypto.randomBytes(32).toString('hex');
    }
}

const JWT_SECRET = resolveJwtSecret();
const AUTH_CONFIG_PATH = IS_VERCEL
    ? path.join('/tmp', 'auth-config.json')
    : path.join(__dirname, 'data', 'auth-config.json');

function getPaymentKeys() {
    const secretKey = (process.env.PAYMENT_SECRET_KEY && !process.env.PAYMENT_SECRET_KEY.includes('xxxxxxxx'))
        ? process.env.PAYMENT_SECRET_KEY.trim()
        : '';
    const publicKey = (process.env.PAYSTACK_PUBLIC_KEY && !process.env.PAYSTACK_PUBLIC_KEY.includes('xxxxxxxx'))
        ? process.env.PAYSTACK_PUBLIC_KEY.trim()
        : '';
    return { secretKey, publicKey };
}

function getGoogleClientId() {
    if (process.env.GOOGLE_CLIENT_ID && !process.env.GOOGLE_CLIENT_ID.includes('PASTE_YOUR')) {
        return process.env.GOOGLE_CLIENT_ID.trim();
    }
    try {
        if (fs.existsSync(AUTH_CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(AUTH_CONFIG_PATH, 'utf8'));
            const id = String(parsed.googleClientId || '').trim();
            if (id && !id.includes('PASTE_YOUR')) return id;
        }
    } catch (err) {
        console.warn('Could not read auth-config.json:', err.message);
    }
    return '';
}

function getLanIps() {
    const ips = [];
    const nets = os.networkInterfaces();
    for (const iface of Object.values(nets)) {
        for (const info of iface || []) {
            if (info.family === 'IPv4' && !info.internal) {
                ips.push(info.address);
            }
        }
    }
    return ips;
}

const LAN_IPS = IS_VERCEL ? [] : getLanIps();

function getVercelOrigins() {
    return [
        process.env.VERCEL_URL,
        process.env.VERCEL_BRANCH_URL,
        process.env.VERCEL_PROJECT_PRODUCTION_URL
    ]
        .map(h => String(h || '').trim())
        .filter(Boolean)
        .map(h => (h.startsWith('http://') || h.startsWith('https://') ? h : `https://${h}`));
}

const VERCEL_ORIGINS = getVercelOrigins();

const SHOP_ORIGINS = new Set([
    ...(process.env.ALLOWED_SHOP_ORIGINS || process.env.ALLOWED_ORIGINS || `http://localhost:${PORT},http://127.0.0.1:${PORT}`)
        .split(',')
        .map(o => o.trim())
        .filter(Boolean),
    ...VERCEL_ORIGINS,
    ...LAN_IPS.map(ip => `http://${ip}:${PORT}`)
]);

const ADMIN_ORIGINS = new Set([
    ...(process.env.ALLOWED_ADMIN_ORIGINS || `http://localhost:${ADMIN_PORT},http://127.0.0.1:${ADMIN_PORT}`)
        .split(',')
        .map(o => o.trim())
        .filter(Boolean),
    ...VERCEL_ORIGINS,
    ...LAN_IPS.map(ip => `http://${ip}:${ADMIN_PORT}`)
]);

function extractHosts(originSet) {
    const hosts = new Set();
    for (const orig of originSet) {
        try {
            hosts.add(new URL(orig).host.toLowerCase());
        } catch {
            // Skip malformed configured origin
        }
    }
    return hosts;
}

const SHOP_HOSTS = extractHosts(SHOP_ORIGINS);
const ADMIN_HOSTS = extractHosts(ADMIN_ORIGINS);

function getRequestBaseUrl(req, fallbackPort, allowedHosts) {
    const proto = (TRUST_PROXY && req.headers['x-forwarded-proto'])
        ? String(req.headers['x-forwarded-proto']).split(',')[0].trim()
        : (req.protocol || 'http');
    const rawHost = (TRUST_PROXY && req.headers['x-forwarded-host'])
        ? String(req.headers['x-forwarded-host']).split(',')[0].trim()
        : String(req.headers.host || '').trim();
    const safeHost = allowedHosts.has(rawHost.toLowerCase()) ? rawHost : `localhost:${fallbackPort}`;
    return `${proto === 'https' ? 'https' : 'http'}://${safeHost}`;
}

// In-memory stores for checkout sessions
const pendingDemoTransactions = new Map();
const pendingPaystackMeta = new Map();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const COMMON_WEAK_PASSWORDS = new Set([
    'password', 'password1', 'password123', 'password123!', 'passw0rd', 'p@ssword', 'p@ssword1', 'p@ssw0rd',
    '12345678', '123456789', '1234567890', 'qwerty123', 'qwerty123!', 'qwertyuiop',
    'admin123', 'admin@123', 'letmein', 'welcome1', 'welcome123', 'welcome123!',
    'abc12345', 'iloveyou', 'changeme', 'libertyfoods', 'liberty123', 'liberty123!'
]);

/**
 * Evaluates password strength and returns `{ valid, message }` so weak passwords are rejected.
 */
function validatePasswordStrength(password, { name = '', email = '' } = {}) {
    if (typeof password !== 'string') {
        return { valid: false, message: 'Password must be a string' };
    }
    const issues = [];
    if (password.length < 8 || password.length > 128) {
        issues.push('be 8–128 characters long');
    }
    if (!/[A-Z]/.test(password)) {
        issues.push('include an uppercase letter (A–Z)');
    }
    if (!/[a-z]/.test(password)) {
        issues.push('include a lowercase letter (a–z)');
    }
    if (!/[0-9]/.test(password)) {
        issues.push('include a number (0–9)');
    }
    if (!/[^A-Za-z0-9\s]/.test(password)) {
        issues.push('include a special character (e.g. !@#$%^&*)');
    }
    if (/(.)\1{3,}/.test(password)) {
        issues.push('avoid 4 or more repeated characters in a row');
    }

    const lower = password.toLowerCase();
    if (COMMON_WEAK_PASSWORDS.has(lower)) {
        issues.push('not be a common/easily guessed password');
    }

    const emailLocal = String(email).split('@')[0].trim().toLowerCase();
    if (emailLocal.length >= 3 && lower.includes(emailLocal)) {
        issues.push('not contain your email username');
    }
    const cleanName = String(name).trim().toLowerCase();
    if (cleanName.length >= 3 && lower.includes(cleanName)) {
        issues.push('not contain your name');
    }

    if (issues.length > 0) {
        return {
            valid: false,
            message: `Password is too weak: must ${issues.join(', ')}.`
        };
    }
    return { valid: true, message: 'Strong password' };
}

// --- SHARED SECURITY HELPERS ---
function createRateLimiter({ windowMs, max }) {
    const hits = new Map();
    return (req, res, next) => {
        const key = req.ip || req.socket.remoteAddress || 'unknown';
        const now = Date.now();

        if (hits.size > 5000) {
            for (const [k, v] of hits.entries()) {
                if (now > v.resetAt) hits.delete(k);
            }
        }

        const entry = hits.get(key);
        if (!entry || now > entry.resetAt) {
            hits.set(key, { count: 1, resetAt: now + windowMs });
            return next();
        }
        entry.count += 1;
        if (entry.count > max) {
            return res.status(429).json({ success: false, message: 'Too many requests. Please try again later.' });
        }
        next();
    };
}

const authLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30 });
const feedbackLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });
const paymentLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30 });
const geocodeLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 60 });
const apiLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 300 });
const adminLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 200 });

const SHOP_CSP = [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com https://js.paystack.co https://unpkg.com https://code.jquery.com https://cdn.jsdelivr.net https://maxcdn.bootstrapcdn.com",
    "style-src 'self' 'unsafe-inline' https://maxcdn.bootstrapcdn.com https://cdnjs.cloudflare.com https://unpkg.com https://accounts.google.com https://paystack.com",
    "font-src 'self' https://cdnjs.cloudflare.com",
    "img-src 'self' data: https://*.tile.openstreetmap.org https://*.googleusercontent.com https://unpkg.com https://*.public.blob.vercel-storage.com https://*.blob.vercel-storage.com",
    "connect-src 'self' https://api.paystack.co https://accounts.google.com",
    "frame-src 'self' https://checkout.paystack.com https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'"
].join('; ');

const ADMIN_CSP = [
    "default-src 'self'",
    "script-src 'self' https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
    "font-src 'self' https://cdnjs.cloudflare.com",
    "img-src 'self' data: https://*.public.blob.vercel-storage.com https://*.blob.vercel-storage.com",
    "connect-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'"
].join('; ');

function isPrivateOrLocalIp(rawIp) {
    if (!rawIp) return false;
    let ip = String(rawIp).trim();
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
    if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
    const match172 = ip.match(/^172\.(\d+)\./);
    if (match172) {
        const second = Number(match172[1]);
        if (second >= 16 && second <= 31) return true;
    }
    return false;
}

const CONFIGURED_ADMIN_IPS = process.env.ADMIN_ALLOWED_IPS
    ? new Set(process.env.ADMIN_ALLOWED_IPS.split(',').map(ip => ip.trim()).filter(Boolean))
    : null;

function restrictAdminIp(req, res, next) {
    const clientIp = req.ip || req.socket.remoteAddress || '';
    const normalized = clientIp.startsWith('::ffff:') ? clientIp.slice(7) : clientIp;
    if (CONFIGURED_ADMIN_IPS) {
        if (!CONFIGURED_ADMIN_IPS.has(clientIp) && !CONFIGURED_ADMIN_IPS.has(normalized)) {
            return res.status(403).json({ message: 'Admin access denied from this IP address' });
        }
        return next();
    }
    if (IS_VERCEL) {
        return next();
    }
    if (!isPrivateOrLocalIp(clientIp)) {
        return res.status(403).json({ message: 'Admin portal is restricted to local/private network access' });
    }
    next();
}

function applyBaseSecurity(app, allowedOrigins, extraBlockedPrefixes = [], { allowGeolocation = false, csp = ADMIN_CSP } = {}) {
    app.disable('x-powered-by');
    if (TRUST_PROXY) {
        app.set('trust proxy', 1);
    }

    app.use((req, res, next) => {
        res.setHeader('Content-Security-Policy', csp);
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        res.setHeader(
            'Permissions-Policy',
            `camera=(), microphone=(), geolocation=${allowGeolocation ? '(self)' : '()'}`
        );
        next();
    });

    app.use(cors((req, callback) => {
        const origin = req.headers.origin;
        if (!origin || allowedOrigins.has(origin)) {
            return callback(null, { origin: true });
        }
        return callback(new Error('Origin not allowed by CORS'));
    }));

    app.use('/api', (req, res, next) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        next();
    });

    app.use(express.json({ limit: '100kb' }));

    app.use((req, res, next) => {
        let decodedPath;
        try {
            decodedPath = decodeURIComponent(req.path);
        } catch {
            return res.status(400).json({ message: 'Malformed URL path' });
        }
        const normalized = path.posix.normalize(decodedPath).toLowerCase();
        const blockedPrefixes = [
            '/data',
            '/db',
            '/flutter',
            '/python',
            '/javascript',
            '/server.js',
            '/playground-1.mongodb.js'
        ];
        const blockedExtensions = ['.map', '.bak', '.orig', '.sql', '.sqlite', '.db', '.log', '.env', '.pem', '.key'];
        if (
            normalized.includes('/.') ||
            blockedPrefixes.some(prefix => normalized === prefix || normalized.startsWith(`${prefix}/`)) ||
            blockedExtensions.some(ext => normalized.endsWith(ext))
        ) {
            return res.status(403).json({ message: 'Access denied' });
        }
        if (extraBlockedPrefixes.some(prefix => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
            return res.status(404).json({ message: 'Not available on this portal' });
        }
        next();
    });
}

async function issuePortalToken(user, portal) {
    const jti = crypto.randomUUID();
    const cutoff = await db.getUserTokenCutoff(user.id);
    const iatMs = Math.max(Date.now(), cutoff + 1);
    return jwt.sign(
        { id: user.id, name: user.name, email: user.email, role: user.role, portal, jti, iatMs },
        JWT_SECRET,
        { expiresIn: '7d', algorithm: 'HS256' }
    );
}

function createAuthMiddleware(requiredPortal) {
    return async (req, res, next) => {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ message: 'Authentication token required' });
        }
        const token = authHeader.split(' ')[1];
        try {
            const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
            if (decoded.portal !== requiredPortal) {
                return res.status(403).json({ message: 'Token is not valid for this portal' });
            }
            if (decoded.jti && await db.isTokenRevoked(decoded.jti)) {
                return res.status(401).json({ message: 'Session has been logged out' });
            }
            const issuedAtMs = decoded.iatMs || (decoded.iat ? decoded.iat * 1000 : 0);
            if (await db.isTokenBeforeCutoff(decoded.id, issuedAtMs)) {
                return res.status(401).json({ message: 'Session invalidated. Please sign in again.' });
            }
            const currentUser = await db.findUserById(decoded.id);
            if (!currentUser) {
                return res.status(401).json({ message: 'User account no longer exists' });
            }
            if (requiredPortal === 'shop' && currentUser.role === 'admin') {
                return res.status(403).json({ message: 'Admin accounts cannot access the shop portal. Use the admin portal domain.' });
            }
            if (requiredPortal === 'admin' && currentUser.role !== 'admin') {
                return res.status(403).json({ message: 'Admin access required' });
            }
            req.user = currentUser;
            req.tokenDecoded = decoded;
            next();
        } catch (error) {
            res.status(401).json({ message: 'Invalid or expired token' });
        }
    };
}

const shopAuthMiddleware = createAuthMiddleware('shop');
const adminAuthMiddleware = createAuthMiddleware('admin');

function attachErrorHandler(app) {
    app.use((err, req, res, next) => {
        if (err && err.message === 'Origin not allowed by CORS') {
            return res.status(403).json({ message: 'CORS origin denied' });
        }
        if (err && err.type === 'entity.parse.failed') {
            return res.status(400).json({ message: 'Invalid JSON request body' });
        }
        console.error('Unhandled error:', err.message || err);
        res.status(500).json({ message: 'Internal server error' });
    });
}

function isSafeImageUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (trimmed.includes('..')) return false;
    return trimmed.startsWith('./') || trimmed.startsWith('/') || trimmed.startsWith('https://') || trimmed.startsWith('http://');
}

function attachPublicAssetsAndUploads(app) {
    app.get('/IMG/uploads/:filename', (req, res, next) => {
        const safeName = path.basename(req.params.filename || '');
        if (!safeName || safeName !== req.params.filename || !/^[A-Za-z0-9._-]+$/.test(safeName)) {
            return res.status(400).json({ message: 'Invalid filename' });
        }
        const filePath = path.join(UPLOADS_DIR, safeName);
        if (fs.existsSync(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return res.sendFile(filePath);
        }
        next();
    });

    app.use(express.static(PUBLIC_DIR, {
        dotfiles: 'deny',
        setHeaders(res, filePath) {
            if (filePath.endsWith('.css') || filePath.endsWith('.js')) {
                res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            }
        }
    }));
}

function sendHtmlFile(res, filename) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.sendFile(path.join(__dirname, filename));
}

// =========================================================================
// 1. SHOP PORTAL APPLICATION (Customer-only, Admin blocked)
// =========================================================================
const shopApp = express();

applyBaseSecurity(shopApp, SHOP_ORIGINS, ['/admin', '/admin.html', '/api/admin'], {
    allowGeolocation: true,
    csp: SHOP_CSP
});
attachPublicAssetsAndUploads(shopApp);

shopApp.get('/', (req, res) => sendHtmlFile(res, 'Shop.html'));
shopApp.get('/Shop.html', (req, res) => sendHtmlFile(res, 'Shop.html'));
shopApp.get('/shop.html', (req, res) => sendHtmlFile(res, 'Shop.html'));
shopApp.get('/success.html', (req, res) => sendHtmlFile(res, 'success.html'));
shopApp.get('/project.html', (req, res) => sendHtmlFile(res, 'project.html'));
shopApp.get('/Official_page.html', (req, res) => sendHtmlFile(res, 'Official_page.html'));

shopApp.get('/api/health', apiLimiter, async (req, res) => {
    try {
        await db.initializeDatabase();
        const host = db.getPostgresHost();
        const pgFingerprint = host ? crypto.createHash('sha256').update(host).digest('hex').slice(0, 10) : null;
        res.json({
            ok: true,
            portal: 'shop',
            database: db.IS_POSTGRES ? 'postgres' : 'sqlite',
            envKey: db.POSTGRES_ENV_KEY || null,
            pgFingerprint,
            blobEnabled: Boolean(process.env.BLOB_READ_WRITE_TOKEN)
        });
    } catch (error) {
        console.error('Shop health error:', error.message);
        res.status(500).json({ ok: false, portal: 'shop', database: db.IS_POSTGRES ? 'postgres' : 'sqlite', message: 'Database connection failed' });
    }
});

shopApp.get('/api/auth/config', apiLimiter, (req, res) => {
    const googleClientId = getGoogleClientId();
    res.json({
        success: true,
        googleClientId,
        googleSignInEnabled: Boolean(googleClientId)
    });
});

// Sign Up (Customers only)
shopApp.post('/api/signup', authLimiter, async (req, res) => {
    try {
        const { name, email, password } = req.body;
        if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ message: 'Name, email, and password are required' });
        }
        const trimmedName = name.trim().slice(0, 100);
        const normalizedEmail = email.trim().toLowerCase();
        if (!trimmedName || !EMAIL_REGEX.test(normalizedEmail)) {
            return res.status(400).json({ message: 'Please enter a valid name and email address' });
        }

        const strength = validatePasswordStrength(password, { name: trimmedName, email: normalizedEmail });
        if (!strength.valid) {
            return res.status(400).json({ success: false, message: strength.message });
        }

        const existingUser = await db.findUserByEmail(normalizedEmail);
        if (existingUser) {
            return res.status(400).json({ message: 'User already exists' });
        }

        const hashedPassword = await bcrypt.hash(password, 12);
        const verificationToken = jwt.sign(
            { email: normalizedEmail, purpose: 'email_verify' },
            JWT_SECRET,
            { expiresIn: '1d', algorithm: 'HS256' }
        );

        await db.createUser({
            name: trimmedName,
            email: normalizedEmail,
            password: hashedPassword,
            role: 'customer',
            verificationToken
        });

        if (!IS_PRODUCTION) {
            const link = `${getRequestBaseUrl(req, PORT, SHOP_HOSTS)}/api/verify/${verificationToken}`;
            console.log(`[Email Service] Verification Link for ${normalizedEmail}: ${link}`);
        }

        res.json({
            success: true,
            message: 'Account created successfully! Wait to get verified'
        });
    } catch (error) {
        console.error('Signup error:', error.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// Shop Login (Blocks Admin accounts on Shop Portal)
shopApp.post('/api/login', authLimiter, async (req, res) => {
    try {
        const { email, password } = req.body;
        if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
            return res.status(400).json({ message: 'Email and password are required' });
        }

        const user = await db.findUserByEmail(email.trim());
        if (!user) return res.status(400).json({ message: 'Invalid credentials' });
        if (!user.password) return res.status(400).json({ message: 'Please login with Google' });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ message: 'Invalid credentials' });

        if (user.role === 'admin') {
            return res.status(403).json({ message: 'Admin accounts cannot access the shop portal. Use the admin portal domain.' });
        }

        if (!user.is_verified) {
            return res.status(400).json({ message: 'Please verify your email first' });
        }

        const token = await issuePortalToken(user, 'shop');
        res.json({
            success: true,
            token,
            user: { id: user.id, name: user.name, email: user.email, role: user.role }
        });
    } catch (error) {
        console.error('Login error:', error.message);
        res.status(500).json({ message: 'Login error' });
    }
});

// Verify Email (Single-use token check)
shopApp.get('/api/verify/:token', authLimiter, async (req, res) => {
    try {
        const { token } = req.params;
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
        if (decoded.purpose !== 'email_verify') {
            return res.status(400).send('Invalid verification token');
        }
        const user = await db.findUserByEmail(decoded.email);
        if (!user || user.is_verified || user.verification_token !== token) {
            return res.status(400).send('Invalid or already used verification token');
        }

        await db.verifyUserEmail(decoded.email);
        res.send('<h1>Account Verified! You can now login on the website.</h1><p><a href="/">Return to Shop</a></p>');
    } catch (error) {
        res.status(400).send('Invalid or expired token');
    }
});

// Shop Google Login (Blocks Admin accounts on Shop Portal)
shopApp.post('/api/google-login', authLimiter, async (req, res) => {
    const activeClientId = getGoogleClientId();
    if (!activeClientId) {
        return res.status(503).json({ message: 'Google Sign-In is not configured on this server.' });
    }
    try {
        const { credential } = req.body;
        if (!credential || typeof credential !== 'string') {
            return res.status(400).json({ message: 'Google credential is required' });
        }
        const googleClient = new OAuth2Client(activeClientId);
        const ticket = await googleClient.verifyIdToken({
            idToken: credential,
            audience: activeClientId
        });
        const payload = ticket.getPayload();
        const { sub: googleId, email, name, email_verified: emailVerified } = payload;
        if (!email || !emailVerified) {
            return res.status(400).json({ message: 'Verified Google email is required.' });
        }

        let user = await db.findUserByEmail(email);
        if (user) {
            if (user.role === 'admin') {
                return res.status(403).json({ message: 'Admin accounts cannot access the shop portal. Use the admin portal domain.' });
            }
            if (!user.google_id) {
                await db.linkGoogleAccount(user.id, googleId);
                user = await db.findUserById(user.id);
            }
        } else {
            user = await db.createUser({
                name: String(name || email.split('@')[0]).trim().slice(0, 100),
                email,
                googleId,
                role: 'customer',
                isVerified: 1
            });
        }

        const token = await issuePortalToken(user, 'shop');
        res.json({
            success: true,
            token,
            user: { id: user.id, name: user.name, email: user.email, role: user.role }
        });
    } catch (error) {
        console.error('Google login error:', error.message);
        res.status(400).json({ message: 'Google Sign-In failed. Please try again.' });
    }
});

shopApp.post('/api/logout', apiLimiter, shopAuthMiddleware, async (req, res) => {
    const { jti, exp } = req.tokenDecoded || {};
    if (jti) {
        await db.revokeToken(jti, exp ? exp * 1000 : Date.now() + 7 * 24 * 60 * 60 * 1000);
    }
    res.json({ success: true, message: 'Logged out' });
});

shopApp.get('/api/me', apiLimiter, shopAuthMiddleware, (req, res) => {
    res.json({ success: true, user: req.user });
});

shopApp.get('/api/products', apiLimiter, async (req, res) => {
    try {
        const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '';
        const category = typeof req.query.category === 'string' ? req.query.category.slice(0, 50) : '';
        const products = await db.listProducts({
            search,
            category,
            includeInactive: false
        });
        res.json({ success: true, products });
    } catch (error) {
        console.error('List products error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to load products' });
    }
});

shopApp.post('/api/feedback', feedbackLimiter, async (req, res) => {
    try {
        const { name, message } = req.body;
        if (typeof name !== 'string' || typeof message !== 'string') {
            return res.status(400).json({ success: false, message: 'Name and message are required' });
        }
        const cleanName = name.trim().slice(0, 100);
        const cleanMessage = message.trim().slice(0, 1000);
        if (!cleanName || !cleanMessage) {
            return res.status(400).json({ success: false, message: 'Name and message cannot be empty' });
        }
        const entry = await db.createFeedback({ name: cleanName, message: cleanMessage });
        res.status(201).json({ success: true, message: 'Thank you for your feedback!', feedback: entry });
    } catch (error) {
        console.error('Create feedback error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to save feedback' });
    }
});

shopApp.get('/api/reverse-geocode', geocodeLimiter, async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return res.status(400).json({ success: false, message: 'Valid latitude and longitude are required' });
    }
    const coordsLabel = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    try {
        const resp = await axios.get('https://nominatim.openstreetmap.org/reverse', {
            params: { format: 'jsonv2', lat, lon, zoom: 18, addressdetails: 1 },
            headers: { 'User-Agent': 'LibertyFoodsStore/1.0' },
            timeout: 5000
        });
        const addr = resp.data?.address || {};
        const street = [addr.house_number, addr.road].filter(Boolean).join(' ');
        const area = addr.neighbourhood || addr.suburb || addr.quarter || addr.residential;
        const city = addr.city || addr.town || addr.village || addr.county;
        const parts = [street || area, street && area && area !== street ? area : '', city, addr.state || addr.region, addr.country]
            .filter(Boolean);
        const place = parts.length > 0 ? parts.join(', ') : (resp.data?.display_name || '');
        const label = place ? `${place} (${coordsLabel})` : `GPS: ${coordsLabel}`;
        return res.json({ success: true, location: label, lat, lon });
    } catch {
        return res.json({ success: true, location: `GPS: ${coordsLabel}`, lat, lon });
    }
});

shopApp.post('/api/initiate-payment', paymentLimiter, shopAuthMiddleware, async (req, res) => {
    const { email, deliveryLocation, cart } = req.body;
    const userId = req.user.id;

    if (typeof email !== 'string' || typeof deliveryLocation !== 'string' || !Array.isArray(cart)) {
        return res.status(400).json({ success: false, message: 'Valid email, delivery location, and cart are required' });
    }

    const cleanLocation = deliveryLocation.trim().slice(0, 300);
    if (!EMAIL_REGEX.test(email.trim()) || !cleanLocation || cart.length === 0 || cart.length > 100) {
        return res.status(400).json({ success: false, message: 'Valid email, delivery location, and non-empty cart are required' });
    }

    const verifiedItems = [];
    try {
        for (const rawItem of cart) {
            if (!rawItem || typeof rawItem !== 'object') {
                return res.status(400).json({ success: false, message: 'Invalid cart item' });
            }
            const qty = Number(rawItem.quantity);
            if (!Number.isInteger(qty) || qty <= 0 || qty > 1000) {
                return res.status(400).json({ success: false, message: 'Invalid item quantity in cart' });
            }
            const product = rawItem.id ? await db.getProductById(Number(rawItem.id)) : null;
            if (!product || !product.is_active) {
                return res.status(400).json({ success: false, message: 'Selected product is unavailable' });
            }
            if (product.stock < qty) {
                return res.status(400).json({ success: false, message: `Insufficient stock for "${product.name}" (${product.stock} left)` });
            }
            verifiedItems.push({
                id: product.id,
                name: product.name,
                price: product.price,
                quantity: qty
            });
        }
    } catch (error) {
        console.error('Initiate payment validation error:', error.message);
        return res.status(500).json({ success: false, message: 'Failed to validate cart items' });
    }

    const authoritativeTotal = Number(
        verifiedItems.reduce((sum, item) => sum + item.price * item.quantity, 0).toFixed(2)
    );
    if (authoritativeTotal <= 0) {
        return res.status(400).json({ success: false, message: 'Order amount must be greater than zero' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const baseUrl = getRequestBaseUrl(req, PORT, SHOP_HOSTS);
    const { secretKey, publicKey } = getPaymentKeys();

    if (!secretKey || secretKey.includes('xxxxxxxx')) {
        const demoRef = `DEMO-${Date.now()}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
        pendingDemoTransactions.set(demoRef, {
            userId,
            email: cleanEmail,
            deliveryLocation: cleanLocation,
            cart: verifiedItems,
            totalAmount: authoritativeTotal,
            expiresAt: Date.now() + 30 * 60 * 1000
        });
        return res.json({
            success: true,
            demoMode: true,
            reference: demoRef,
            authUrl: `${baseUrl}/success.html?reference=${encodeURIComponent(demoRef)}`
        });
    }

    const expectedAmountPesewas = Math.ceil(authoritativeTotal * 100);

    axios.post('https://api.paystack.co/transaction/initialize', {
        email: cleanEmail,
        amount: expectedAmountPesewas,
        currency: 'GHS',
        callback_url: `${baseUrl}/success.html`,
        metadata: {
            userId,
            deliveryLocation: cleanLocation,
            expectedAmountPesewas,
            cart: verifiedItems
        }
    }, {
        headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/json'
        },
        timeout: 15000
    }).then(response => {
        const tx = response.data.data;
        pendingPaystackMeta.set(tx.reference, {
            userId,
            deliveryLocation: cleanLocation,
            expectedAmountPesewas,
            cart: verifiedItems,
            expiresAt: Date.now() + 2 * 60 * 60 * 1000
        });
        res.json({
            success: true,
            reference: tx.reference,
            accessCode: tx.access_code,
            authUrl: tx.authorization_url,
            publicKey
        });
    }).catch(error => {
        console.error('Paystack Error:', error.response ? error.response.data : error.message);
        res.status(500).json({ success: false, message: 'Failed to initialize payment with Paystack' });
    });
});

shopApp.post('/api/verify-payment', paymentLimiter, shopAuthMiddleware, async (req, res) => {
    try {
        const { reference } = req.body;
        if (!reference || typeof reference !== 'string') {
            return res.status(400).json({ message: 'Transaction reference is required' });
        }

        const existingOrder = await db.findOrderByRef(reference);
        if (existingOrder) {
            if (existingOrder.user_id !== req.user.id) {
                return res.status(403).json({ success: false, message: 'Transaction does not belong to current user' });
            }
            return res.json({ success: true, message: 'Order already processed' });
        }

        if (reference.startsWith('DEMO-')) {
            const pending = pendingDemoTransactions.get(reference);
            if (!pending || Date.now() > pending.expiresAt) {
                pendingDemoTransactions.delete(reference);
                return res.status(400).json({ success: false, message: 'Demo transaction reference not found or expired' });
            }
            if (pending.userId !== req.user.id) {
                return res.status(403).json({ success: false, message: 'Transaction does not belong to current user' });
            }

            const order = await db.createOrder({
                userId: pending.userId,
                customerEmail: pending.email,
                deliveryLocation: pending.deliveryLocation || '',
                items: pending.cart,
                totalAmount: pending.totalAmount,
                transactionRef: reference,
                paymentMethod: 'demo',
                status: 'completed'
            });
            pendingDemoTransactions.delete(reference);
            return res.json({ success: true, message: 'Payment successful and order created', order });
        }

        if (!/^[A-Za-z0-9_.-]{4,100}$/.test(reference)) {
            return res.status(400).json({ message: 'Invalid transaction reference format' });
        }

        const { secretKey } = getPaymentKeys();
        if (!secretKey || secretKey.includes('xxxxxxxx')) {
            return res.status(503).json({ message: 'Paystack secret key is not configured on the server' });
        }

        const response = await axios.get(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
            headers: { Authorization: `Bearer ${secretKey}` },
            timeout: 15000
        });

        const { status, data } = response.data;
        if (status && data.status === 'success') {
            if (data.currency && data.currency !== 'GHS') {
                return res.status(400).json({ message: 'Unexpected payment currency' });
            }

            let meta = data.metadata || {};
            if (typeof meta === 'string') {
                try { meta = JSON.parse(meta); } catch { meta = {}; }
            }
            const fallback = pendingPaystackMeta.get(reference) || {};
            const metaUserId = Number(meta.userId || fallback.userId);
            if (!Number.isInteger(metaUserId) || metaUserId !== req.user.id) {
                return res.status(403).json({ success: false, message: 'Transaction does not belong to current user' });
            }

            const cart = Array.isArray(meta.cart) ? meta.cart : (fallback.cart || []);
            if (!Array.isArray(cart) || cart.length === 0) {
                return res.status(400).json({ message: 'Order items metadata missing' });
            }

            const expectedAmountPesewas = meta.expectedAmountPesewas || fallback.expectedAmountPesewas;
            const deliveryLocation = meta.deliveryLocation || fallback.deliveryLocation || '';

            if (expectedAmountPesewas && Number(data.amount) < Number(expectedAmountPesewas)) {
                return res.status(400).json({ message: 'Paid amount is less than the expected order total' });
            }
            const totalAmount = data.amount / 100;

            const order = await db.createOrder({
                userId: req.user.id,
                customerEmail: data.customer?.email || '',
                deliveryLocation: String(deliveryLocation).trim().slice(0, 300),
                items: cart,
                totalAmount,
                transactionRef: reference,
                paymentMethod: 'paystack',
                status: 'completed'
            });
            pendingPaystackMeta.delete(reference);

            return res.json({ success: true, message: 'Payment successful and order created', order });
        }

        return res.status(400).json({ message: 'Payment verification failed' });
    } catch (error) {
        console.error('Verification Error:', error.response ? error.response.data : error.message);
        res.status(500).json({ message: 'Payment verification server error' });
    }
});

shopApp.get('/api/cart', apiLimiter, shopAuthMiddleware, async (req, res) => {
    try {
        const items = await db.getUserCart(req.user.id);
        res.json({ success: true, items });
    } catch (error) {
        console.error('Get cart error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to load saved cart' });
    }
});

shopApp.put('/api/cart', apiLimiter, shopAuthMiddleware, async (req, res) => {
    try {
        const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
        const items = await db.replaceUserCart(req.user.id, rawItems.slice(0, 100));
        res.json({ success: true, items });
    } catch (error) {
        console.error('Save cart error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to save cart' });
    }
});

shopApp.post('/api/cart/merge', apiLimiter, shopAuthMiddleware, async (req, res) => {
    try {
        const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
        const items = await db.mergeUserCart(req.user.id, rawItems.slice(0, 100));
        res.json({ success: true, items });
    } catch (error) {
        console.error('Merge cart error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to merge cart' });
    }
});

shopApp.delete('/api/cart', apiLimiter, shopAuthMiddleware, async (req, res) => {
    try {
        await db.clearUserCart(req.user.id);
        res.json({ success: true, items: [] });
    } catch (error) {
        console.error('Clear cart error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to clear saved cart' });
    }
});

shopApp.get('/api/orders', apiLimiter, shopAuthMiddleware, async (req, res) => {
    try {
        const orders = await db.getOrdersByUserId(req.user.id);
        res.json({ success: true, orders });
    } catch (error) {
        console.error('Fetch orders error:', error.message);
        res.status(500).json({ message: 'Failed to fetch orders' });
    }
});

attachErrorHandler(shopApp);

// =========================================================================
// 2. ADMIN PORTAL APPLICATION (Separate Origin/Port, Shop Portal blocked)
// =========================================================================
const adminApp = express();

adminApp.use(restrictAdminIp);
applyBaseSecurity(
    adminApp,
    ADMIN_ORIGINS,
    [
        '/shop.html',
        '/success.html',
        '/project.html',
        '/official_page.html',
        '/api/products',
        '/api/cart',
        '/api/orders',
        '/api/initiate-payment',
        '/api/verify-payment',
        '/api/reverse-geocode',
        '/api/signup',
        '/api/verify',
        '/api/feedback',
        '/api/google-login'
    ],
    { allowGeolocation: false, csp: ADMIN_CSP }
);
attachPublicAssetsAndUploads(adminApp);

adminApp.get('/', (req, res) => sendHtmlFile(res, 'admin.html'));
adminApp.get('/admin', (req, res) => sendHtmlFile(res, 'admin.html'));
adminApp.get('/admin.html', (req, res) => sendHtmlFile(res, 'admin.html'));

adminApp.get('/api/health', adminLimiter, async (req, res) => {
    try {
        await db.initializeDatabase();
        const host = db.getPostgresHost();
        const pgFingerprint = host ? crypto.createHash('sha256').update(host).digest('hex').slice(0, 10) : null;
        res.json({
            ok: true,
            portal: 'admin',
            database: db.IS_POSTGRES ? 'postgres' : 'sqlite',
            envKey: db.POSTGRES_ENV_KEY || null,
            pgFingerprint,
            blobEnabled: Boolean(process.env.BLOB_READ_WRITE_TOKEN)
        });
    } catch (error) {
        console.error('Admin health error:', error.message);
        res.status(500).json({ ok: false, portal: 'admin', database: db.IS_POSTGRES ? 'postgres' : 'sqlite', message: 'Database connection failed' });
    }
});

adminApp.get('/api/auth/config', adminLimiter, adminAuthMiddleware, (req, res) => {
    const googleClientId = getGoogleClientId();
    res.json({
        success: true,
        googleClientId,
        googleSignInEnabled: Boolean(googleClientId)
    });
});

adminApp.post('/api/login', authLimiter, async (req, res) => {
    try {
        const { email, password } = req.body;
        if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
            return res.status(400).json({ message: 'Email and password are required' });
        }

        const user = await db.findUserByEmail(email.trim());
        if (!user) return res.status(400).json({ message: 'Invalid credentials' });
        if (!user.password) return res.status(400).json({ message: 'Password login not enabled for this account' });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ message: 'Invalid credentials' });

        if (!user.is_verified) {
            return res.status(400).json({ message: 'Please verify your email first' });
        }
        if (user.role !== 'admin') {
            return res.status(403).json({ message: 'Admin privileges required for this portal.' });
        }

        const token = await issuePortalToken(user, 'admin');
        res.json({
            success: true,
            token,
            user: { id: user.id, name: user.name, email: user.email, role: user.role }
        });
    } catch (error) {
        console.error('Admin login error:', error.message);
        res.status(500).json({ message: 'Login error' });
    }
});

adminApp.post('/api/logout', adminLimiter, adminAuthMiddleware, async (req, res) => {
    const { jti, exp } = req.tokenDecoded || {};
    if (jti) {
        await db.revokeToken(jti, exp ? exp * 1000 : Date.now() + 7 * 24 * 60 * 60 * 1000);
    }
    res.json({ success: true, message: 'Logged out' });
});

adminApp.get('/api/me', adminLimiter, adminAuthMiddleware, (req, res) => {
    res.json({ success: true, user: req.user });
});

adminApp.get('/api/admin/stats', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        res.json({ success: true, stats: await db.getDashboardStats() });
    } catch (error) {
        console.error('Admin stats error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to load database stats' });
    }
});

function detectImageExtension(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return '.png';
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return '.jpg';
    if (buffer.subarray(0, 4).toString('ascii') === 'GIF8') return '.gif';
    if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
    return null;
}

const IMAGE_MIME_TYPES = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp'
};

adminApp.post(
    '/api/admin/upload-image',
    adminLimiter,
    adminAuthMiddleware,
    express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], limit: '5mb' }),
    async (req, res) => {
        try {
            if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
                return res.status(400).json({ success: false, message: 'No image data received' });
            }
            const ext = detectImageExtension(req.body);
            if (!ext) {
                return res.status(400).json({ success: false, message: 'Unsupported or invalid image file. Use PNG, JPG, WEBP, or GIF.' });
            }
            const filename = `product-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
            if (process.env.BLOB_READ_WRITE_TOKEN) {
                const { put } = require('@vercel/blob');
                const blob = await put(`uploads/${filename}`, req.body, {
                    access: 'public',
                    contentType: IMAGE_MIME_TYPES[ext] || 'application/octet-stream'
                });
                return res.status(201).json({ success: true, imageUrl: blob.url });
            }
            fs.mkdirSync(UPLOADS_DIR, { recursive: true });
            fs.writeFileSync(path.join(UPLOADS_DIR, filename), req.body);
            res.status(201).json({ success: true, imageUrl: `./IMG/uploads/${filename}` });
        } catch (error) {
            console.error('Image upload error:', error.message);
            res.status(500).json({ success: false, message: 'Failed to upload image' });
        }
    }
);

adminApp.get('/api/admin/products', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '';
        const category = typeof req.query.category === 'string' ? req.query.category.slice(0, 50) : '';
        const products = await db.listProducts({
            search,
            category,
            includeInactive: true
        });
        res.json({ success: true, products });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to list products' });
    }
});

adminApp.post('/api/admin/products', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const { name, category, price, stock, image_url, description, is_active } = req.body;
        if (typeof name !== 'string' || !name.trim() || price === undefined || Number.isNaN(Number(price)) || Number(price) < 0) {
            return res.status(400).json({ success: false, message: 'Valid product name and non-negative price are required' });
        }
        const parsedStock = stock === undefined ? 0 : Number(stock);
        if (!Number.isInteger(parsedStock) || parsedStock < 0) {
            return res.status(400).json({ success: false, message: 'Stock must be a non-negative integer' });
        }
        const safeImage = isSafeImageUrl(image_url) ? image_url.trim() : './IMG/logo.png';
        const product = await db.createProduct({
            name: name.trim().slice(0, 120),
            category: (typeof category === 'string' ? category : 'General').trim().slice(0, 50) || 'General',
            price: Number(price),
            stock: parsedStock,
            image_url: safeImage,
            description: (typeof description === 'string' ? description : '').trim().slice(0, 500),
            is_active: is_active !== undefined ? Boolean(is_active) : true
        });
        res.status(201).json({ success: true, product });
    } catch (error) {
        console.error('Create product error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to create product' });
    }
});

adminApp.put('/api/admin/products/:id', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return res.status(400).json({ success: false, message: 'Invalid product ID' });

        if (req.body.name !== undefined && (typeof req.body.name !== 'string' || !req.body.name.trim())) {
            return res.status(400).json({ success: false, message: 'Product name must be a non-empty string' });
        }
        if (req.body.price !== undefined && (Number.isNaN(Number(req.body.price)) || Number(req.body.price) < 0)) {
            return res.status(400).json({ success: false, message: 'Price cannot be negative' });
        }
        if (req.body.stock !== undefined && (!Number.isInteger(Number(req.body.stock)) || Number(req.body.stock) < 0)) {
            return res.status(400).json({ success: false, message: 'Stock must be a non-negative integer' });
        }

        const sanitizedUpdates = {};
        if (req.body.name !== undefined) sanitizedUpdates.name = req.body.name.trim().slice(0, 120);
        if (req.body.category !== undefined && typeof req.body.category === 'string') {
            sanitizedUpdates.category = req.body.category.trim().slice(0, 50) || 'General';
        }
        if (req.body.price !== undefined) sanitizedUpdates.price = Number(req.body.price);
        if (req.body.stock !== undefined) sanitizedUpdates.stock = Number(req.body.stock);
        if (req.body.description !== undefined && typeof req.body.description === 'string') {
            sanitizedUpdates.description = req.body.description.trim().slice(0, 500);
        }
        if (req.body.is_active !== undefined) sanitizedUpdates.is_active = Boolean(req.body.is_active);
        if (req.body.image_url !== undefined) {
            sanitizedUpdates.image_url = isSafeImageUrl(req.body.image_url) ? req.body.image_url.trim() : './IMG/logo.png';
        }

        const updated = await db.updateProduct(id, sanitizedUpdates);
        if (!updated) return res.status(404).json({ success: false, message: 'Product not found' });

        res.json({ success: true, product: updated });
    } catch (error) {
        console.error('Update product error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to update product' });
    }
});

adminApp.delete('/api/admin/products/:id', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return res.status(400).json({ success: false, message: 'Invalid product ID' });

        const deleted = await db.deleteProduct(id);
        if (!deleted) return res.status(404).json({ success: false, message: 'Product not found' });

        res.json({ success: true, message: 'Product deleted' });
    } catch (error) {
        console.error('Delete product error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to delete product' });
    }
});

adminApp.get('/api/admin/orders', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        res.json({ success: true, orders: await db.listAllOrders() });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to list orders' });
    }
});

adminApp.patch('/api/admin/orders/:id/status', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return res.status(400).json({ success: false, message: 'Invalid order ID' });

        const { status } = req.body;
        const allowedStatuses = ['pending', 'processing', 'completed', 'delivered', 'cancelled'];
        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: `Status must be one of: ${allowedStatuses.join(', ')}` });
        }
        const order = await db.updateOrderStatus(id, status);
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
        res.json({ success: true, order });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to update order status' });
    }
});

adminApp.get('/api/admin/users', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        res.json({ success: true, users: await db.listUsers() });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to list users' });
    }
});

adminApp.patch('/api/admin/users/:id', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return res.status(400).json({ success: false, message: 'Invalid user ID' });

        const { role, is_verified } = req.body;
        if (role !== undefined && !['customer', 'admin'].includes(role)) {
            return res.status(400).json({ success: false, message: 'Role must be customer or admin' });
        }
        if (is_verified !== undefined && typeof is_verified !== 'boolean') {
            return res.status(400).json({ success: false, message: 'is_verified must be a boolean' });
        }
        if (id === req.user.id && role === 'customer') {
            return res.status(400).json({ success: false, message: 'You cannot remove your own admin role' });
        }
        const updated = await db.updateUserAdmin(id, { role, is_verified });
        if (!updated) return res.status(404).json({ success: false, message: 'User not found' });
        if (role !== undefined) {
            await db.invalidateAllUserTokens(id);
        }
        res.json({ success: true, user: updated });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to update user' });
    }
});

adminApp.post('/api/admin/users/generate-admin', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const rawName = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 100) : 'Admin Manager';
        const rawEmail = typeof req.body.email === 'string' && req.body.email.trim()
            ? req.body.email.trim().toLowerCase()
            : `admin-${crypto.randomBytes(2).toString('hex')}@libertyfoods.com`;

        if (!EMAIL_REGEX.test(rawEmail)) {
            return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
        }
        if (await db.findUserByEmail(rawEmail)) {
            return res.status(400).json({ success: false, message: 'A user with this email already exists' });
        }

        const generatedPassword = crypto.randomBytes(9).toString('base64url');
        const hash = await bcrypt.hash(generatedPassword, 12);
        const user = await db.createUser({
            name: rawName || 'Admin Manager',
            email: rawEmail,
            password: hash,
            role: 'admin',
            isVerified: 1
        });

        res.status(201).json({
            success: true,
            user,
            generatedPassword
        });
    } catch (error) {
        console.error('Generate admin error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to generate admin account' });
    }
});

adminApp.post('/api/admin/change-password', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;
        if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
            return res.status(400).json({ success: false, message: 'Current and new passwords are required' });
        }
        const strength = validatePasswordStrength(newPassword, { name: req.user.name, email: req.user.email });
        if (!strength.valid) {
            return res.status(400).json({ success: false, message: strength.message });
        }

        const fullUser = await db.findUserAuthById(req.user.id);
        if (!fullUser || !fullUser.password) {
            return res.status(400).json({ success: false, message: 'Password change is unavailable for this account' });
        }

        const valid = await bcrypt.compare(currentPassword, fullUser.password);
        if (!valid) {
            return res.status(400).json({ success: false, message: 'Current password is incorrect' });
        }

        const hash = await bcrypt.hash(newPassword, 12);
        await db.updateUserPassword(req.user.id, hash);
        await db.invalidateAllUserTokens(req.user.id);
        const newToken = await issuePortalToken(req.user, 'admin');
        res.json({ success: true, token: newToken, message: 'Password updated successfully' });
    } catch (error) {
        console.error('Change password error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to update password' });
    }
});

adminApp.post('/api/admin/auth-config', adminLimiter, adminAuthMiddleware, (req, res) => {
    try {
        const rawClientId = typeof req.body.googleClientId === 'string' ? req.body.googleClientId.trim() : '';
        if (rawClientId && !/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(rawClientId)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid Google Client ID format (expected ...apps.googleusercontent.com)'
            });
        }
        fs.mkdirSync(path.dirname(AUTH_CONFIG_PATH), { recursive: true });
        fs.writeFileSync(AUTH_CONFIG_PATH, JSON.stringify({ googleClientId: rawClientId }, null, 2), { mode: 0o600 });
        res.json({
            success: true,
            googleClientId: getGoogleClientId(),
            googleSignInEnabled: Boolean(getGoogleClientId()),
            message: rawClientId
                ? (IS_VERCEL
                    ? 'Google Sign-In enabled temporarily! Set GOOGLE_CLIENT_ID in Vercel Environment Variables to persist across deployments.'
                    : 'Google Sign-In enabled!')
                : 'Google Sign-In disabled.'
        });
    } catch (error) {
        console.error('Save auth config error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to save Google Sign-In configuration' });
    }
});

adminApp.get('/api/admin/feedback', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        res.json({ success: true, feedback: await db.listFeedback() });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load feedback' });
    }
});

adminApp.delete('/api/admin/feedback/:id', adminLimiter, adminAuthMiddleware, async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id)) return res.status(400).json({ success: false, message: 'Invalid feedback ID' });

        const deleted = await db.deleteFeedback(id);
        if (!deleted) return res.status(404).json({ success: false, message: 'Feedback not found' });
        res.json({ success: true, message: 'Feedback deleted' });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to delete feedback' });
    }
});

attachErrorHandler(adminApp);

function startLocalServers() {
    shopApp.listen(PORT, '0.0.0.0', () => {
        console.log(`Shop Portal running on http://localhost:${PORT}`);
        for (const ip of LAN_IPS) {
            console.log(`Shop Portal (LAN/Phone): http://${ip}:${PORT}`);
        }
    });

    adminApp.listen(ADMIN_PORT, '0.0.0.0', () => {
        console.log(`Admin Portal running on http://localhost:${ADMIN_PORT}`);
        for (const ip of LAN_IPS) {
            console.log(`Admin Portal (LAN/Phone): http://${ip}:${ADMIN_PORT}`);
        }
    });
}

if (require.main === module) {
    startLocalServers();
}

module.exports = { shopApp, adminApp, startLocalServers };
