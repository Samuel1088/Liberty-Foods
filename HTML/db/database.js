const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

function resolvePostgresConfig() {
    const cleanValue = val => String(val || '').trim().replace(/^['"]|['"]$/g, '').trim();
    const isPgUrl = val => val.startsWith('postgres://') || val.startsWith('postgresql://');

    const directKeys = [
        'DATABASE_URL',
        'POSTGRES_URL',
        'DATABASE_URL_POOLED',
        'POSTGRES_PRISMA_URL',
        'DATABASE_URL_UNPOOLED',
        'POSTGRES_URL_NON_POOLING',
        'NEON_DATABASE_URL',
        'STORAGE_DATABASE_URL',
        'STORAGE_POSTGRES_URL'
    ];
    for (const key of directKeys) {
        const val = cleanValue(process.env[key]);
        if (isPgUrl(val)) return { connectionString: val, envKey: key };
    }

    const dynamicKey = Object.keys(process.env).find(key =>
        /(_DATABASE_URL|_POSTGRES_URL|_DATABASE_URL_POOLED|_DATABASE_URL_UNPOOLED|_POSTGRES_PRISMA_URL)$/i.test(key) &&
        isPgUrl(cleanValue(process.env[key]))
    );
    if (dynamicKey) {
        return { connectionString: cleanValue(process.env[dynamicKey]), envKey: dynamicKey };
    }

    if (process.env.PGHOST && process.env.PGUSER && process.env.PGPASSWORD && process.env.PGDATABASE) {
        const host = cleanValue(process.env.PGHOST);
        const user = encodeURIComponent(cleanValue(process.env.PGUSER));
        const pass = encodeURIComponent(cleanValue(process.env.PGPASSWORD));
        const dbName = encodeURIComponent(cleanValue(process.env.PGDATABASE));
        return {
            connectionString: `postgresql://${user}:${pass}@${host}/${dbName}?sslmode=require`,
            envKey: 'PGHOST/PGUSER/PGPASSWORD/PGDATABASE'
        };
    }

    return { connectionString: '', envKey: null };
}

const IS_VERCEL = Boolean(process.env.VERCEL);
const { connectionString: POSTGRES_CONNECTION_STRING, envKey: POSTGRES_ENV_KEY } = resolvePostgresConfig();
const IS_POSTGRES = Boolean(POSTGRES_CONNECTION_STRING);

function getPostgresHost() {
    if (!POSTGRES_CONNECTION_STRING) return null;
    try {
        return new URL(POSTGRES_CONNECTION_STRING).hostname;
    } catch {
        return null;
    }
}

if (IS_VERCEL && !IS_POSTGRES) {
    console.warn('[Database Warning] No Postgres connection variable detected on Vercel; using ephemeral /tmp SQLite.');
}

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || (IS_VERCEL ? path.join('/tmp', 'libertyfoods.db') : path.join(DATA_DIR, 'libertyfoods.db'));

const INITIAL_PRODUCTS = [
    { id: 1, name: 'Frozen Chicken Wings', category: 'Poultry', price: 60.00, stock: 50, image_url: './IMG/Soft-Frozen-Chicken-Wing.jpg', description: 'Freshly frozen, tender chicken wings.' },
    { id: 2, name: 'Full Chicken', category: 'Poultry', price: 150.00, stock: 35, image_url: './IMG/frozen-chicken-meat-1705913548531.jpg', description: 'Whole frozen chicken, cleaned and ready to cook.' },
    { id: 3, name: 'Chicken Drumsticks', category: 'Poultry', price: 44.00, stock: 60, image_url: './IMG/1720.png.webp', description: 'Juicy frozen chicken drumsticks.' },
    { id: 4, name: 'Chicken Thighs', category: 'Poultry', price: 45.00, stock: 55, image_url: './IMG/chicken-thigh-e1588526280612.jpg', description: 'Meaty frozen chicken thighs.' },
    { id: 5, name: 'Chicken Gizzards', category: 'Poultry', price: 40.00, stock: 45, image_url: './IMG/product-jpeg-500x500-1.jpeg', description: 'Cleaned and frozen chicken gizzards.' },
    { id: 6, name: 'Chicken Backs', category: 'Poultry', price: 26.00, stock: 70, image_url: './IMG/chicken-back.jpg', description: 'Ideal for rich broths, stews, and soups.' },
    { id: 7, name: 'Chicken Franks', category: 'Processed', price: 20.00, stock: 80, image_url: './IMG/seara-chicken-franks-340g.jpg', description: 'Savory Seara chicken franks (340g).' },
    { id: 8, name: 'Chicken Breast', category: 'Poultry', price: 150.00, stock: 40, image_url: './IMG/Raw-Chicken-Breast.jpg', description: 'Lean boneless frozen chicken breast.' },
    { id: 9, name: 'Goat Meat', category: 'Meat', price: 50.00, stock: 30, image_url: './IMG/goat-meat.jpg', description: 'Freshly frozen cut goat meat.' },
    { id: 10, name: 'Kpanla', category: 'Seafood', price: 40.00, stock: 50, image_url: './IMG/kpanla.jpeg', description: 'Quality frozen Kpanla fish.' },
    { id: 11, name: 'Smoked Cow Feet', category: 'Meat', price: 40.00, stock: 25, image_url: './IMG/Smoked-cow-feet.jpg', description: 'Rich smoked cow feet for traditional soups.' },
    { id: 12, name: 'Tilapia Fish', category: 'Seafood', price: 65.00, stock: 40, image_url: './IMG/1865-thickbox_default-TIlapia-Fish-1-Carton.jpg', description: 'Whole frozen tilapia fish.' },
    { id: 13, name: 'Local Salmon', category: 'Seafood', price: 50.00, stock: 45, image_url: './IMG/L_salmon.jpeg', description: 'Freshly frozen local salmon.' },
    { id: 14, name: 'Abidjan Salmon', category: 'Seafood', price: 70.00, stock: 35, image_url: './IMG/A_salmon.png', description: 'Premium Abidjan frozen salmon.' },
    { id: 15, name: 'Sadia Chicken Sausage', category: 'Processed', price: 20.00, stock: 85, image_url: './IMG/Sadia-Chicken-sausage-.png', description: 'Sadia frozen chicken sausages.' },
    { id: 16, name: 'Hake (Amarh) Fish', category: 'Seafood', price: 40.00, stock: 50, image_url: './IMG/Hake-Fish.jpg', description: 'Frozen Hake (Amarh) fish.' }
];

let sqliteDb = null;
let pgSql = null;
let initPromise = null;

function getSqliteDb() {
    if (!sqliteDb) {
        const { DatabaseSync } = require('node:sqlite');
        fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
        sqliteDb = new DatabaseSync(DB_PATH);
        sqliteDb.exec('PRAGMA foreign_keys = ON;');
        try {
            sqliteDb.exec('PRAGMA journal_mode = WAL;');
        } catch {
            // Fallback to default journal mode if WAL is unsupported in serverless tmpfs
        }
    }
    return sqliteDb;
}

function getPgSql() {
    if (!pgSql) {
        const { neon } = require('@neondatabase/serverless');
        pgSql = neon(POSTGRES_CONNECTION_STRING);
    }
    return pgSql;
}

async function initSqliteSchemaAndSeed() {
    const db = getSqliteDb();
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password TEXT,
            role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
            is_verified INTEGER NOT NULL DEFAULT 0,
            verification_token TEXT,
            google_id TEXT UNIQUE,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'General',
            price REAL NOT NULL CHECK (price >= 0),
            stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
            image_url TEXT NOT NULL DEFAULT './IMG/logo.png',
            description TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            customer_email TEXT NOT NULL DEFAULT '',
            delivery_location TEXT NOT NULL DEFAULT '',
            total_amount REAL NOT NULL CHECK (total_amount >= 0),
            transaction_ref TEXT NOT NULL UNIQUE,
            payment_method TEXT NOT NULL DEFAULT 'paystack',
            status TEXT NOT NULL DEFAULT 'completed',
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS order_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id INTEGER NOT NULL,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            unit_price REAL NOT NULL,
            quantity INTEGER NOT NULL CHECK (quantity > 0),
            FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS feedback (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS cart_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            product_id INTEGER NOT NULL,
            quantity INTEGER NOT NULL CHECK (quantity > 0),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(user_id, product_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS revoked_tokens (
            jti TEXT PRIMARY KEY,
            expires_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_token_cutoffs (
            user_id INTEGER PRIMARY KEY,
            valid_after_ms INTEGER NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
        CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
        CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
        CREATE INDEX IF NOT EXISTS idx_orders_ref ON orders(transaction_ref);
        CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
        CREATE INDEX IF NOT EXISTS idx_cart_items_user_id ON cart_items(user_id);
        CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);
    `);

    const orderColumns = db.prepare('PRAGMA table_info(orders)').all().map(c => c.name);
    if (!orderColumns.includes('delivery_location')) {
        db.exec("ALTER TABLE orders ADD COLUMN delivery_location TEXT NOT NULL DEFAULT ''");
    }

    const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
    if (productCount === 0) {
        const insertProduct = db.prepare(`
            INSERT INTO products (id, name, category, price, stock, image_url, description, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        `);
        for (const p of INITIAL_PRODUCTS) {
            insertProduct.run(p.id, p.name, p.category, p.price, p.stock, p.image_url, p.description);
        }
    }

    const adminCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count;
    if (adminCount === 0) {
        const adminEmail = (process.env.ADMIN_EMAIL || 'admin@libertyfoods.com').trim().toLowerCase();
        const generatedPassword = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
        const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(adminEmail);

        if (existingUser) {
            db.prepare("UPDATE users SET role = 'admin', is_verified = 1, updated_at = datetime('now') WHERE id = ?")
                .run(existingUser.id);
        } else {
            const hash = bcrypt.hashSync(generatedPassword, 12);
            db.prepare(`
                INSERT INTO users (name, email, password, role, is_verified)
                VALUES (?, ?, ?, 'admin', 1)
            `).run('Store Admin', adminEmail, hash);
            if (!process.env.ADMIN_PASSWORD) {
                console.log(`[Admin Seed] Created initial admin -> Email: ${adminEmail} | Password: ${generatedPassword}`);
            }
        }
    }
}

async function initPostgresSchemaAndSeed() {
    const sql = getPgSql();
    const ddlStatements = [
        `CREATE TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password TEXT,
            role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
            is_verified INTEGER NOT NULL DEFAULT 0,
            verification_token TEXT,
            google_id TEXT UNIQUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `CREATE TABLE IF NOT EXISTS products (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'General',
            price DOUBLE PRECISION NOT NULL CHECK (price >= 0),
            stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
            image_url TEXT NOT NULL DEFAULT './IMG/logo.png',
            description TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `CREATE TABLE IF NOT EXISTS orders (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            customer_email TEXT NOT NULL DEFAULT '',
            delivery_location TEXT NOT NULL DEFAULT '',
            total_amount DOUBLE PRECISION NOT NULL CHECK (total_amount >= 0),
            transaction_ref TEXT NOT NULL UNIQUE,
            payment_method TEXT NOT NULL DEFAULT 'paystack',
            status TEXT NOT NULL DEFAULT 'completed',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `CREATE TABLE IF NOT EXISTS order_items (
            id SERIAL PRIMARY KEY,
            order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
            product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
            product_name TEXT NOT NULL,
            unit_price DOUBLE PRECISION NOT NULL,
            quantity INTEGER NOT NULL CHECK (quantity > 0)
        )`,
        `CREATE TABLE IF NOT EXISTS feedback (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `CREATE TABLE IF NOT EXISTS cart_items (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
            quantity INTEGER NOT NULL CHECK (quantity > 0),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE(user_id, product_id)
        )`,
        `CREATE TABLE IF NOT EXISTS revoked_tokens (
            jti TEXT PRIMARY KEY,
            expires_at BIGINT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS user_token_cutoffs (
            user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            valid_after_ms BIGINT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email))`,
        `CREATE INDEX IF NOT EXISTS idx_products_category ON products(category)`,
        `CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_orders_ref ON orders(transaction_ref)`,
        `CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id)`,
        `CREATE INDEX IF NOT EXISTS idx_cart_items_user_id ON cart_items(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at)`
    ];

    for (const stmt of ddlStatements) {
        await sql.query(stmt);
    }

    const [{ count: productCount }] = await sql.query('SELECT COUNT(*)::int AS count FROM products');
    if (productCount === 0) {
        for (const p of INITIAL_PRODUCTS) {
            await sql.query(
                `INSERT INTO products (id, name, category, price, stock, image_url, description, is_active)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 1)
                 ON CONFLICT (id) DO NOTHING`,
                [p.id, p.name, p.category, p.price, p.stock, p.image_url, p.description]
            );
        }
        await sql.query(
            `SELECT setval(pg_get_serial_sequence('products', 'id'), COALESCE((SELECT MAX(id) FROM products), 1), true)`
        );
    }

    const [{ count: adminCount }] = await sql.query("SELECT COUNT(*)::int AS count FROM users WHERE role = 'admin'");
    if (adminCount === 0) {
        const adminEmail = (process.env.ADMIN_EMAIL || 'admin@libertyfoods.com').trim().toLowerCase();
        const generatedPassword = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
        const existingRows = await sql.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [adminEmail]);

        if (existingRows.length > 0) {
            await sql.query(
                "UPDATE users SET role = 'admin', is_verified = 1, updated_at = NOW() WHERE id = $1",
                [existingRows[0].id]
            );
        } else {
            const hash = await bcrypt.hash(generatedPassword, 12);
            await sql.query(
                `INSERT INTO users (name, email, password, role, is_verified)
                 VALUES ($1, $2, $3, 'admin', 1)
                 ON CONFLICT (email) DO NOTHING`,
                ['Store Admin', adminEmail, hash]
            );
            if (!process.env.ADMIN_PASSWORD) {
                console.log(`[Admin Seed] Created initial admin -> Email: ${adminEmail} | Password: ${generatedPassword}`);
            }
        }
    }
}

/**
 * Ensures database schema & seed data are initialized once per process.
 */
async function initializeDatabase() {
    if (!initPromise) {
        initPromise = (IS_POSTGRES ? initPostgresSchemaAndSeed() : initSqliteSchemaAndSeed()).catch(err => {
            initPromise = null;
            throw err;
        });
    }
    return initPromise;
}

// --- USER QUERIES ---
async function findUserByEmail(email) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
        return rows[0] || null;
    }
    return getSqliteDb().prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email) || null;
}

async function findUserById(id) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query(
            'SELECT id, name, email, role, is_verified, google_id, created_at, updated_at FROM users WHERE id = $1',
            [id]
        );
        return rows[0] || null;
    }
    return getSqliteDb()
        .prepare('SELECT id, name, email, role, is_verified, google_id, created_at, updated_at FROM users WHERE id = ?')
        .get(id) || null;
}

async function findUserAuthById(id) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query('SELECT * FROM users WHERE id = $1', [id]);
        return rows[0] || null;
    }
    return getSqliteDb().prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

async function updateUserPassword(id, hashedPassword) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        await getPgSql().query('UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2', [hashedPassword, id]);
        return;
    }
    getSqliteDb().prepare(`
        UPDATE users
        SET password = ?, updated_at = datetime('now')
        WHERE id = ?
    `).run(hashedPassword, id);
}

async function createUser({ name, email, password = null, role = 'customer', isVerified = 0, verificationToken = null, googleId = null }) {
    await initializeDatabase();
    const cleanEmail = email.toLowerCase();
    const verifiedInt = isVerified ? 1 : 0;

    if (IS_POSTGRES) {
        const rows = await getPgSql().query(
            `INSERT INTO users (name, email, password, role, is_verified, verification_token, google_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, name, email, role, is_verified, google_id, created_at, updated_at`,
            [name, cleanEmail, password, role, verifiedInt, verificationToken, googleId]
        );
        return rows[0];
    }

    const info = getSqliteDb().prepare(`
        INSERT INTO users (name, email, password, role, is_verified, verification_token, google_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(name, cleanEmail, password, role, verifiedInt, verificationToken, googleId);
    return findUserById(Number(info.lastInsertRowid));
}

async function verifyUserEmail(email) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        await getPgSql().query(
            'UPDATE users SET is_verified = 1, verification_token = NULL, updated_at = NOW() WHERE LOWER(email) = LOWER($1)',
            [email]
        );
        return;
    }
    getSqliteDb().prepare(`
        UPDATE users
        SET is_verified = 1, verification_token = NULL, updated_at = datetime('now')
        WHERE LOWER(email) = LOWER(?)
    `).run(email);
}

async function linkGoogleAccount(userId, googleId) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        await getPgSql().query(
            'UPDATE users SET google_id = $1, is_verified = 1, updated_at = NOW() WHERE id = $2',
            [googleId, userId]
        );
        return;
    }
    getSqliteDb().prepare(`
        UPDATE users
        SET google_id = ?, is_verified = 1, updated_at = datetime('now')
        WHERE id = ?
    `).run(googleId, userId);
}

async function listUsers() {
    await initializeDatabase();
    if (IS_POSTGRES) {
        return getPgSql().query(`
            SELECT u.id, u.name, u.email, u.role, u.is_verified, u.google_id, u.created_at,
                   COUNT(o.id)::int AS order_count,
                   COALESCE(SUM(o.total_amount), 0)::double precision AS total_spent
            FROM users u
            LEFT JOIN orders o ON o.user_id = u.id
            GROUP BY u.id
            ORDER BY u.created_at DESC, u.id DESC
        `);
    }
    return getSqliteDb().prepare(`
        SELECT u.id, u.name, u.email, u.role, u.is_verified, u.google_id, u.created_at,
               COUNT(o.id) AS order_count,
               COALESCE(SUM(o.total_amount), 0) AS total_spent
        FROM users u
        LEFT JOIN orders o ON o.user_id = u.id
        GROUP BY u.id
        ORDER BY u.created_at DESC, u.id DESC
    `).all();
}

async function updateUserAdmin(id, { role, is_verified }) {
    const existing = await findUserById(id);
    if (!existing) return null;

    const nextRole = role !== undefined ? role : existing.role;
    const nextVerified = is_verified !== undefined ? (is_verified ? 1 : 0) : existing.is_verified;

    if (IS_POSTGRES) {
        await getPgSql().query(
            'UPDATE users SET role = $1, is_verified = $2, updated_at = NOW() WHERE id = $3',
            [nextRole, nextVerified, id]
        );
        return findUserById(id);
    }

    getSqliteDb().prepare(`
        UPDATE users
        SET role = ?, is_verified = ?, updated_at = datetime('now')
        WHERE id = ?
    `).run(nextRole, nextVerified, id);
    return findUserById(id);
}

// --- PRODUCT QUERIES ---
async function listProducts({ search = '', category = '', includeInactive = false } = {}) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const conditions = [];
        const params = [];
        let idx = 1;

        if (!includeInactive) {
            conditions.push('is_active = 1');
        }
        if (category && category !== 'All') {
            conditions.push(`LOWER(category) = LOWER($${idx++})`);
            params.push(category);
        }
        if (search) {
            const p = `$${idx++}`;
            conditions.push(`(LOWER(name) LIKE LOWER(${p}) OR LOWER(category) LIKE LOWER(${p}) OR LOWER(description) LIKE LOWER(${p}))`);
            params.push(`%${search}%`);
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        return getPgSql().query(`SELECT * FROM products ${whereClause} ORDER BY id ASC`, params);
    }

    const conditions = [];
    const params = [];
    if (!includeInactive) {
        conditions.push('is_active = 1');
    }
    if (category && category !== 'All') {
        conditions.push('LOWER(category) = LOWER(?)');
        params.push(category);
    }
    if (search) {
        conditions.push('(LOWER(name) LIKE LOWER(?) OR LOWER(category) LIKE LOWER(?) OR LOWER(description) LIKE LOWER(?))');
        const pattern = `%${search}%`;
        params.push(pattern, pattern, pattern);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return getSqliteDb().prepare(`SELECT * FROM products ${whereClause} ORDER BY id ASC`).all(...params);
}

async function getProductById(id) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query('SELECT * FROM products WHERE id = $1', [id]);
        return rows[0] || null;
    }
    return getSqliteDb().prepare('SELECT * FROM products WHERE id = ?').get(id) || null;
}

async function createProduct({ name, category = 'General', price, stock = 0, image_url = './IMG/logo.png', description = '', is_active = 1 }) {
    await initializeDatabase();
    const img = image_url || './IMG/logo.png';
    const activeInt = is_active ? 1 : 0;

    if (IS_POSTGRES) {
        const rows = await getPgSql().query(
            `INSERT INTO products (name, category, price, stock, image_url, description, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [name, category, Number(price), Number(stock), img, description, activeInt]
        );
        return rows[0];
    }

    const info = getSqliteDb().prepare(`
        INSERT INTO products (name, category, price, stock, image_url, description, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(name, category, Number(price), Number(stock), img, description, activeInt);
    return getProductById(Number(info.lastInsertRowid));
}

async function updateProduct(id, updates) {
    const existing = await getProductById(id);
    if (!existing) return null;

    const next = {
        name: updates.name !== undefined ? updates.name : existing.name,
        category: updates.category !== undefined ? updates.category : existing.category,
        price: updates.price !== undefined ? Number(updates.price) : existing.price,
        stock: updates.stock !== undefined ? Number(updates.stock) : existing.stock,
        image_url: updates.image_url !== undefined ? updates.image_url : existing.image_url,
        description: updates.description !== undefined ? updates.description : existing.description,
        is_active: updates.is_active !== undefined ? (updates.is_active ? 1 : 0) : existing.is_active,
    };

    if (IS_POSTGRES) {
        const rows = await getPgSql().query(
            `UPDATE products
             SET name = $1, category = $2, price = $3, stock = $4, image_url = $5, description = $6, is_active = $7, updated_at = NOW()
             WHERE id = $8
             RETURNING *`,
            [next.name, next.category, next.price, next.stock, next.image_url, next.description, next.is_active, id]
        );
        return rows[0] || null;
    }

    getSqliteDb().prepare(`
        UPDATE products
        SET name = ?, category = ?, price = ?, stock = ?, image_url = ?, description = ?, is_active = ?, updated_at = datetime('now')
        WHERE id = ?
    `).run(next.name, next.category, next.price, next.stock, next.image_url, next.description, next.is_active, id);

    return getProductById(id);
}

async function deleteProduct(id) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query('DELETE FROM products WHERE id = $1 RETURNING id', [id]);
        return rows.length > 0;
    }
    const info = getSqliteDb().prepare('DELETE FROM products WHERE id = ?').run(id);
    return info.changes > 0;
}

// --- ORDER QUERIES ---
async function findOrderByRef(transactionRef) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query('SELECT * FROM orders WHERE transaction_ref = $1', [transactionRef]);
        return rows[0] || null;
    }
    return getSqliteDb().prepare('SELECT * FROM orders WHERE transaction_ref = ?').get(transactionRef) || null;
}

async function attachItemsToOrders(orders) {
    if (!orders.length) return [];

    if (IS_POSTGRES) {
        const orderIds = orders.map(o => o.id);
        const allItems = await getPgSql().query(
            'SELECT * FROM order_items WHERE order_id = ANY($1::int[]) ORDER BY id ASC',
            [orderIds]
        );
        const byOrder = new Map();
        for (const item of allItems) {
            if (!byOrder.has(item.order_id)) byOrder.set(item.order_id, []);
            byOrder.get(item.order_id).push({
                productId: item.product_id,
                name: item.product_name,
                price: item.unit_price,
                quantity: item.quantity
            });
        }
        return orders.map(order => ({
            ...order,
            products: byOrder.get(order.id) || []
        }));
    }

    const getItems = getSqliteDb().prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC');
    return orders.map(order => ({
        ...order,
        products: getItems.all(order.id).map(item => ({
            productId: item.product_id,
            name: item.product_name,
            price: item.unit_price,
            quantity: item.quantity
        }))
    }));
}

/**
 * Atomically creates an order, inserts its line items, decrements product stock, and clears the cart.
 */
async function createOrder({ userId, customerEmail = '', deliveryLocation = '', items, totalAmount, transactionRef, paymentMethod = 'paystack', status = 'completed' }) {
    await initializeDatabase();

    if (IS_POSTGRES) {
        const sql = getPgSql();
        const resolvedItems = [];
        for (const item of items) {
            let productId = item.id ? Number(item.id) : null;
            if (!productId && item.name) {
                const matched = await sql.query('SELECT id FROM products WHERE LOWER(name) = LOWER($1)', [item.name]);
                productId = matched[0] ? matched[0].id : null;
            }
            resolvedItems.push({
                productId,
                name: item.name,
                unitPrice: Number(item.price) || 0,
                qty: Math.max(1, Number(item.quantity) || 1)
            });
        }

        const results = await sql.transaction(txn => {
            const queries = [
                txn.query(
                    `INSERT INTO orders (user_id, customer_email, delivery_location, total_amount, transaction_ref, payment_method, status)
                     VALUES ($1, $2, $3, $4, $5, $6, $7)
                     RETURNING *`,
                    [userId, customerEmail, deliveryLocation, Number(totalAmount), transactionRef, paymentMethod, status]
                )
            ];

            for (const item of resolvedItems) {
                queries.push(
                    txn.query(
                        `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity)
                         VALUES ((SELECT id FROM orders WHERE transaction_ref = $1), $2, $3, $4, $5)`,
                        [transactionRef, item.productId, item.name, item.unitPrice, item.qty]
                    )
                );
                if (item.productId) {
                    queries.push(
                        txn.query(
                            `UPDATE products
                             SET stock = GREATEST(0, stock - $1), updated_at = NOW()
                             WHERE id = $2`,
                            [item.qty, item.productId]
                        )
                    );
                }
            }

            queries.push(txn.query('DELETE FROM cart_items WHERE user_id = $1', [userId]));
            return queries;
        });

        const createdOrder = results[0][0];
        return (await attachItemsToOrders([createdOrder]))[0];
    }

    const db = getSqliteDb();
    db.exec('BEGIN');
    try {
        const orderInfo = db.prepare(`
            INSERT INTO orders (user_id, customer_email, delivery_location, total_amount, transaction_ref, payment_method, status)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(userId, customerEmail, deliveryLocation, Number(totalAmount), transactionRef, paymentMethod, status);

        const orderId = Number(orderInfo.lastInsertRowid);
        const insertItem = db.prepare(`
            INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity)
            VALUES (?, ?, ?, ?, ?)
        `);
        const decrementStock = db.prepare(`
            UPDATE products
            SET stock = MAX(0, stock - ?), updated_at = datetime('now')
            WHERE id = ?
        `);
        const findProductByName = db.prepare('SELECT id FROM products WHERE LOWER(name) = LOWER(?)');

        for (const item of items) {
            let productId = item.id ? Number(item.id) : null;
            if (!productId && item.name) {
                const matched = findProductByName.get(item.name);
                productId = matched ? matched.id : null;
            }
            const qty = Math.max(1, Number(item.quantity) || 1);
            const unitPrice = Number(item.price) || 0;

            insertItem.run(orderId, productId, item.name, unitPrice, qty);
            if (productId) {
                decrementStock.run(qty, productId);
            }
        }

        db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
        db.exec('COMMIT');
        return (await attachItemsToOrders([db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId)]))[0];
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

async function getOrdersByUserId(userId) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const orders = await getPgSql().query(
            'SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC, id DESC',
            [userId]
        );
        return attachItemsToOrders(orders);
    }
    const orders = getSqliteDb().prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(userId);
    return attachItemsToOrders(orders);
}

async function listAllOrders() {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const orders = await getPgSql().query(`
            SELECT o.*, u.name AS customer_name, u.email AS user_email
            FROM orders o
            LEFT JOIN users u ON u.id = o.user_id
            ORDER BY o.created_at DESC, o.id DESC
        `);
        return attachItemsToOrders(orders);
    }
    const orders = getSqliteDb().prepare(`
        SELECT o.*, u.name AS customer_name, u.email AS user_email
        FROM orders o
        LEFT JOIN users u ON u.id = o.user_id
        ORDER BY o.created_at DESC, o.id DESC
    `).all();
    return attachItemsToOrders(orders);
}

async function updateOrderStatus(orderId, status) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const updated = await getPgSql().query(
            'UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING id',
            [status, orderId]
        );
        if (updated.length === 0) return null;
        const rows = await getPgSql().query(`
            SELECT o.*, u.name AS customer_name, u.email AS user_email
            FROM orders o
            LEFT JOIN users u ON u.id = o.user_id
            WHERE o.id = $1
        `, [orderId]);
        return (await attachItemsToOrders(rows))[0];
    }

    const db = getSqliteDb();
    const info = db.prepare(`
        UPDATE orders
        SET status = ?, updated_at = datetime('now')
        WHERE id = ?
    `).run(status, orderId);
    if (info.changes === 0) return null;
    const order = db.prepare(`
        SELECT o.*, u.name AS customer_name, u.email AS user_email
        FROM orders o
        LEFT JOIN users u ON u.id = o.user_id
        WHERE o.id = ?
    `).get(orderId);
    return (await attachItemsToOrders([order]))[0];
}

// --- CART QUERIES (CROSS-DEVICE SYNC) ---
async function getUserCart(userId) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        return getPgSql().query(`
            SELECT p.id, p.name, p.price, p.image_url AS img, ci.quantity, p.stock
            FROM cart_items ci
            INNER JOIN products p ON p.id = ci.product_id
            WHERE ci.user_id = $1 AND p.is_active = 1
            ORDER BY ci.id ASC
        `, [userId]);
    }
    return getSqliteDb().prepare(`
        SELECT p.id, p.name, p.price, p.image_url AS img, ci.quantity, p.stock
        FROM cart_items ci
        INNER JOIN products p ON p.id = ci.product_id
        WHERE ci.user_id = ? AND p.is_active = 1
        ORDER BY ci.id ASC
    `).all(userId);
}

function normalizeCartPayload(items = []) {
    const clean = [];
    for (const item of items) {
        const productId = Number(item.id || item.productId);
        const qty = Math.floor(Number(item.quantity));
        if (!Number.isInteger(productId) || !Number.isInteger(qty) || qty <= 0) continue;
        clean.push({ productId, qty: Math.min(qty, 1000) });
    }
    return clean;
}

async function replaceUserCart(userId, items = []) {
    await initializeDatabase();
    const normalized = normalizeCartPayload(items);

    if (IS_POSTGRES) {
        const sql = getPgSql();
        await sql.transaction(txn => {
            const queries = [txn.query('DELETE FROM cart_items WHERE user_id = $1', [userId])];
            for (const item of normalized) {
                queries.push(
                    txn.query(
                        `INSERT INTO cart_items (user_id, product_id, quantity, updated_at)
                         SELECT $1, id, $2, NOW() FROM products WHERE id = $3 AND is_active = 1
                         ON CONFLICT (user_id, product_id) DO UPDATE SET
                             quantity = EXCLUDED.quantity,
                             updated_at = NOW()`,
                        [userId, item.qty, item.productId]
                    )
                );
            }
            return queries;
        });
        return getUserCart(userId);
    }

    const db = getSqliteDb();
    db.exec('BEGIN');
    try {
        db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
        const checkProduct = db.prepare('SELECT id, stock, is_active FROM products WHERE id = ?');
        const upsert = db.prepare(`
            INSERT INTO cart_items (user_id, product_id, quantity, updated_at)
            VALUES (?, ?, ?, datetime('now'))
            ON CONFLICT(user_id, product_id) DO UPDATE SET
                quantity = excluded.quantity,
                updated_at = datetime('now')
        `);

        for (const item of normalized) {
            const prod = checkProduct.get(item.productId);
            if (!prod || !prod.is_active) continue;
            upsert.run(userId, item.productId, item.qty);
        }

        db.exec('COMMIT');
        return getUserCart(userId);
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

async function mergeUserCart(userId, guestItems = []) {
    await initializeDatabase();
    const normalized = normalizeCartPayload(guestItems);
    if (normalized.length === 0) {
        return getUserCart(userId);
    }

    if (IS_POSTGRES) {
        const sql = getPgSql();
        await sql.transaction(txn =>
            normalized.map(item =>
                txn.query(
                    `INSERT INTO cart_items (user_id, product_id, quantity, updated_at)
                     SELECT $1, id, $2, NOW() FROM products WHERE id = $3 AND is_active = 1
                     ON CONFLICT (user_id, product_id) DO UPDATE SET
                         quantity = LEAST(1000, cart_items.quantity + EXCLUDED.quantity),
                         updated_at = NOW()`,
                    [userId, item.qty, item.productId]
                )
            )
        );
        return getUserCart(userId);
    }

    const db = getSqliteDb();
    db.exec('BEGIN');
    try {
        const checkProduct = db.prepare('SELECT id, is_active FROM products WHERE id = ?');
        const upsert = db.prepare(`
            INSERT INTO cart_items (user_id, product_id, quantity, updated_at)
            VALUES (?, ?, ?, datetime('now'))
            ON CONFLICT(user_id, product_id) DO UPDATE SET
                quantity = MIN(1000, cart_items.quantity + excluded.quantity),
                updated_at = datetime('now')
        `);

        for (const item of normalized) {
            const prod = checkProduct.get(item.productId);
            if (!prod || !prod.is_active) continue;
            upsert.run(userId, item.productId, item.qty);
        }

        db.exec('COMMIT');
        return getUserCart(userId);
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

async function clearUserCart(userId) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        await getPgSql().query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
        return;
    }
    getSqliteDb().prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
}

// --- TOKEN REVOCATION QUERIES ---
async function revokeToken(jti, expiresAtMs) {
    if (!jti) return;
    await initializeDatabase();
    const now = Date.now();
    const exp = Number(expiresAtMs) || now + 7 * 24 * 60 * 60 * 1000;

    if (IS_POSTGRES) {
        const sql = getPgSql();
        await sql.query('DELETE FROM revoked_tokens WHERE expires_at <= $1', [now]);
        await sql.query(
            `INSERT INTO revoked_tokens (jti, expires_at)
             VALUES ($1, $2)
             ON CONFLICT (jti) DO NOTHING`,
            [String(jti), exp]
        );
        return;
    }

    const db = getSqliteDb();
    db.prepare('DELETE FROM revoked_tokens WHERE expires_at <= ?').run(now);
    db.prepare(`
        INSERT INTO revoked_tokens (jti, expires_at)
        VALUES (?, ?)
        ON CONFLICT(jti) DO NOTHING
    `).run(String(jti), exp);
}

async function isTokenRevoked(jti) {
    if (!jti) return false;
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query('SELECT expires_at FROM revoked_tokens WHERE jti = $1', [String(jti)]);
        return Boolean(rows[0] && Number(rows[0].expires_at) > Date.now());
    }
    const row = getSqliteDb().prepare('SELECT expires_at FROM revoked_tokens WHERE jti = ?').get(String(jti));
    return Boolean(row && row.expires_at > Date.now());
}

async function getUserTokenCutoff(userId) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query('SELECT valid_after_ms FROM user_token_cutoffs WHERE user_id = $1', [Number(userId)]);
        return rows[0] ? Number(rows[0].valid_after_ms) : 0;
    }
    const row = getSqliteDb().prepare('SELECT valid_after_ms FROM user_token_cutoffs WHERE user_id = ?').get(Number(userId));
    return row ? Number(row.valid_after_ms) : 0;
}

async function invalidateAllUserTokens(userId) {
    await initializeDatabase();
    const cutoff = Date.now();
    if (IS_POSTGRES) {
        await getPgSql().query(
            `INSERT INTO user_token_cutoffs (user_id, valid_after_ms)
             VALUES ($1, $2)
             ON CONFLICT (user_id) DO UPDATE SET valid_after_ms = EXCLUDED.valid_after_ms`,
            [Number(userId), cutoff]
        );
        return cutoff;
    }
    getSqliteDb().prepare(`
        INSERT INTO user_token_cutoffs (user_id, valid_after_ms)
        VALUES (?, ?)
        ON CONFLICT(user_id) DO UPDATE SET valid_after_ms = excluded.valid_after_ms
    `).run(Number(userId), cutoff);
    return cutoff;
}

async function isTokenBeforeCutoff(userId, issuedAtMs) {
    const cutoff = await getUserTokenCutoff(userId);
    if (!cutoff) return false;
    return Number(issuedAtMs) <= cutoff;
}

// --- FEEDBACK QUERIES ---
async function createFeedback({ name, message }) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query(
            'INSERT INTO feedback (name, message) VALUES ($1, $2) RETURNING *',
            [name, message]
        );
        return rows[0];
    }
    const db = getSqliteDb();
    const info = db.prepare('INSERT INTO feedback (name, message) VALUES (?, ?)').run(name, message);
    return db.prepare('SELECT * FROM feedback WHERE id = ?').get(Number(info.lastInsertRowid));
}

async function listFeedback() {
    await initializeDatabase();
    if (IS_POSTGRES) {
        return getPgSql().query('SELECT * FROM feedback ORDER BY created_at DESC, id DESC');
    }
    return getSqliteDb().prepare('SELECT * FROM feedback ORDER BY created_at DESC, id DESC').all();
}

async function deleteFeedback(id) {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const rows = await getPgSql().query('DELETE FROM feedback WHERE id = $1 RETURNING id', [id]);
        return rows.length > 0;
    }
    const info = getSqliteDb().prepare('DELETE FROM feedback WHERE id = ?').run(id);
    return info.changes > 0;
}

// --- DASHBOARD STATS ---
async function getDashboardStats() {
    await initializeDatabase();
    if (IS_POSTGRES) {
        const sql = getPgSql();
        const [products] = await sql.query(`
            SELECT COUNT(*)::int AS total,
                   COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0)::int AS active,
                   COALESCE(SUM(CASE WHEN stock <= 10 THEN 1 ELSE 0 END), 0)::int AS low_stock
            FROM products
        `);
        const [orders] = await sql.query(`
            SELECT COUNT(*)::int AS total,
                   COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_amount ELSE 0 END), 0)::double precision AS revenue,
                   COALESCE(SUM(CASE WHEN status = 'pending' OR status = 'processing' THEN 1 ELSE 0 END), 0)::int AS open_orders
            FROM orders
        `);
        const [users] = await sql.query(`
            SELECT COUNT(*)::int AS total,
                   COALESCE(SUM(CASE WHEN is_verified = 1 THEN 1 ELSE 0 END), 0)::int AS verified
            FROM users
        `);
        const [{ total: feedbackCount }] = await sql.query('SELECT COUNT(*)::int AS total FROM feedback');
        const lowStockProducts = await sql.query(
            'SELECT id, name, category, stock, price FROM products WHERE stock <= 10 ORDER BY stock ASC'
        );

        const host = getPostgresHost();
        return {
            backend: 'postgres',
            isPostgres: true,
            envKey: POSTGRES_ENV_KEY,
            pgHost: host,
            dbPath: `Neon Postgres${host ? ` (${host})` : ''} via ${POSTGRES_ENV_KEY}`,
            products,
            orders,
            users,
            feedbackCount,
            lowStockProducts
        };
    }

    const db = getSqliteDb();
    const products = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active, COALESCE(SUM(CASE WHEN stock <= 10 THEN 1 ELSE 0 END), 0) AS low_stock FROM products').get();
    const orders = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_amount ELSE 0 END), 0) AS revenue, COALESCE(SUM(CASE WHEN status = 'pending' OR status = 'processing' THEN 1 ELSE 0 END), 0) AS open_orders FROM orders").get();
    const users = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_verified = 1 THEN 1 ELSE 0 END), 0) AS verified FROM users').get();
    const feedbackCount = db.prepare('SELECT COUNT(*) AS total FROM feedback').get().total;
    const lowStockProducts = db.prepare('SELECT id, name, category, stock, price FROM products WHERE stock <= 10 ORDER BY stock ASC').all();

    return {
        backend: 'sqlite',
        isPostgres: false,
        envKey: null,
        pgHost: null,
        dbPath: DB_PATH,
        products,
        orders,
        users,
        feedbackCount,
        lowStockProducts
    };
}

if (require.main === module) {
    initializeDatabase()
        .then(() => getDashboardStats())
        .then(stats => {
            console.log(`Liberty Foods database initialized (${IS_POSTGRES ? 'Postgres' : 'SQLite: ' + DB_PATH})`);
            console.log(JSON.stringify(stats, null, 2));
        })
        .catch(err => {
            console.error('Database initialization failed:', err.message);
            process.exit(1);
        });
}

module.exports = {
    get sqliteDb() {
        return IS_POSTGRES ? null : getSqliteDb();
    },
    IS_POSTGRES,
    POSTGRES_ENV_KEY,
    getPostgresHost,
    DB_PATH,
    initializeDatabase,
    findUserByEmail,
    findUserById,
    findUserAuthById,
    updateUserPassword,
    createUser,
    verifyUserEmail,
    linkGoogleAccount,
    listUsers,
    updateUserAdmin,
    listProducts,
    getProductById,
    createProduct,
    updateProduct,
    deleteProduct,
    findOrderByRef,
    createOrder,
    getOrdersByUserId,
    listAllOrders,
    updateOrderStatus,
    getUserCart,
    replaceUserCart,
    mergeUserCart,
    clearUserCart,
    revokeToken,
    isTokenRevoked,
    getUserTokenCutoff,
    invalidateAllUserTokens,
    isTokenBeforeCutoff,
    createFeedback,
    listFeedback,
    deleteFeedback,
    getDashboardStats
};
