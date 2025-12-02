// server.js
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { connectDB } = require('./src/config/database');

const app = express();

// Connect to database
connectDB();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Routes
app.use('/api/auth', require('./src/routes/auth'));
app.use('/api/homestays', require('./src/routes/homestays'));
// Thêm sau các routes hiện có
app.use('/api/admin', require('./src/routes/admin'));
app.use('/api/host', require('./src/routes/host'));
// Add more routes: bookings, users, reviews, etc.
// server.js - THÊM HOST PAYMENT METHODS ROUTE
app.use('/api/host/payment-methods', require('./src/routes/hostPaymentMethods'));
app.use('/api/payments', require('./src/routes/payments'));
app.use('/api/bookings', require('./src/routes/bookings'));
app.use('/api/users', require('./src/routes/users'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ 
    success: true, 
    message: 'Server is running', 
    timestamp: new Date().toISOString() 
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    success: false,
    message: 'Something went wrong!'
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found'
  });
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});