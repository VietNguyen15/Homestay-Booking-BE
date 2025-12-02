const express = require('express');
const { protect } = require('../middlewares/auth');
const { getPool, sql } = require('../config/database');
const bcrypt = require('bcryptjs');

const router = express.Router();

// Get user profile
router.get('/profile', protect, async (req, res) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('userId', sql.Int, req.userId)
      .query(`
        SELECT id, username, email, full_name, phone, avatar, role, is_verified, created_at
        FROM Users WHERE id = @userId
      `);

    res.json({
      success: true,
      data: {
        user: result.recordset[0]
      }
    });

  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Update user profile
router.put('/profile', protect, async (req, res) => {
  try {
    const { full_name, phone, avatar } = req.body;
    const pool = getPool();

    await pool.request()
      .input('userId', sql.Int, req.userId)
      .input('full_name', sql.NVarChar, full_name)
      .input('phone', sql.NVarChar, phone)
      .input('avatar', sql.NVarChar, avatar)
      .input('updated_at', sql.DateTime2, new Date())
      .query(`
        UPDATE Users 
        SET full_name = @full_name, phone = @phone, avatar = @avatar, updated_at = @updated_at
        WHERE id = @userId
      `);

    res.json({
      success: true,
      message: 'Cập nhật thông tin thành công'
    });

  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Change password
router.put('/change-password', protect, async (req, res) => {
  try {
    const { current_password, new_password } = req.body;
    const pool = getPool();

    // Get current password
    const userResult = await pool.request()
      .input('userId', sql.Int, req.userId)
      .query('SELECT password FROM Users WHERE id = @userId');

    if (userResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'User không tồn tại'
      });
    }

    // Verify current password
    const isPasswordValid = await bcrypt.compare(current_password, userResult.recordset[0].password);
    if (!isPasswordValid) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu hiện tại không đúng'
      });
    }

    // Hash new password
    const saltRounds = 12;
    const hashedPassword = await bcrypt.hash(new_password, saltRounds);

    // Update password
    await pool.request()
      .input('userId', sql.Int, req.userId)
      .input('password', sql.NVarChar, hashedPassword)
      .input('updated_at', sql.DateTime2, new Date())
      .query('UPDATE Users SET password = @password, updated_at = @updated_at WHERE id = @userId');

    res.json({
      success: true,
      message: 'Đổi mật khẩu thành công'
    });

  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Get user favorites
router.get('/favorites', protect, async (req, res) => {
  try {
    const { page = 1, limit = 12 } = req.query;
    const offset = (page - 1) * limit;
    
    const pool = getPool();

    const favoritesQuery = `
      SELECT 
        h.*,
        c.name as category_name,
        u.full_name as host_name,
        (SELECT image_url FROM Homestay_Images WHERE homestay_id = h.id AND is_primary = 1) as primary_image
      FROM Favorites f
      JOIN Homestays h ON f.homestay_id = h.id
      LEFT JOIN Categories c ON h.category_id = c.id
      LEFT JOIN Users u ON h.host_id = u.id
      WHERE f.user_id = @userId
      ORDER BY f.created_at DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `;

    const countQuery = `
      SELECT COUNT(*) as total
      FROM Favorites
      WHERE user_id = @userId
    `;

    const [favoritesResult, countResult] = await Promise.all([
      pool.request()
        .input('userId', sql.Int, req.userId)
        .input('offset', sql.Int, offset)
        .input('limit', sql.Int, parseInt(limit))
        .query(favoritesQuery),
      pool.request()
        .input('userId', sql.Int, req.userId)
        .query(countQuery)
    ]);

    res.json({
      success: true,
      data: {
        favorites: favoritesResult.recordset,
        pagination: {
          current: parseInt(page),
          total: Math.ceil(countResult.recordset[0].total / limit),
          totalRecords: countResult.recordset[0].total
        }
      }
    });

  } catch (error) {
    console.error('Get favorites error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

module.exports = router;