const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));
app.use('/images', express.static('C:/xampp/htdocs/site/sixth/images'));

app.use('/images', express.static(path.join(__dirname, 'images')));

// ================= MULTER FIX =================

// 📁 Define upload folder
const uploadPath = path.join(__dirname, 'images', 'uploads');

// Ensure folder exists
if (!fs.existsSync(uploadPath)) {
    fs.mkdirSync(uploadPath, { recursive: true });
}


// Multer storage config
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadPath),
    filename: (req, file, cb) => {
        // Preserve original filename, prepend timestamp for uniqueness
        const safeName = file.originalname.replace(/\s+/g, '_');
        cb(null, Date.now() + '-' + safeName);
    }
});

// 🚫 File filter
const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/')) cb(null, true);
        else cb(new Error('Only image files are allowed'), false);
    }
});


// Database pool
const pool = mysql.createPool({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'librarymanagement',
    waitForConnections: true,
    connectionLimit: 10,
    port: 3306
});

pool.getConnection()
    .then(() => console.log('✅ Database Connected Successfully!'))
    .catch(err => console.error('❌ Database Connection Failed:', err.message));

// Auth middleware
const authenticateToken = (req, res, next) => {
    const token = req.headers['authorization']?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Access denied' });
    jwt.verify(token, process.env.JWT_SECRET || 'mySuperSecretKey123!', (err, user) => {
        if (err) return res.status(403).json({ error: 'Invalid token' });
        req.user = user;
        next();
    });
};

// Helper: calculate penalty
const calculatePenalty = (dueDate, quantity) => {
    const today = new Date();
    const due = new Date(dueDate);
    if (today <= due) return 0;
    const daysLate = Math.floor((today - due) / (1000 * 60 * 60 * 24));
    return daysLate * 5 * quantity; // 5 cedis per book per day
};

async function generateLoanCode() {
    try {
        // Get the last loan (replace 'loans' with your table name)
        const [rows] = await pool.query("SELECT * FROM loans ORDER BY loan_id DESC LIMIT 1");
        const lastLoan = rows[0];

        if (!lastLoan || !lastLoan.code) return "L001";

        const lastNumber = parseInt(lastLoan.code.slice(1)) || 0;
        const newCode = "L" + String(lastNumber + 1).padStart(3, "0");
        return newCode;
    } catch (err) {
        console.error("Error generating loan code:", err);
        throw err;
    }
}

async function generateBookCode() {
    try {
        const [rows] = await pool.query("SELECT * FROM books ORDER BY book_id DESC LIMIT 1");
        const lastBook = rows[0];

        // If no book or bookcode is missing, start from B001
        if (!lastBook || !lastBook.bookcode) {
            return "B001";
        }

        // Extract number safely
        const lastCode = lastBook.bookcode;
        let lastNumber = parseInt(lastCode.replace(/^B0*/, '')); // remove leading B and zeros
        if (isNaN(lastNumber)) lastNumber = 0;

        const newCode = "B" + String(lastNumber + 1).padStart(3, "0");
        return newCode;
    } catch (err) {
        console.error("Error generating book code:", err);
        return "B001"; // fallback
    }
}

async function generatePurchaseCode() {
    try {
        // Get the last purchase/order (replace 'orders' with your table name)
        const [rows] = await pool.query("SELECT * FROM orders ORDER BY order_id DESC LIMIT 1");
        const lastOrder = rows[0];

        if (!lastOrder || !lastOrder.code) return "P001";

        const lastNumber = parseInt(lastOrder.code.slice(1)) || 0;
        const newCode = "P" + String(lastNumber + 1).padStart(3, "0");
        return newCode;
    } catch (err) {
        console.error("Error generating purchase code:", err);
        throw err;
    }
}

// ================= ROUTES =================

// REGISTER
app.post('/api/register', async (req, res) => {
    const { username, email, password, phone, role } = req.body;
    if (!username || !email || !password || !role) {
        return res.status(400).json({ error: "All fields including role are required" });
    }

    try {
        // Hash password
        const hashed = await bcrypt.hash(password, 10);

        // Generate usercode
        const prefix = role === 'admin' ? 'A00' : 'U00';
        const [lastUser] = await pool.query(`SELECT usercode FROM users WHERE role = ? ORDER BY userid DESC LIMIT 1`, [role]);
        let newCode;
        if (lastUser.length === 0) {
            newCode = prefix + '1';
        } else {
            const lastNum = parseInt(lastUser[0].usercode.replace(prefix, '')) || 0;
            newCode = prefix + (lastNum + 1);
        }

        const [result] = await pool.query(
            'INSERT INTO users (username, email, phone, password, role, usercode) VALUES (?, ?, ?, ?, ?, ?)',
            [username, email, phone || null, hashed, role, newCode]
        );

        const token = jwt.sign(
            { userid: result.insertId, role, username },
            process.env.JWT_SECRET || 'mySuperSecretKey123!',
            { expiresIn: '24h' }
        );

        res.status(201).json({ message: 'Registered successfully', token, username, role });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return res.status(400).json({ error: 'Email already exists' });
        res.status(500).json({ error: err.message });
    }
});

// LOGIN
app.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const [users] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
        if (!users.length) return res.status(400).json({ error: 'Invalid credentials' });
        const match = await bcrypt.compare(password, users[0].password);
        if (!match) return res.status(400).json({ error: 'Invalid credentials' });

        const token = jwt.sign(
            { userid: users[0].userid, role: users[0].role, username: users[0].username },
            process.env.JWT_SECRET || 'mySuperSecretKey123!',
            { expiresIn: '24h' }
        );

        res.json({ token, role: users[0].role, username: users[0].username, usercode: users[0].usercode });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET BOOKS
app.get('/api/books', async (req, res) => {
    try {
        const [books] = await pool.query('SELECT * FROM books ORDER BY date_added DESC');
        res.json(books);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET BOOK CATEGORIES
app.get('/api/categories', async (req, res) => {
    try {
        const [result] = await pool.query("SHOW COLUMNS FROM books LIKE 'category'");
        const matches = result[0].Type.match(/enum\((.*)\)/i);
        const values = matches ? matches[1].split(',').map(v => v.replace(/^'/, '').replace(/'$/, '')) : [];
        res.json(values);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ADD BOOK (Admin)
app.post('/api/books', authenticateToken, upload.single('image'), async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

    const { bookname, author, price, category, quantity } = req.body;
    let image_path = req.file ? `images\\uploads\\${req.file.filename}` : null;
    const bookcode = await generateBookCode();

    try {
        const [result] = await pool.query(
            'INSERT INTO books (bookname, author, price, image_path, category, quantity, bookcode) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [bookname, author, price, image_path, category, quantity || 0, bookcode]
        );
        console.log({ bookname, author, price, category, quantity, image_path, bookcode });

        res.json({ message: 'Book added successfully!', book_id: result.insertId, bookcode, image_path });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// PLACE ORDER (buy or loan)
app.post('/api/orders', authenticateToken, async (req, res) => {
    const { order_type, book_id, quantity, loan_days } = req.body;

    try {
        // 1️⃣ Get book info
        const [bookRows] = await pool.query(
            'SELECT price, quantity FROM books WHERE book_id = ?',
            [book_id]
        );
        if (!bookRows.length) return res.status(404).json({ error: 'Book not found' });
        const book = bookRows[0];

        // Check if enough quantity exists (for purchase)
        if (order_type === 'buy' && book.quantity < quantity) {
            return res.status(400).json({ error: 'Insufficient stock' });
        }

        const amount = book.price * quantity;

        // 2️⃣ Insert into orders table first
        const [orderRes] = await pool.query(
            'INSERT INTO orders (userid, order_type, amount) VALUES (?, ?, ?)',
            [req.user.userid, order_type, amount]
        );
        const order_id = orderRes.insertId;

        // 3️⃣ Insert into order_items
        await pool.query(
            'INSERT INTO order_items (order_id, book_id, quantity, price) VALUES (?, ?, ?, ?)',
            [order_id, book_id, quantity, book.price]
        );

        if (order_type === 'buy') {
            const purchasecode = await generatePurchaseCode();

            // Update book stock
            await pool.query(
                'UPDATE books SET quantity = quantity - ? WHERE book_id = ?',
                [quantity, book_id]
            );

            // Insert purchase record
            await pool.query(
                'INSERT INTO purchases (order_id, user_id, purchasecode) VALUES (?, ?, ?)',
                [order_id, req.user.userid, purchasecode]
            );

            // Insert payment record
            await pool.query(
                'INSERT INTO payments (order_id, amount, payment_status) VALUES (?, ?, "completed")',
                [order_id, amount]
            );

            res.json({ message: `Purchase #${order_id} placed successfully!`, purchasecode });
        } else {
            const loancode = await generateLoanCode();

            const due = new Date();
            const days = [5, 7, 10, 15].includes(parseInt(loan_days)) ? parseInt(loan_days) : 14;
            due.setDate(due.getDate() + days);

            // Insert loan record
            await pool.query(
                'INSERT INTO loans (order_id, userid, loancode, due_date, amount_accrued, status) VALUES (?, ?, ?, ?, 0, "borrowed")',
                [order_id, req.user.userid, loancode, due]
            );

            res.json({ message: `Loan #${order_id} placed successfully!`, loancode, due_date: due });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
});

// GET USER ORDERS (with penalties)
app.get('/api/myorders', authenticateToken, async (req, res) => {
    try {
        const [orders] = await pool.query(`
            SELECT o.*, oi.book_id, b.bookname, b.author, oi.quantity, oi.price,
                   l.due_date, l.status AS loan_status
            FROM orders o
            JOIN order_items oi ON o.order_id = oi.order_id
            JOIN books b ON oi.book_id = b.book_id
            LEFT JOIN loans l ON o.order_id = l.order_id
            WHERE o.userid = ?
            ORDER BY o.order_date DESC
        `, [req.user.userid]);

        const ordersWithPenalty = orders.map(order => {
            const penalty = order.loan_status === 'borrowed' && order.due_date
                ? calculatePenalty(order.due_date, order.quantity)
                : 0;
            return { ...order, penalty };
        });
        res.json(ordersWithPenalty);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ADMIN: GET ALL ORDERS
app.get('/api/admin/orders', authenticateToken, async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

    try {
        const [orders] = await pool.query(`
            SELECT o.order_id, o.userid, o.order_type, o.amount, o.status AS order_status, 
                   u.username,
                   GROUP_CONCAT(b.bookname SEPARATOR ', ') AS books,
                   GROUP_CONCAT(oi.quantity SEPARATOR ',') AS quantities,
                   l.due_date, l.status AS loan_status
            FROM orders o
            JOIN users u ON o.userid = u.userid
            JOIN order_items oi ON o.order_id = oi.order_id
            JOIN books b ON oi.book_id = b.book_id
            LEFT JOIN loans l ON o.order_id = l.order_id
            GROUP BY o.order_id
            ORDER BY o.order_date DESC
        `);

        res.json(orders);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ADMIN: UPDATE ORDER STATUS
app.put('/api/admin/orders/:order_id/status', authenticateToken, async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const { status } = req.body;
    const { order_id } = req.params;
    try {
        await pool.query('UPDATE orders SET status = ? WHERE order_id = ?', [status, order_id]);
        res.json({ message: `Order ${order_id} updated to ${status}` });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ADD BOOK (Admin)
app.post('/api/books', authenticateToken, upload.single('image'), async (req, res) => {
    try {
        // 🔒 Admin only
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Admin only' });
        }

        const { bookname, author, price, category, quantity } = req.body;

        // ✅ Validate inputs
        if (!bookname || !author || !price || !category) {
            return res.status(400).json({ error: 'All fields are required' });
        }

        const allowedCategories = [
            'fantasy', 'scifi', 'novella', 'romance', 'mystery', 'self_help', 'business', 'history'
        ];

        if (!allowedCategories.includes(category)) {
            return res.status(400).json({ error: 'Invalid category' });
        }

        const numericPrice = parseFloat(price);
        const numericQuantity = parseInt(quantity) || 0;

        if (isNaN(numericPrice) || numericPrice < 0) {
            return res.status(400).json({ error: 'Invalid price' });
        }

        // 🖼️ Image path (saved to DB)
        let image_path = null;
        if (req.file) {
            image_path = `images/uploads/${req.file.filename}`;
        }

        // 🔁 Safe book code generation
        let bookcode;
        let inserted = false;
        let result;

        while (!inserted) {
            bookcode = await generateBookCode();

            try {
                const [resInsert] = await pool.query(
                    `INSERT INTO books 
                    (bookname, author, price, image_path, category, quantity, bookcode) 
                    VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [bookname, author, numericPrice, image_path, category, numericQuantity, bookcode]
                );

                result = resInsert;
                inserted = true;

            } catch (err) {
                if (err.code === 'ER_DUP_ENTRY') continue;
                else throw err;
            }
        }

        res.json({
            message: 'Book added successfully!',
            book_id: result.insertId,
            bookcode,
            image_path
        });

    } catch (err) {
        console.error('Add book error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ADMIN: Complete a loan (user retrieved books)
app.put('/api/admin/orders/:order_id/complete', authenticateToken, async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });

    const { order_id } = req.params;
    try {
        // Update loan status
        await pool.query('UPDATE loans l JOIN orders o ON l.order_id = o.order_id SET l.status = "returned", o.status = "completed" WHERE o.order_id = ?', [order_id]);

        res.json({ message: `Order #${order_id} marked as completed` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.use((err, req, res, next) => {
    console.error('UPLOAD ERROR:', err);
    res.status(500).json({ error: err.message });
});


app.listen(PORT, () => console.log(`🚀 Server running at http://localhost:${PORT}`));