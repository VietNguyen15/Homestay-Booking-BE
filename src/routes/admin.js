const express = require('express');
const { protect } = require('../middlewares/auth');
const { getPool, sql } = require('../config/database');

const router = express.Router();

// Middleware để check admin role
const requireAdmin = async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('userId', sql.Int, req.userId)
      .query('SELECT role FROM Users WHERE id = @userId');
    
    if (result.recordset.length === 0 || result.recordset[0].role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Không có quyền truy cập'
      });
    }
    next();
  } catch (error) {
    console.error('Admin middleware error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
};

// Admin: Thống kê tổng quan - FIXED
router.get('/stats', protect, requireAdmin, async (req, res) => {
  try {
    const pool = getPool();
    
    console.log('Getting admin stats...');
    
    const [
      usersCount,
      homestaysCount,
      bookingsCount,
      revenueResult
    ] = await Promise.all([
      // Tổng số users (không tính admin)
      pool.request().query(`SELECT COUNT(*) as count FROM Users WHERE role != 'admin'`),
      
      // Tổng số homestays
      pool.request().query('SELECT COUNT(*) as count FROM Homestays'),
      
      // Tổng số bookings
      pool.request().query('SELECT COUNT(*) as count FROM Bookings'),
      
      // Tổng doanh thu
      pool.request().query(`
        SELECT ISNULL(SUM(total_price), 0) as total_revenue 
        FROM Bookings 
        WHERE status = 'completed'
      `)
    ]);

    res.json({
      success: true,
      data: {
        stats: {
          totalUsers: usersCount.recordset[0].count,
          totalHomestays: homestaysCount.recordset[0].count,
          totalBookings: bookingsCount.recordset[0].count,
          totalRevenue: revenueResult.recordset[0].total_revenue
        }
      }
    });

  } catch (error) {
    console.error('Admin stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Admin: Quản lý users - FIXED (loại bỏ GROUP BY không cần thiết)
router.get('/users', protect, requireAdmin, async (req, res) => {
  try {
    const { page = 1, limit = 10, search = '' } = req.query;
    const offset = (page - 1) * limit;
    
    const pool = getPool();
    let whereClause = 'WHERE 1=1';
    let request = pool.request();

    if (search && search.trim() !== '') {
      whereClause += ' AND (u.full_name LIKE @search OR u.email LIKE @search OR u.username LIKE @search)';
      request = request.input('search', sql.NVarChar, `%${search}%`);
    }

    // Sử dụng subquery thay vì GROUP BY
    const usersQuery = `
      SELECT 
        u.id, u.username, u.email, u.full_name, u.phone, u.avatar,
        u.role, u.is_verified, u.is_active, u.created_at, u.updated_at,
        (SELECT COUNT(*) FROM Bookings b WHERE b.user_id = u.id) as booking_count
      FROM Users u
      ${whereClause}
      ORDER BY u.created_at DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `;

    const countQuery = `
      SELECT COUNT(*) as total
      FROM Users u
      ${whereClause}
    `;

    request = request.input('offset', sql.Int, offset);
    request = request.input('limit', sql.Int, parseInt(limit));

    const [usersResult, countResult] = await Promise.all([
      request.query(usersQuery),
      pool.request().query(countQuery)
    ]);

    // Format response data
    const users = usersResult.recordset.map(user => ({
      ...user,
      is_active: user.is_active === true || user.is_active === 1,
      is_verified: user.is_verified === true || user.is_verified === 1
    }));

    res.json({
      success: true,
      data: {
        users: users,
        pagination: {
          current: parseInt(page),
          total: Math.ceil(countResult.recordset[0].total / limit),
          totalRecords: countResult.recordset[0].total
        }
      }
    });

  } catch (error) {
    console.error('Admin users error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Admin: Quản lý homestays - FIXED (loại bỏ GROUP BY)
router.get('/homestays', protect, requireAdmin, async (req, res) => {
  try {
    const { page = 1, limit = 10, status = '' } = req.query;
    const offset = (page - 1) * limit;
    
    const pool = getPool();
    let whereClause = 'WHERE 1=1';
    let request = pool.request();

    if (status && status !== '') {
      if (status === 'active') {
        whereClause += ' AND h.is_available = 1';
      } else if (status === 'inactive') {
        whereClause += ' AND h.is_available = 0';
      }
    }

    // Sử dụng subquery thay vì GROUP BY
    const homestaysQuery = `
      SELECT 
        h.id, h.name, h.slug, h.description, h.address, h.city,
        h.price_per_night, h.max_guests, h.bedrooms, h.bathrooms,
        h.is_available, h.is_featured, h.rating_avg, h.review_count,
        h.created_at, h.updated_at,
        u.full_name as host_name,
        c.name as category_name,
        (SELECT COUNT(*) FROM Bookings b WHERE b.homestay_id = h.id) as total_bookings,
        ISNULL((SELECT SUM(total_price) FROM Bookings b WHERE b.homestay_id = h.id AND b.status = 'completed'), 0) as total_revenue
      FROM Homestays h
      LEFT JOIN Users u ON h.host_id = u.id
      LEFT JOIN Categories c ON h.category_id = c.id
      ${whereClause}
      ORDER BY h.created_at DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `;

    const countQuery = `
      SELECT COUNT(*) as total
      FROM Homestays h
      ${whereClause}
    `;

    request = request.input('offset', sql.Int, offset);
    request = request.input('limit', sql.Int, parseInt(limit));

    const [homestaysResult, countResult] = await Promise.all([
      request.query(homestaysQuery),
      pool.request().query(countQuery)
    ]);

    // Format response data
    const homestays = homestaysResult.recordset.map(homestay => ({
      ...homestay,
      is_available: homestay.is_available === true || homestay.is_available === 1,
      is_featured: homestay.is_featured === true || homestay.is_featured === 1,
      rating_avg: parseFloat(homestay.rating_avg) || 0,
      review_count: homestay.review_count || 0,
      total_revenue: parseFloat(homestay.total_revenue) || 0
    }));

    res.json({
      success: true,
      data: {
        homestays: homestays,
        pagination: {
          current: parseInt(page),
          total: Math.ceil(countResult.recordset[0].total / limit),
          totalRecords: countResult.recordset[0].total
        }
      }
    });

  } catch (error) {
    console.error('Admin homestays error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Admin: Cập nhật user status - FIXED
router.patch('/users/:id/status', protect, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { is_active } = req.body;

    // Validate input
    if (typeof is_active !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'Trạng thái không hợp lệ'
      });
    }

    const pool = getPool();
    
    // Check if user exists and is not admin
    const userCheck = await pool.request()
      .input('id', sql.Int, id)
      .query('SELECT role FROM Users WHERE id = @id');
    
    if (userCheck.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'User không tồn tại'
      });
    }

    if (userCheck.recordset[0].role === 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Không thể thay đổi trạng thái của admin'
      });
    }

    await pool.request()
      .input('id', sql.Int, id)
      .input('is_active', sql.Bit, is_active)
      .input('updated_at', sql.DateTime2, new Date())
      .query('UPDATE Users SET is_active = @is_active, updated_at = @updated_at WHERE id = @id');

    res.json({
      success: true,
      message: `Đã ${is_active ? 'kích hoạt' : 'vô hiệu hóa'} user thành công`
    });

  } catch (error) {
    console.error('Update user status error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Admin: Cập nhật homestay status - FIXED
router.patch('/homestays/:id/status', protect, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { is_available } = req.body;

    // Validate input
    if (typeof is_available !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'Trạng thái không hợp lệ'
      });
    }

    const pool = getPool();
    
    // Check if homestay exists
    const homestayCheck = await pool.request()
      .input('id', sql.Int, id)
      .query('SELECT id FROM Homestays WHERE id = @id');
    
    if (homestayCheck.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Homestay không tồn tại'
      });
    }

    await pool.request()
      .input('id', sql.Int, id)
      .input('is_available', sql.Bit, is_available)
      .input('updated_at', sql.DateTime2, new Date())
      .query('UPDATE Homestays SET is_available = @is_available, updated_at = @updated_at WHERE id = @id');

    res.json({
      success: true,
      message: `Đã ${is_available ? 'kích hoạt' : 'vô hiệu hóa'} homestay thành công`
    });

  } catch (error) {
    console.error('Update homestay status error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

module.exports = router;