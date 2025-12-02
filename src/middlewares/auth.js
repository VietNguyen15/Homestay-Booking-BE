// middleware/auth.js
const jwt = require('jsonwebtoken');
const { getPool, sql } = require('../config/database');

const protect = async (req, res, next) => {
  try {
    let token;

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Không có token, truy cập bị từ chối'
      });
    }

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      
      // Verify user still exists
      const pool = getPool();
      const result = await pool.request()
        .input('userId', sql.Int, decoded.userId)
        .query('SELECT id, is_active FROM Users WHERE id = @userId');

      if (result.recordset.length === 0 || !result.recordset[0].is_active) {
        return res.status(401).json({
          success: false,
          message: 'User không tồn tại hoặc đã bị khóa'
        });
      }

      req.userId = decoded.userId;
      next();
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Token không hợp lệ'
      });
    }
  } catch (error) {
    console.error('Auth middleware error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
};

const optionalAuth = async (req, res, next) => {
  try {
    let token;

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (token) {
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const pool = getPool();
        const result = await pool.request()
          .input('userId', sql.Int, decoded.userId)
          .query('SELECT id, is_active FROM Users WHERE id = @userId AND is_active = 1');

        if (result.recordset.length > 0) {
          req.userId = decoded.userId;
        }
      } catch (error) {
        // Token is invalid, but we continue without user
      }
    }

    next();
  } catch (error) {
    console.error('Optional auth middleware error:', error);
    next();
  }
};

module.exports = { protect, optionalAuth };