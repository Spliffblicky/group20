const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const multer = require('multer');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();

/* =========================================================
   1. CONFIGURATION — EDIT THESE SETTINGS
   ========================================================= */

const PORT = 3000;

const DB_CONFIG = {
    host: 'localhost',
    user: 'root',
    password: '', // Enter your MySQL password if you have one.
    database: 'librarymanagement',
    port: 3306
};

const JWT_SECRET = 'LibrarySystem_2026_7f9c2a81d4e6b3f0a5c8e1d7';

// EMAIL VERIFICATION SETTINGS
// Use your Gmail address and a Gmail App Password.
// Never put your normal Gmail password here.
const EMAIL_USER = 'ebmanagement5666@gmail.com';
const EMAIL_PASS = 'inlh slkr ygzx viqa';

const REQUIRE_EMAIL_VERIFICATION = false;

// false means email verification is optional for login.
// Change to true when your email verification is configured.
const EMAIL_VERIFICATION_REQUIRED = REQUIRE_EMAIL_VERIFICATION;

/* =========================================================
   2. DATABASE CONNECTION
   ========================================================= */

const db = mysql.createPool({
    ...DB_CONFIG,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    decimalNumbers: true
});

/* =========================================================
   3. EMAIL VERIFICATION WITH NODEMAILER
   ========================================================= */

const mailer = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: EMAIL_USER,
        pass: EMAIL_PASS
    }
});

/* =========================================================
   4. EXPRESS CONFIGURATION
   ========================================================= */

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

const imageDirectory = path.join(__dirname, 'images', 'uploads');
const pdfDirectory = path.join(__dirname, 'images', 'books');

fs.mkdirSync(imageDirectory, { recursive: true });
fs.mkdirSync(pdfDirectory, { recursive: true });

// Public image files.
app.use('/images', express.static(path.join(__dirname, 'images')));

// Optional frontend folder.
// Change this path if your frontend is in a different location.
const frontendDirectory = path.resolve(__dirname, '..', 'frontend');

if (fs.existsSync(frontendDirectory)) {
    app.use(express.static(frontendDirectory));
}

const categories = [
    'fantasy',
    'scifi',
    'novella',
    'romance',
    'mystery',
    'self_help',
    'business',
    'history'
];

function asyncHandler(fn) {
    return (req, res, next) =>
        Promise.resolve(fn(req, res, next)).catch(next);
}

function positiveInteger(value, field = 'Value') {
    const number = Number(value);

    if (!Number.isInteger(number) || number < 1) {
        throw Object.assign(
            new Error(`${field} must be a positive integer.`),
            { status: 400 }
        );
    }

    return number;
}

function nonNegativeNumber(value, field = 'Value') {
    if (value === '' || value === null || value === undefined) {
        throw Object.assign(
            new Error(`${field} is required.`),
            { status: 400 }
        );
    }

    const number = Number(value);

    if (!Number.isFinite(number) || number < 0) {
        throw Object.assign(
            new Error(`${field} must be a non-negative number.`),
            { status: 400 }
        );
    }

    return number;
}

function validCategory(category) {
    return categories.includes(String(category || ''));
}

function getUserId(req) {
    return Number(req.user.user_id);
}

function makeCode(prefix) {
    return (
        prefix +
        Date.now().toString(36).toUpperCase() +
        crypto.randomBytes(4).toString('hex').toUpperCase()
    );
}

function makeVerificationCode() {
    return String(crypto.randomInt(100000, 1000000));
}

function removeUploadedFile(file) {
    if (file && file.path) {
        fs.promises.unlink(file.path).catch(() => { });
    }
}

function removeUploadedFiles(files) {
    if (!files) return;

    Object.values(files).flat().forEach(removeUploadedFile);
}

function normalizeFilePath(filePath) {
    return filePath ? String(filePath).replace(/\\/g, '/') : null;
}

function getSafePdfPath(bookpath) {
    if (!bookpath) return null;

    const absolutePath = path.resolve(__dirname, bookpath);
    const allowedRoot = path.resolve(pdfDirectory) + path.sep;

    return absolutePath.startsWith(allowedRoot)
        ? absolutePath
        : null;
}

async function deleteBookPdf(bookpath) {
    const pdfPath = getSafePdfPath(bookpath);

    if (pdfPath && fs.existsSync(pdfPath)) {
        await fs.promises.unlink(pdfPath).catch(() => { });
    }
}

/* =========================================================
   5. FILE UPLOADS
   ========================================================= */

const imageUpload = multer({
    storage: multer.diskStorage({
        destination: (_req, _file, callback) =>
            callback(null, imageDirectory),

        filename: (_req, file, callback) => {
            const extension =
                path.extname(file.originalname).toLowerCase();

            callback(
                null,
                `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${extension}`
            );
        }
    }),

    limits: { fileSize: 5 * 1024 * 1024 },

    fileFilter: (_req, file, callback) => {
        if (/^image\/(jpeg|png|webp|gif)$/i.test(file.mimetype)) {
            return callback(null, true);
        }

        callback(new Error('Upload a JPG, PNG, WEBP, or GIF image.'));
    }
});

const pdfUpload = multer({
    storage: multer.diskStorage({
        destination: (_req, _file, callback) =>
            callback(null, pdfDirectory),

        filename: (_req, file, callback) => {
            callback(
                null,
                `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.pdf`
            );
        }
    }),

    limits: { fileSize: 50 * 1024 * 1024 },

    fileFilter: (_req, file, callback) => {
        if (
            file.mimetype === 'application/pdf' ||
            path.extname(file.originalname).toLowerCase() === '.pdf'
        ) {
            return callback(null, true);
        }

        callback(new Error('The book file must be a PDF.'));
    }
});

// Supplier uploads may include both a cover image and a PDF.
const supplierBookUpload = multer({
    storage: multer.diskStorage({
        destination: (_req, file, callback) => {
            callback(
                null,
                file.fieldname === 'pdf'
                    ? pdfDirectory
                    : imageDirectory
            );
        },

        filename: (_req, file, callback) => {
            const extension =
                file.fieldname === 'pdf'
                    ? '.pdf'
                    : path.extname(file.originalname).toLowerCase();

            callback(
                null,
                `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${extension}`
            );
        }
    }),

    limits: { fileSize: 50 * 1024 * 1024 },

    fileFilter: (_req, file, callback) => {
        if (
            file.fieldname === 'image' &&
            /^image\/(jpeg|png|webp|gif)$/i.test(file.mimetype)
        ) {
            return callback(null, true);
        }

        if (
            file.fieldname === 'pdf' &&
            (
                file.mimetype === 'application/pdf' ||
                path.extname(file.originalname).toLowerCase() === '.pdf'
            )
        ) {
            return callback(null, true);
        }

        callback(
            new Error('Use an image in the image field and a PDF in the pdf field.')
        );
    }
});

/* =========================================================
   6. AUTHENTICATION
   ========================================================= */

function authenticate(req, res, next) {
    const authorization = req.headers.authorization || '';

    if (!authorization.startsWith('Bearer ')) {
        return res.status(401).json({
            message: 'Authentication token required.'
        });
    }

    try {
        req.user = jwt.verify(
            authorization.substring(7),
            JWT_SECRET
        );

        next();
    } catch (_error) {
        return res.status(401).json({
            message: 'Invalid or expired token.'
        });
    }
}

function requireAdmin(req, res, next) {
    if (req.user.role !== 'admin') {
        return res.status(403).json({
            message: 'Administrator access required.'
        });
    }

    next();
}

/* =========================================================
   7. HEALTH CHECK
   ========================================================= */

app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
        await db.query('SELECT 1');

        res.json({
            success: true,
            message: 'Library Management API is running.',
            database: DB_CONFIG.database
        });
    })
);

/* =========================================================
   8. REGISTER
   Tables/columns: users.user_id, username, email, phone,
   password, role, admin_request, usercode, email_verified
   ========================================================= */

app.post(
    '/api/register',
    asyncHandler(async (req, res) => {
        const username = String(req.body.username || '').trim();
        const email = String(req.body.email || '').trim().toLowerCase();
        const phone = req.body.phone || null;
        const password = req.body.password;

        if (!username || !email || !password) {
            return res.status(400).json({
                message: 'Username, email, and password are required.'
            });
        }

        if (String(password).length < 8) {
            return res.status(400).json({
                message: 'Password must contain at least 8 characters.'
            });
        }

        const [existing] = await db.execute(
            'SELECT user_id FROM users WHERE email = ? LIMIT 1',
            [email]
        );

        if (existing.length) {
            return res.status(409).json({
                message: 'This email is already registered.'
            });
        }

        const usercode = makeCode('U');
        const hashedPassword = await bcrypt.hash(String(password), 10);

        const [result] = await db.execute(
            `INSERT INTO users
                (username, email, phone, password, role,
                 admin_request, usercode, email_verified)
             VALUES (?, ?, ?, ?, 'user', 'none', ?, 0)`,
            [username, email, phone, hashedPassword, usercode]
        );

        // Create a verification code and email it.
        const verificationCode = makeVerificationCode();

        const codeHash = crypto
            .createHash('sha256')
            .update(verificationCode)
            .digest('hex');

        await db.execute(
            `INSERT INTO email_verifications
                (userid, expires_at, code, attempts, used)
             VALUES (?, DATE_ADD(NOW(), INTERVAL 15 MINUTE), ?, 0, 0)`,
            [result.insertId, codeHash]
        );

        let emailSent = false;

        try {
            await mailer.sendMail({
                from: EMAIL_USER,
                to: email,
                subject: 'Library account verification',
                text:
                    `Hello ${username},\n\n` +
                    `Your verification code is: ${verificationCode}\n\n` +
                    'This code expires in 15 minutes.'
            });

            emailSent = true;
        } catch (error) {
            console.error('Verification email failed:', error.message);
        }

        res.status(201).json({
            message: emailSent
                ? 'Account created. Check your email for the verification code.'
                : 'Account created, but the verification email failed. Check your email settings.',
            user_id: result.insertId,
            email_sent: emailSent
        });
    })
);

/* =========================================================
   9. VERIFY EMAIL
   ========================================================= */

app.post(
    '/api/verify-email',
    asyncHandler(async (req, res) => {
        const email = String(req.body.email || '').trim().toLowerCase();
        const code = String(req.body.code || '').trim();

        if (!email || !code) {
            return res.status(400).json({
                message: 'Email and verification code are required.'
            });
        }

        const [users] = await db.execute(
            'SELECT user_id, email_verified FROM users WHERE email = ?',
            [email]
        );

        if (!users.length) {
            return res.status(404).json({
                message: 'User not found.'
            });
        }

        if (Number(users[0].email_verified) === 1) {
            return res.json({
                message: 'Email is already verified.'
            });
        }

        const [codes] = await db.execute(
            `SELECT id, code, attempts, expires_at
             FROM email_verifications
             WHERE userid = ? AND used = 0
             ORDER BY id DESC LIMIT 1`,
            [users[0].user_id]
        );

        if (!codes.length) {
            return res.status(400).json({
                message: 'No active verification code was found.'
            });
        }

        const verification = codes[0];

        if (Number(verification.attempts) >= 5) {
            await db.execute(
                'UPDATE email_verifications SET used = 1 WHERE id = ?',
                [verification.id]
            );

            return res.status(429).json({
                message: 'Too many attempts. Register again or request a new code.'
            });
        }

        const submittedHash = crypto
            .createHash('sha256')
            .update(code)
            .digest('hex');

        const expired =
            new Date(verification.expires_at).getTime() < Date.now();

        if (expired || submittedHash !== verification.code) {
            await db.execute(
                `UPDATE email_verifications
                 SET attempts = attempts + 1
                 WHERE id = ?`,
                [verification.id]
            );

            return res.status(400).json({
                message: 'Invalid or expired verification code.'
            });
        }

        await db.execute(
            'UPDATE users SET email_verified = 1 WHERE user_id = ?',
            [users[0].user_id]
        );

        await db.execute(
            'UPDATE email_verifications SET used = 1 WHERE id = ?',
            [verification.id]
        );

        res.json({
            message: 'Email verified successfully.'
        });
    })
);

/* =========================================================
   10. LOGIN
   ========================================================= */

app.post(
    '/api/login',
    asyncHandler(async (req, res) => {
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = req.body.password;

        if (!email || !password) {
            return res.status(400).json({
                message: 'Email and password are required.'
            });
        }

        const [users] = await db.execute(
            `SELECT user_id, username, email, phone, password,
                    role, admin_request, usercode, email_verified
             FROM users
             WHERE email = ?
             LIMIT 1`,
            [email]
        );

        if (
            !users.length ||
            !(await bcrypt.compare(String(password), users[0].password))
        ) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        const user = users[0];

        if (
            EMAIL_VERIFICATION_REQUIRED &&
            Number(user.email_verified) !== 1
        ) {
            return res.status(403).json({
                message: 'Please verify your email before logging in.'
            });
        }

        const token = jwt.sign(
            {
                user_id: user.user_id,
                username: user.username,
                email: user.email,
                role: user.role
            },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        delete user.password;

        res.json({
            message: 'Login successful.',
            token,
            user
        });
    })
);

/* =========================================================
   11. CURRENT USER
   ========================================================= */

app.get(
    '/api/me',
    authenticate,
    asyncHandler(async (req, res) => {
        const [users] = await db.execute(
            `SELECT user_id, username, email, phone, role,
                    admin_request, usercode, email_verified
             FROM users
             WHERE user_id = ?`,
            [getUserId(req)]
        );

        if (!users.length) {
            return res.status(404).json({
                message: 'User not found.'
            });
        }

        res.json(users[0]);
    })
);

/* =========================================================
   12. CATEGORIES
   ========================================================= */

app.get('/api/categories', (_req, res) => {
    res.json(categories);
});

/* =========================================================
   13. GET BOOKS
   Uses bookpath, not book_path.
   ========================================================= */

app.get(
    '/api/books',
    asyncHandler(async (req, res) => {
        const conditions = [];
        const values = [];

        if (req.query.category && req.query.category !== 'all') {
            if (!validCategory(req.query.category)) {
                return res.status(400).json({
                    message: 'Invalid category.'
                });
            }

            conditions.push('category = ?');
            values.push(req.query.category);
        }

        if (req.query.search) {
            const search = `%${String(req.query.search).trim()}%`;

            conditions.push(
                '(bookname LIKE ? OR author LIKE ? OR bookcode LIKE ?)'
            );

            values.push(search, search, search);
        }

        let sql = `
            SELECT book_id, bookname, author, price, image_path,
                   date_added, quantity, category, bookcode, bookpath
            FROM books
        `;

        if (conditions.length) {
            sql += ` WHERE ${conditions.join(' AND ')}`;
        }

        sql += ' ORDER BY book_id DESC';

        const [books] = await db.execute(sql, values);

        res.json(
            books.map(book => ({
                ...book,
                image_path: normalizeFilePath(book.image_path),
                bookpath: normalizeFilePath(book.bookpath),
                has_pdf: Boolean(book.bookpath)
            }))
        );
    })
);

/* =========================================================
   14. GET ONE BOOK
   ========================================================= */

app.get(
    '/api/books/:book_id',
    asyncHandler(async (req, res) => {
        const bookId = positiveInteger(req.params.book_id, 'book_id');

        const [books] = await db.execute(
            `SELECT book_id, bookname, author, price, image_path,
                    date_added, quantity, category, bookcode, bookpath
             FROM books
             WHERE book_id = ?`,
            [bookId]
        );

        if (!books.length) {
            return res.status(404).json({
                message: 'Book not found.'
            });
        }

        res.json({
            ...books[0],
            image_path: normalizeFilePath(books[0].image_path),
            bookpath: normalizeFilePath(books[0].bookpath),
            has_pdf: Boolean(books[0].bookpath)
        });
    })
);

/* =========================================================
   15. ADMIN: ADD BOOK
   Optional image field: image
   ========================================================= */

app.post(
    '/api/admin/books',
    authenticate,
    requireAdmin,
    imageUpload.single('image'),
    asyncHandler(async (req, res) => {
        const {
            bookname,
            author,
            price,
            category,
            quantity = 0
        } = req.body;

        const name = String(bookname || '').trim();
        const bookAuthor = String(author || '').trim();
        const qty = Number(quantity);

        if (
            !name ||
            !bookAuthor ||
            price === undefined ||
            !validCategory(category) ||
            !Number.isInteger(qty) ||
            qty < 0
        ) {
            removeUploadedFile(req.file);

            return res.status(400).json({
                message:
                    'Book name, author, price, valid category, and quantity are required.'
            });
        }

        const bookPrice = nonNegativeNumber(price, 'price');
        const bookcode = makeCode('B');

        const imagePath = req.file
            ? `images/uploads/${req.file.filename}`
            : null;

        try {
            const [result] = await db.execute(
                `INSERT INTO books
                    (bookname, author, price, image_path,
                     quantity, category, bookcode, bookpath)
                 VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
                [
                    name,
                    bookAuthor,
                    bookPrice,
                    imagePath,
                    qty,
                    category,
                    bookcode
                ]
            );

            res.status(201).json({
                message: 'Book added successfully.',
                book_id: result.insertId,
                bookcode
            });
        } catch (error) {
            removeUploadedFile(req.file);
            throw error;
        }
    })
);

/* =========================================================
   16. ADMIN: UPDATE BOOK
   ========================================================= */

app.put(
    '/api/admin/books/:book_id',
    authenticate,
    requireAdmin,
    imageUpload.single('image'),
    asyncHandler(async (req, res) => {
        const bookId = positiveInteger(req.params.book_id, 'book_id');

        const fields = [
            'bookname',
            'author',
            'price',
            'quantity',
            'category'
        ];

        const updates = [];
        const values = [];

        for (const field of fields) {
            if (req.body[field] === undefined) continue;

            let value = req.body[field];

            if (
                ['bookname', 'author'].includes(field) &&
                !String(value).trim()
            ) {
                removeUploadedFile(req.file);

                return res.status(400).json({
                    message: `${field} cannot be empty.`
                });
            }

            if (field === 'price') {
                value = nonNegativeNumber(value, 'price');
            }

            if (field === 'quantity') {
                value = Number(value);

                if (!Number.isInteger(value) || value < 0) {
                    removeUploadedFile(req.file);

                    return res.status(400).json({
                        message: 'Quantity must be a non-negative integer.'
                    });
                }
            }

            if (field === 'category' && !validCategory(value)) {
                removeUploadedFile(req.file);

                return res.status(400).json({
                    message: 'Invalid category.'
                });
            }

            updates.push(`${field} = ?`);

            values.push(
                ['bookname', 'author'].includes(field)
                    ? String(value).trim()
                    : value
            );
        }

        if (req.file) {
            updates.push('image_path = ?');
            values.push(`images/uploads/${req.file.filename}`);
        }

        if (!updates.length) {
            return res.status(400).json({
                message: 'No changes were provided.'
            });
        }

        values.push(bookId);

        try {
            const [result] = await db.execute(
                `UPDATE books
                 SET ${updates.join(', ')}
                 WHERE book_id = ?`,
                values
            );

            if (!result.affectedRows) {
                removeUploadedFile(req.file);

                return res.status(404).json({
                    message: 'Book not found.'
                });
            }

            res.json({
                message: 'Book updated successfully.'
            });
        } catch (error) {
            removeUploadedFile(req.file);
            throw error;
        }
    })
);

/* =========================================================
   17. ADMIN: DELETE BOOK
   ========================================================= */

app.delete(
    '/api/admin/books/:book_id',
    authenticate,
    requireAdmin,
    asyncHandler(async (req, res) => {
        const bookId = positiveInteger(req.params.book_id, 'book_id');

        const [books] = await db.execute(
            'SELECT image_path, bookpath FROM books WHERE book_id = ?',
            [bookId]
        );

        if (!books.length) {
            return res.status(404).json({
                message: 'Book not found.'
            });
        }

        try {
            await db.execute(
                'DELETE FROM books WHERE book_id = ?',
                [bookId]
            );
        } catch (error) {
            if (error.code === 'ER_ROW_IS_REFERENCED_2') {
                return res.status(409).json({
                    message:
                        'This book is linked to existing orders and cannot be deleted.'
                });
            }

            throw error;
        }

        if (books[0].image_path) {
            const imagePath = path.resolve(
                __dirname,
                books[0].image_path
            );

            if (
                imagePath.startsWith(
                    path.resolve(imageDirectory) + path.sep
                )
            ) {
                fs.promises.unlink(imagePath).catch(() => { });
            }
        }

        await deleteBookPdf(books[0].bookpath);

        res.json({
            message: 'Book deleted successfully.'
        });
    })
);

/* =========================================================
   18. ADMIN: UPLOAD OR REPLACE BOOK PDF
   ========================================================= */

app.post(
    '/api/books/:book_id/pdf',
    authenticate,
    requireAdmin,
    pdfUpload.single('pdf'),
    asyncHandler(async (req, res) => {
        const bookId = positiveInteger(req.params.book_id, 'book_id');

        if (!req.file) {
            return res.status(400).json({
                message: 'Upload the PDF in the "pdf" field.'
            });
        }

        const [books] = await db.execute(
            'SELECT bookpath FROM books WHERE book_id = ?',
            [bookId]
        );

        if (!books.length) {
            removeUploadedFile(req.file);

            return res.status(404).json({
                message: 'Book not found.'
            });
        }

        const bookpath = `images/books/${req.file.filename}`;

        await db.execute(
            'UPDATE books SET bookpath = ? WHERE book_id = ?',
            [bookpath, bookId]
        );

        await deleteBookPdf(books[0].bookpath);

        res.json({
            message: 'Book PDF uploaded successfully.',
            bookpath
        });
    })
);

/* =========================================================
   19. ADMIN: REMOVE BOOK PDF
   ========================================================= */

app.delete(
    '/api/books/:book_id/pdf',
    authenticate,
    requireAdmin,
    asyncHandler(async (req, res) => {
        const bookId = positiveInteger(req.params.book_id, 'book_id');

        const [books] = await db.execute(
            'SELECT bookpath FROM books WHERE book_id = ?',
            [bookId]
        );

        if (!books.length) {
            return res.status(404).json({
                message: 'Book not found.'
            });
        }

        if (!books[0].bookpath) {
            return res.status(404).json({
                message: 'This book has no PDF.'
            });
        }

        await db.execute(
            'UPDATE books SET bookpath = NULL WHERE book_id = ?',
            [bookId]
        );

        await deleteBookPdf(books[0].bookpath);

        res.json({
            message: 'Book PDF removed successfully.'
        });
    })
);

/* =========================================================
   20. READ BOOK PDF
   A book without bookpath cannot be opened.
   ========================================================= */

async function sendBookPdf(req, res) {
    const bookId = positiveInteger(req.params.book_id, 'book_id');

    const [books] = await db.execute(
        'SELECT bookname, bookpath FROM books WHERE book_id = ?',
        [bookId]
    );

    if (!books.length) {
        return res.status(404).json({
            message: 'Book not found.'
        });
    }

    if (!books[0].bookpath) {
        return res.status(404).json({
            message: 'No PDF is available for this book.'
        });
    }

    const pdfPath = getSafePdfPath(books[0].bookpath);

    if (!pdfPath || !fs.existsSync(pdfPath)) {
        return res.status(404).json({
            message: 'The PDF file is missing from the server.'
        });
    }

    const safeName = String(books[0].bookname)
        .replace(/["\r\n]/g, '');

    res.setHeader('Content-Type', 'application/pdf');

    res.setHeader(
        'Content-Disposition',
        `inline; filename="${safeName}.pdf"`
    );

    res.sendFile(pdfPath);
}

app.get(
    '/api/books/:book_id/read',
    authenticate,
    asyncHandler(sendBookPdf)
);

app.get(
    '/api/books/:book_id/pdf',
    authenticate,
    asyncHandler(sendBookPdf)
);

/* =========================================================
   21. CUSTOMER: CREATE ORDER
   orders.userid references users.user_id.
   ========================================================= */

app.post(
    '/api/orders',
    authenticate,
    asyncHandler(async (req, res) => {
        const { order_type, items } = req.body;

        if (!['buy', 'loan'].includes(order_type)) {
            return res.status(400).json({
                message: 'order_type must be buy or loan.'
            });
        }

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
                message: 'At least one book is required.'
            });
        }

        const cleanItems = items.map(item => ({
            book_id: positiveInteger(item.book_id, 'book_id'),
            quantity: positiveInteger(item.quantity ?? 1, 'quantity')
        }));

        const durationDays =
            order_type === 'loan'
                ? positiveInteger(
                    req.body.duration_days ?? 14,
                    'duration_days'
                )
                : null;

        const connection = await db.getConnection();

        try {
            await connection.beginTransaction();

            let total = 0;
            const pricedItems = [];

            for (const item of cleanItems) {
                const [books] = await connection.execute(
                    `SELECT book_id, bookname, price, quantity
                     FROM books
                     WHERE book_id = ?
                     FOR UPDATE`,
                    [item.book_id]
                );

                if (!books.length) {
                    throw Object.assign(
                        new Error(`Book ${item.book_id} was not found.`),
                        { status: 404 }
                    );
                }

                if (Number(books[0].quantity) < item.quantity) {
                    throw Object.assign(
                        new Error(
                            `Insufficient stock for "${books[0].bookname}".`
                        ),
                        { status: 409 }
                    );
                }

                const price = Number(books[0].price);

                total += price * item.quantity;

                pricedItems.push({
                    ...item,
                    price
                });
            }

            const [orderResult] = await connection.execute(
                `INSERT INTO orders
                    (userid, order_type, status, amount)
                 VALUES (?, ?, 'pending', ?)`,
                [getUserId(req), order_type, total]
            );

            const orderId = orderResult.insertId;

            for (const item of pricedItems) {
                await connection.execute(
                    `INSERT INTO order_items
                        (order_id, book_id, quantity, price)
                     VALUES (?, ?, ?, ?)`,
                    [
                        orderId,
                        item.book_id,
                        item.quantity,
                        item.price
                    ]
                );

                await connection.execute(
                    `UPDATE books
                     SET quantity = quantity - ?
                     WHERE book_id = ?`,
                    [item.quantity, item.book_id]
                );
            }

            if (order_type === 'buy') {
                await connection.execute(
                    `INSERT INTO purchases
                        (order_id, user_id, purchasecode)
                     VALUES (?, ?, ?)`,
                    [
                        orderId,
                        getUserId(req),
                        makeCode('P')
                    ]
                );

                await connection.execute(
                    `INSERT INTO payments
                        (order_id, amount, payment_status)
                     VALUES (?, ?, 'pending')`,
                    [orderId, total]
                );
            }

            if (order_type === 'loan') {
                const dueDate = new Date(
                    Date.now() +
                    durationDays * 24 * 60 * 60 * 1000
                );

                const loanCode = makeCode('L');

                await connection.execute(
                    `INSERT INTO loans
                        (
                            order_id,
                            userid,
                            loan_code,
                            due_date,
                            duration_days,
                            current_accrued,
                            status,
                            loancode
                        )
                     VALUES (?, ?, ?, ?, ?, 0, 'active', ?)`,
                    [
                        orderId,
                        getUserId(req),
                        loanCode,
                        dueDate,
                        durationDays,
                        loanCode
                    ]
                );
            }

            await connection.commit();

            res.status(201).json({
                message: 'Order placed successfully.',
                order_id: orderId,
                order_type,
                amount: Number(total.toFixed(2)),
                status: 'pending'
            });
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    })
);

/* =========================================================
   22. CUSTOMER: VIEW OWN ORDERS
   ========================================================= */

app.get(
    '/api/myorders',
    authenticate,
    asyncHandler(async (req, res) => {
        const [orders] = await db.execute(
            `SELECT
                o.order_id,
                o.userid,
                o.order_type,
                o.order_date,
                o.status AS order_status,
                o.amount,
                GROUP_CONCAT(
                    CONCAT(b.bookname, ' (x', oi.quantity, ')')
                    ORDER BY b.bookname SEPARATOR ', '
                ) AS books,
                l.loancode,
                l.due_date,
                l.status AS loan_status,
                l.current_accrued
             FROM orders o
             LEFT JOIN order_items oi ON oi.order_id = o.order_id
             LEFT JOIN books b ON b.book_id = oi.book_id
             LEFT JOIN loans l ON l.order_id = o.order_id
             WHERE o.userid = ?
             GROUP BY
                o.order_id,
                o.userid,
                o.order_type,
                o.order_date,
                o.status,
                o.amount,
                l.loancode,
                l.due_date,
                l.status,
                l.current_accrued
             ORDER BY o.order_date DESC`,
            [getUserId(req)]
        );

        res.json(orders);
    })
);

/* =========================================================
   23. CUSTOMER: COMPLETE APPROVED PURCHASE
   ========================================================= */

app.put(
    '/api/myorders/:order_id/complete',
    authenticate,
    asyncHandler(async (req, res) => {
        const orderId = positiveInteger(
            req.params.order_id,
            'order_id'
        );

        const connection = await db.getConnection();

        try {
            await connection.beginTransaction();

            const [orders] = await connection.execute(
                `SELECT order_id, order_type, status
                 FROM orders
                 WHERE order_id = ? AND userid = ?
                 FOR UPDATE`,
                [orderId, getUserId(req)]
            );

            if (!orders.length) {
                await connection.rollback();

                return res.status(404).json({
                    message: 'Order not found.'
                });
            }

            if (
                orders[0].order_type !== 'buy' ||
                orders[0].status !== 'approved'
            ) {
                await connection.rollback();

                return res.status(409).json({
                    message:
                        'Only your approved purchase order can be completed here.'
                });
            }

            await connection.execute(
                `UPDATE orders
                 SET status = 'completed'
                 WHERE order_id = ?`,
                [orderId]
            );

            await connection.execute(
                `UPDATE payments
                 SET payment_status = 'completed'
                 WHERE order_id = ? AND payment_status = 'pending'`,
                [orderId]
            );

            await connection.commit();

            res.json({
                message: 'Order completed successfully.'
            });
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    })
);

/* =========================================================
   24. ADMIN: VIEW CUSTOMER ORDERS
   ========================================================= */

app.get(
    '/api/admin/orders',
    authenticate,
    requireAdmin,
    asyncHandler(async (_req, res) => {
        const [orders] = await db.query(
            `SELECT
                o.order_id,
                o.userid,
                o.order_type,
                o.order_date,
                o.status AS order_status,
                o.amount,
                u.username,
                u.email,
                GROUP_CONCAT(
                    CONCAT(b.bookname, ' (x', oi.quantity, ')')
                    ORDER BY b.bookname SEPARATOR ', '
                ) AS books,
                l.loancode,
                l.due_date,
                l.status AS loan_status,
                l.current_accrued
             FROM orders o
             JOIN users u ON u.user_id = o.userid
             LEFT JOIN order_items oi ON oi.order_id = o.order_id
             LEFT JOIN books b ON b.book_id = oi.book_id
             LEFT JOIN loans l ON l.order_id = o.order_id
             GROUP BY
                o.order_id,
                o.userid,
                o.order_type,
                o.order_date,
                o.status,
                o.amount,
                u.username,
                u.email,
                l.loancode,
                l.due_date,
                l.status,
                l.current_accrued
             ORDER BY o.order_date DESC`
        );

        res.json(orders);
    })
);

/* =========================================================
   25. ADMIN: MARK ORDER READY
   Your orders.status enum uses "approved" for ready.
   ========================================================= */

app.put(
    '/api/admin/orders/:order_id/ready',
    authenticate,
    requireAdmin,
    asyncHandler(async (req, res) => {
        const orderId = positiveInteger(
            req.params.order_id,
            'order_id'
        );

        const [result] = await db.execute(
            `UPDATE orders
             SET status = 'approved'
             WHERE order_id = ? AND status = 'pending'`,
            [orderId]
        );

        if (!result.affectedRows) {
            return res.status(409).json({
                message: 'Order was not found or is not pending.'
            });
        }

        res.json({
            message:
                'Order is ready. The customer can now confirm completion.'
        });
    })
);

/* =========================================================
   26. ADMIN: UPDATE ORDER STATUS
   ========================================================= */

app.put(
    '/api/admin/orders/:order_id/status',
    authenticate,
    requireAdmin,
    asyncHandler(async (req, res) => {
        const orderId = positiveInteger(
            req.params.order_id,
            'order_id'
        );

        const { status } = req.body;

        if (
            !['pending', 'approved', 'completed', 'rejected'].includes(status)
        ) {
            return res.status(400).json({
                message: 'Invalid order status.'
            });
        }

        const [orders] = await db.execute(
            'SELECT order_type FROM orders WHERE order_id = ?',
            [orderId]
        );

        if (!orders.length) {
            return res.status(404).json({
                message: 'Order not found.'
            });
        }

        if (
            orders[0].order_type === 'buy' &&
            status === 'completed'
        ) {
            return res.status(409).json({
                message:
                    'The customer must confirm completion of a purchase.'
            });
        }

        await db.execute(
            'UPDATE orders SET status = ? WHERE order_id = ?',
            [status, orderId]
        );

        res.json({
            message: 'Order status updated.',
            status
        });
    })
);

/* =========================================================
   27. ADMIN: CLOSE RETURNED LOAN
   Restores the quantity to book stock.
   ========================================================= */

app.put(
    '/api/admin/orders/:order_id/complete',
    authenticate,
    requireAdmin,
    asyncHandler(async (req, res) => {
        const orderId = positiveInteger(
            req.params.order_id,
            'order_id'
        );

        const connection = await db.getConnection();

        try {
            await connection.beginTransaction();

            const [orders] = await connection.execute(
                `SELECT order_id, order_type
                 FROM orders
                 WHERE order_id = ?
                 FOR UPDATE`,
                [orderId]
            );

            if (!orders.length) {
                await connection.rollback();

                return res.status(404).json({
                    message: 'Order not found.'
                });
            }

            if (orders[0].order_type !== 'loan') {
                await connection.rollback();

                return res.status(409).json({
                    message: 'This endpoint is for returned loans.'
                });
            }

            const [loans] = await connection.execute(
                `SELECT loan_id, status
                 FROM loans
                 WHERE order_id = ?
                 FOR UPDATE`,
                [orderId]
            );

            if (!loans.length || loans[0].status === 'closed') {
                await connection.rollback();

                return res.status(409).json({
                    message: 'Loan not found or already closed.'
                });
            }

            const [items] = await connection.execute(
                `SELECT book_id, quantity
                 FROM order_items
                 WHERE order_id = ?`,
                [orderId]
            );

            for (const item of items) {
                await connection.execute(
                    `UPDATE books
                     SET quantity = quantity + ?
                     WHERE book_id = ?`,
                    [item.quantity, item.book_id]
                );
            }

            await connection.execute(
                `UPDATE loans SET status = 'closed' WHERE order_id = ?`,
                [orderId]
            );

            await connection.execute(
                `UPDATE orders SET status = 'completed' WHERE order_id = ?`,
                [orderId]
            );

            await connection.commit();

            res.json({
                message: 'Loan closed and book stock restored.'
            });
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    })
);

/* =========================================================
   28. ADMIN: VIEW SUPPLIER ORDERS
   Requires the supplier_orders table.
   ========================================================= */

app.get(
    '/api/admin/supplier-orders',
    authenticate,
    requireAdmin,
    asyncHandler(async (_req, res) => {
        const [orders] = await db.query(
            `SELECT
                so.*,
                COALESCE(b.bookname, so.new_book_name)
                    AS display_book_name,
                creator.username AS created_by_name,
                receiver.username AS received_by_name
             FROM supplier_orders so
             LEFT JOIN books b ON b.book_id = so.book_id
             LEFT JOIN users creator ON creator.user_id = so.created_by
             LEFT JOIN users receiver ON receiver.user_id = so.received_by
             ORDER BY so.created_at DESC`
        );

        res.json(orders);
    })
);

/* =========================================================
   29. ADMIN: CREATE SUPPLIER ORDER
   Existing book: send book_id.
   New book: send new_book_name.
   ========================================================= */

app.post(
    '/api/admin/supplier-orders',
    authenticate,
    requireAdmin,
    asyncHandler(async (req, res) => {
        const {
            supplier_name,
            book_id,
            new_book_name,
            quantity,
            unit_cost = 0
        } = req.body;

        const supplierName = String(supplier_name || '').trim();
        const qty = positiveInteger(quantity, 'quantity');
        const cost = nonNegativeNumber(unit_cost, 'unit_cost');

        const bookId = book_id
            ? positiveInteger(book_id, 'book_id')
            : null;

        const newBookName =
            String(new_book_name || '').trim() || null;

        if (!supplierName) {
            return res.status(400).json({
                message: 'Supplier name is required.'
            });
        }

        if (
            (bookId && newBookName) ||
            (!bookId && !newBookName)
        ) {
            return res.status(400).json({
                message:
                    'Select an existing book OR enter a new book name.'
            });
        }

        if (bookId) {
            const [books] = await db.execute(
                'SELECT book_id FROM books WHERE book_id = ?',
                [bookId]
            );

            if (!books.length) {
                return res.status(404).json({
                    message: 'Selected book not found.'
                });
            }
        }

        const supplierToken = crypto.randomBytes(32).toString('hex');

        const [result] = await db.execute(
            `INSERT INTO supplier_orders
                (
                    supplier_name,
                    book_id,
                    new_book_name,
                    quantity,
                    unit_cost,
                    status,
                    supplier_token,
                    created_by
                )
             VALUES (?, ?, ?, ?, ?, 'ordered', ?, ?)`,
            [
                supplierName,
                bookId,
                newBookName,
                qty,
                cost,
                supplierToken,
                getUserId(req)
            ]
        );

        res.status(201).json({
            message: 'Supplier order created.',
            supplier_order_id: result.insertId,
            supplier_token: supplierToken,
            supplier_url:
                `http://localhost:${PORT}/supplier-order.html` +
                `?id=${result.insertId}&token=${supplierToken}`
        });
    })
);

/* =========================================================
   30. SUPPLIER: VIEW ORDER
   ========================================================= */

app.get(
    '/api/supplier/orders/:id',
    asyncHandler(async (req, res) => {
        const supplierOrderId = positiveInteger(
            req.params.id,
            'supplier_order_id'
        );

        const token = String(req.query.token || '');

        if (!token) {
            return res.status(401).json({
                message: 'Supplier token is required.'
            });
        }

        const [orders] = await db.execute(
            `SELECT
                so.supplier_order_id,
                so.supplier_name,
                so.book_id,
                so.new_book_name,
                so.quantity,
                so.unit_cost,
                so.status,
                so.created_at,
                COALESCE(b.bookname, so.new_book_name)
                    AS display_book_name
             FROM supplier_orders so
             LEFT JOIN books b ON b.book_id = so.book_id
             WHERE so.supplier_order_id = ?
               AND so.supplier_token = ?`,
            [supplierOrderId, token]
        );

        if (!orders.length) {
            return res.status(404).json({
                message: 'Supplier order not found or token invalid.'
            });
        }

        res.json(orders[0]);
    })
);

/* =========================================================
   31. SUPPLIER: MARK DELIVERY COMPLETE
   ========================================================= */

app.put(
    '/api/supplier/orders/:id/complete',
    asyncHandler(async (req, res) => {
        const supplierOrderId = positiveInteger(
            req.params.id,
            'supplier_order_id'
        );

        const token = String(
            req.query.token || req.body.token || ''
        );

        if (!token) {
            return res.status(401).json({
                message: 'Supplier token is required.'
            });
        }

        const [result] = await db.execute(
            `UPDATE supplier_orders
             SET
                status = 'supplier_completed',
                supplier_completed_at = NOW()
             WHERE supplier_order_id = ?
               AND supplier_token = ?
               AND status = 'ordered'`,
            [supplierOrderId, token]
        );

        if (!result.affectedRows) {
            return res.status(409).json({
                message:
                    'Order is invalid, already completed, or already received.'
            });
        }

        res.json({
            message:
                'Supplier marked delivery complete. Admin can now receive it.'
        });
    })
);

/* =========================================================
   32. ADMIN: RECEIVE EXISTING BOOK DELIVERY
   Adds delivery quantity to existing stock.
   ========================================================= */

app.put(
    '/api/admin/supplier-orders/:id/receive-existing',
    authenticate,
    requireAdmin,
    asyncHandler(async (req, res) => {
        const supplierOrderId = positiveInteger(
            req.params.id,
            'supplier_order_id'
        );

        const connection = await db.getConnection();

        try {
            await connection.beginTransaction();

            const [orders] = await connection.execute(
                `SELECT *
                 FROM supplier_orders
                 WHERE supplier_order_id = ?
                 FOR UPDATE`,
                [supplierOrderId]
            );

            if (!orders.length) {
                await connection.rollback();

                return res.status(404).json({
                    message: 'Supplier order not found.'
                });
            }

            const order = orders[0];

            if (
                order.status !== 'supplier_completed' ||
                !order.book_id
            ) {
                await connection.rollback();

                return res.status(409).json({
                    message:
                        'Supplier must complete the existing-book order first.'
                });
            }

            const [updated] = await connection.execute(
                `UPDATE books
                 SET quantity = COALESCE(quantity, 0) + ?
                 WHERE book_id = ?`,
                [order.quantity, order.book_id]
            );

            if (!updated.affectedRows) {
                await connection.rollback();

                return res.status(404).json({
                    message: 'Selected book no longer exists.'
                });
            }

            await connection.execute(
                `UPDATE supplier_orders
                 SET
                    status = 'received',
                    received_at = NOW(),
                    received_by = ?
                 WHERE supplier_order_id = ?`,
                [getUserId(req), supplierOrderId]
            );

            await connection.commit();

            res.json({
                message: 'Delivery received and stock updated.',
                added_quantity: order.quantity
            });
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
    })
);

/* =========================================================
   33. ADMIN: RECEIVE NEW BOOK DELIVERY
   Required: bookname, author, price, category.
   Optional files: image and pdf.
   ========================================================= */

app.post(
    '/api/admin/supplier-orders/:id/receive-new-book',
    authenticate,
    requireAdmin,
    supplierBookUpload.fields([
        { name: 'image', maxCount: 1 },
        { name: 'pdf', maxCount: 1 }
    ]),
    asyncHandler(async (req, res) => {
        const supplierOrderId = positiveInteger(
            req.params.id,
            'supplier_order_id'
        );

        const files = req.files || {};
        const cover = files.image?.[0];
        const pdf = files.pdf?.[0];

        const bookname = String(req.body.bookname || '').trim();
        const author = String(req.body.author || '').trim();
        const { price, category } = req.body;

        if (
            !bookname ||
            !author ||
            price === undefined ||
            !validCategory(category)
        ) {
            removeUploadedFiles(files);

            return res.status(400).json({
                message:
                    'Book name, author, price, and valid category are required.'
            });
        }

        let bookPrice;

        try {
            bookPrice = nonNegativeNumber(price, 'price');
        } catch (error) {
            removeUploadedFiles(files);
            throw error;
        }

        const connection = await db.getConnection();

        try {
            await connection.beginTransaction();

            const [orders] = await connection.execute(
                `SELECT *
                 FROM supplier_orders
                 WHERE supplier_order_id = ?
                 FOR UPDATE`,
                [supplierOrderId]
            );

            if (!orders.length) {
                await connection.rollback();
                removeUploadedFiles(files);

                return res.status(404).json({
                    message: 'Supplier order not found.'
                });
            }

            const order = orders[0];

            if (
                order.status !== 'supplier_completed' ||
                order.book_id !== null
            ) {
                await connection.rollback();
                removeUploadedFiles(files);

                return res.status(409).json({
                    message:
                        'This is not a completed delivery for a new book.'
                });
            }

            if (
                order.new_book_name &&
                bookname.toLowerCase() !==
                String(order.new_book_name).trim().toLowerCase()
            ) {
                await connection.rollback();
                removeUploadedFiles(files);

                return res.status(400).json({
                    message:
                        'Book name must match the supplier order.'
                });
            }

            const bookcode = makeCode('B');

            const imagePath = cover
                ? `images/uploads/${cover.filename}`
                : null;

            const bookpath = pdf
                ? `images/books/${pdf.filename}`
                : null;

            const [bookResult] = await connection.execute(
                `INSERT INTO books
                    (
                        bookname,
                        author,
                        price,
                        image_path,
                        quantity,
                        category,
                        bookcode,
                        bookpath
                    )
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    bookname,
                    author,
                    bookPrice,
                    imagePath,
                    Number(order.quantity),
                    category,
                    bookcode,
                    bookpath
                ]
            );

            await connection.execute(
                `UPDATE supplier_orders
                 SET
                    book_id = ?,
                    status = 'received',
                    received_at = NOW(),
                    received_by = ?
                 WHERE supplier_order_id = ?`,
                [
                    bookResult.insertId,
                    getUserId(req),
                    supplierOrderId
                ]
            );

            await connection.commit();

            res.status(201).json({
                message:
                    'New book registered and delivery received.',
                book_id: bookResult.insertId,
                bookcode,
                quantity: Number(order.quantity),
                image_path: imagePath,
                bookpath,
                has_pdf: Boolean(bookpath)
            });
        } catch (error) {
            await connection.rollback();
            removeUploadedFiles(files);
            throw error;
        } finally {
            connection.release();
        }
    })
);

/* =========================================================
   34. ADMIN: CANCEL SUPPLIER ORDER
   ========================================================= */

app.put(
    '/api/admin/supplier-orders/:id/cancel',
    authenticate,
    requireAdmin,
    asyncHandler(async (req, res) => {
        const supplierOrderId = positiveInteger(
            req.params.id,
            'supplier_order_id'
        );

        const [result] = await db.execute(
            `UPDATE supplier_orders
             SET status = 'cancelled'
             WHERE supplier_order_id = ?
               AND status IN ('ordered', 'supplier_completed')`,
            [supplierOrderId]
        );

        if (!result.affectedRows) {
            return res.status(409).json({
                message:
                    'Order not found or already received/cancelled.'
            });
        }

        res.json({
            message: 'Supplier order cancelled.'
        });
    })
);

/* =========================================================
   35. ERROR HANDLER
   ========================================================= */

app.use((error, req, res, _next) => {
    console.error('Server error:', error);

    if (error instanceof multer.MulterError) {
        return res.status(400).json({
            message: `Upload error: ${error.message}`
        });
    }

    if (error.status) {
        return res.status(error.status).json({
            message: error.message
        });
    }

    if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
            message:
                'A record with a duplicate unique value already exists.'
        });
    }

    if (
        error.code === 'ER_NO_SUCH_TABLE' ||
        error.code === 'ER_BAD_FIELD_ERROR'
    ) {
        return res.status(500).json({
            message:
                'Database schema mismatch. Check your table and column names.'
        });
    }

    res.status(500).json({
        message: 'An unexpected server error occurred.'
    });
});

/* =========================================================
   36. START SERVER
   ========================================================= */

async function startServer() {
    try {
        await db.query('SELECT 1');

        app.listen(PORT, () => {
            console.log(`Library Management API running at http://localhost:${PORT}`);
            console.log(`Connected database: ${DB_CONFIG.database}`);
        });
    } catch (error) {
        console.error('Database connection failed:', error.message);
        process.exit(1);
    }
}

startServer();