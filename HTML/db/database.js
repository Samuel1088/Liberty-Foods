const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');

const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || (IS_VERCEL ? path.join('/tmp', 'libertyfoods.db') : path.join(DATA_DIR, 'libertyfoods.db'));

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');
try {
    db.exec('PRAGMA journal_mode = WAL;');
} catch {
    // Fallback to default journal mode if WAL is unsupported in serverless tmpfs
}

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

/**
 * Initializes all SQLite tables and indexes, then seeds default records if empty.
 */
function initializeDatabase() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password TEXT,
            role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
            is_verified INTEGER NOT NULL DEFAULT 0,
            verification_token TEXT,
            google_id TEXT,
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
            description TEXT DEFAULT '',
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
            status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'processing', 'completed', 'delivered', 'cancelled')),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS order_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id INTEGER NOT NULL,
            product_id INTEGER,
            product_name TEXT NOT NULL,
            unit_price REAL NOT NULL CHECK (unit_price >= 0),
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

    seedInitialData();
}

function seedInitialData() {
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
        const adminEmail = process.env.ADMIN_EMAIL || 'admin@libertyfoods.com';
        const generatedPassword = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
        const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);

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

// --- USER QUERIES ---
function findUserByEmail(email) {
    return db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email);
}

function findUserById(id) {
    return db.prepare('SELECT id, name, email, role, is_verified, google_id, created_at, updated_at FROM users WHERE id = ?').get(id);
}

function findUserAuthById(id) {
    return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function updateUserPassword(id, hashedPassword) {
    return db.prepare(`
        UPDATE users
        SET password = ?, updated_at = datetime('now')
        WHERE id = ?
    `).run(hashedPassword, id);
}

function createUser({ name, email, password = null, role = 'customer', isVerified = 0, verificationToken = null, googleId = null }) {
    const info = db.prepare(`
        INSERT INTO users (name, email, password, role, is_verified, verification_token, google_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(name, email.toLowerCase(), password, role, isVerified ? 1 : 0, verificationToken, googleId);
    return findUserById(Number(info.lastInsertRowid));
}

function verifyUserEmail(email) {
    return db.prepare(`
        UPDATE users
        SET is_verified = 1, verification_token = NULL, updated_at = datetime('now')
        WHERE LOWER(email) = LOWER(?)
    `).run(email);
}

function linkGoogleAccount(userId, googleId) {
    return db.prepare(`
        UPDATE users
        SET google_id = ?, is_verified = 1, updated_at = datetime('now')
        WHERE id = ?
    `).run(googleId, userId);
}

function listUsers() {
    return db.prepare(`
        SELECT u.id, u.name, u.email, u.role, u.is_verified, u.google_id, u.created_at,
               COUNT(o.id) AS order_count,
               COALESCE(SUM(o.total_amount), 0) AS total_spent
        FROM users u
        LEFT JOIN orders o ON o.user_id = u.id
        GROUP BY u.id
        ORDER BY u.created_at DESC, u.id DESC
    `).all();
}

function updateUserAdmin(id, { role, is_verified }) {
    const existing = findUserById(id);
    if (!existing) return null;

    const nextRole = role !== undefined ? role : existing.role;
    const nextVerified = is_verified !== undefined ? (is_verified ? 1 : 0) : existing.is_verified;

    db.prepare(`
        UPDATE users
        SET role = ?, is_verified = ?, updated_at = datetime('now')
        WHERE id = ?
    `).run(nextRole, nextVerified, id);
    return findUserById(id);
}

// --- PRODUCT QUERIES ---
function listProducts({ search = '', category = '', includeInactive = false } = {}) {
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
    return db.prepare(`SELECT * FROM products ${whereClause} ORDER BY id ASC`).all(...params);
}

function getProductById(id) {
    return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
}

function createProduct({ name, category = 'General', price, stock = 0, image_url = './IMG/logo.png', description = '', is_active = 1 }) {
    const info = db.prepare(`
        INSERT INTO products (name, category, price, stock, image_url, description, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(name, category, Number(price), Number(stock), image_url || './IMG/logo.png', description, is_active ? 1 : 0);
    return getProductById(Number(info.lastInsertRowid));
}

function updateProduct(id, updates) {
    const existing = getProductById(id);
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

    db.prepare(`
        UPDATE products
        SET name = ?, category = ?, price = ?, stock = ?, image_url = ?, description = ?, is_active = ?, updated_at = datetime('now')
        WHERE id = ?
    `).run(next.name, next.category, next.price, next.stock, next.image_url, next.description, next.is_active, id);

    return getProductById(id);
}

function deleteProduct(id) {
    const info = db.prepare('DELETE FROM products WHERE id = ?').run(id);
    return info.changes > 0;
}

// --- ORDER QUERIES ---
function findOrderByRef(transactionRef) {
    return db.prepare('SELECT * FROM orders WHERE transaction_ref = ?').get(transactionRef);
}

function attachItemsToOrders(orders) {
    if (!orders.length) return [];
    const getItems = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC');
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
 * Atomically creates an order, inserts its line items, and decrements product stock.
 */
function createOrder({ userId, customerEmail = '', deliveryLocation = '', items, totalAmount, transactionRef, paymentMethod = 'paystack', status = 'completed' }) {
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
        return attachItemsToOrders([db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId)])[0];
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

function getOrdersByUserId(userId) {
    const orders = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(userId);
    return attachItemsToOrders(orders);
}

function listAllOrders() {
    const orders = db.prepare(`
        SELECT o.*, u.name AS customer_name, u.email AS user_email
        FROM orders o
        LEFT JOIN users u ON u.id = o.user_id
        ORDER BY o.created_at DESC, o.id DESC
    `).all();
    return attachItemsToOrders(orders);
}

function updateOrderStatus(orderId, status) {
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
    return attachItemsToOrders([order])[0];
}

// --- CART QUERIES (CROSS-DEVICE SYNC) ---
function getUserCart(userId) {
    return db.prepare(`
        SELECT p.id, p.name, p.price, p.image_url AS img, ci.quantity, p.stock
        FROM cart_items ci
        INNER JOIN products p ON p.id = ci.product_id
        WHERE ci.user_id = ? AND p.is_active = 1
        ORDER BY ci.id ASC
    `).all(userId);
}

function replaceUserCart(userId, items = []) {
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

        for (const item of items) {
            const productId = Number(item.id || item.productId);
            const qty = Math.floor(Number(item.quantity));
            if (!Number.isInteger(productId) || !Number.isInteger(qty) || qty <= 0) continue;
            const prod = checkProduct.get(productId);
            if (!prod || !prod.is_active) continue;
            upsert.run(userId, productId, Math.min(qty, 1000));
        }

        db.exec('COMMIT');
        return getUserCart(userId);
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

function mergeUserCart(userId, guestItems = []) {
    if (!Array.isArray(guestItems) || guestItems.length === 0) {
        return getUserCart(userId);
    }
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

        for (const item of guestItems) {
            const productId = Number(item.id || item.productId);
            const qty = Math.floor(Number(item.quantity));
            if (!Number.isInteger(productId) || !Number.isInteger(qty) || qty <= 0) continue;
            const prod = checkProduct.get(productId);
            if (!prod || !prod.is_active) continue;
            upsert.run(userId, productId, Math.min(qty, 1000));
        }

        db.exec('COMMIT');
        return getUserCart(userId);
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}

function clearUserCart(userId) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
}

// --- TOKEN REVOCATION QUERIES ---
function revokeToken(jti, expiresAtMs) {
    if (!jti) return;
    const now = Date.now();
    db.prepare('DELETE FROM revoked_tokens WHERE expires_at <= ?').run(now);
    db.prepare(`
        INSERT INTO revoked_tokens (jti, expires_at)
        VALUES (?, ?)
        ON CONFLICT(jti) DO NOTHING
    `).run(String(jti), Number(expiresAtMs) || now + 7 * 24 * 60 * 60 * 1000);
}

function isTokenRevoked(jti) {
    if (!jti) return false;
    const row = db.prepare('SELECT expires_at FROM revoked_tokens WHERE jti = ?').get(String(jti));
    return Boolean(row && row.expires_at > Date.now());
}

function getUserTokenCutoff(userId) {
    const row = db.prepare('SELECT valid_after_ms FROM user_token_cutoffs WHERE user_id = ?').get(Number(userId));
    return row ? Number(row.valid_after_ms) : 0;
}

function invalidateAllUserTokens(userId) {
    const cutoff = Date.now();
    db.prepare(`
        INSERT INTO user_token_cutoffs (user_id, valid_after_ms)
        VALUES (?, ?)
        ON CONFLICT(user_id) DO UPDATE SET valid_after_ms = excluded.valid_after_ms
    `).run(Number(userId), cutoff);
    return cutoff;
}

function isTokenBeforeCutoff(userId, issuedAtMs) {
    const cutoff = getUserTokenCutoff(userId);
    if (!cutoff) return false;
    return Number(issuedAtMs) <= cutoff;
}

// --- FEEDBACK QUERIES ---
function createFeedback({ name, message }) {
    const info = db.prepare('INSERT INTO feedback (name, message) VALUES (?, ?)').run(name, message);
    return db.prepare('SELECT * FROM feedback WHERE id = ?').get(Number(info.lastInsertRowid));
}

function listFeedback() {
    return db.prepare('SELECT * FROM feedback ORDER BY created_at DESC, id DESC').all();
}

function deleteFeedback(id) {
    const info = db.prepare('DELETE FROM feedback WHERE id = ?').run(id);
    return info.changes > 0;
}

// --- DASHBOARD STATS ---
function getDashboardStats() {
    const products = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active, COALESCE(SUM(CASE WHEN stock <= 10 THEN 1 ELSE 0 END), 0) AS low_stock FROM products').get();
    const orders = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_amount ELSE 0 END), 0) AS revenue, COALESCE(SUM(CASE WHEN status = 'pending' OR status = 'processing' THEN 1 ELSE 0 END), 0) AS open_orders FROM orders").get();
    const users = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_verified = 1 THEN 1 ELSE 0 END), 0) AS verified FROM users').get();
    const feedbackCount = db.prepare('SELECT COUNT(*) AS total FROM feedback').get().total;
    const lowStockProducts = db.prepare('SELECT id, name, category, stock, price FROM products WHERE stock <= 10 ORDER BY stock ASC').all();

    return {
        dbPath: DB_PATH,
        products,
        orders,
        users,
        feedbackCount,
        lowStockProducts
    };
}

initializeDatabase();

if (require.main === module) {
    console.log('Liberty Foods SQLite database initialized at:', DB_PATH);
    console.log(JSON.stringify(getDashboardStats(), null, 2));
}

module.exports = {
    db,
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
