const express = require('express');
const { protect } = require('../middlewares/auth');
const { getPool, sql } = require('../config/database');

const router = express.Router();

// Middleware để check host role
const requireHost = async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('userId', sql.Int, req.userId)
      .query('SELECT role FROM Users WHERE id = @userId');
    
    if (result.recordset.length === 0 || 
        (result.recordset[0].role !== 'host' && result.recordset[0].role !== 'admin')) {
      return res.status(403).json({
        success: false,
        message: 'Không có quyền truy cập'
      });
    }
    next();
  } catch (error) {
    console.error('Host middleware error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
};

// Host: Thống kê tổng quan - FIXED
router.get('/stats', protect, requireHost, async (req, res) => {
  try {
    const pool = getPool();
    
    console.log('Getting host stats for user:', req.userId);
    
    const [
      homestaysCount,
      bookingsCount,
      revenueResult,
      recentBookings,
      upcomingBookings
    ] = await Promise.all([
      // Tổng số homestays của host
      pool.request()
        .input('hostId', sql.Int, req.userId)
        .query('SELECT COUNT(*) as count FROM Homestays WHERE host_id = @hostId'),
      
      // Tổng số bookings
      pool.request()
        .input('hostId', sql.Int, req.userId)
        .query(`
          SELECT COUNT(*) as count 
          FROM Bookings b
          JOIN Homestays h ON b.homestay_id = h.id
          WHERE h.host_id = @hostId
        `),
      
      // Tổng doanh thu
      pool.request()
        .input('hostId', sql.Int, req.userId)
        .query(`
          SELECT ISNULL(SUM(b.total_price), 0) as total_revenue 
          FROM Bookings b
          JOIN Homestays h ON b.homestay_id = h.id
          WHERE h.host_id = @hostId AND b.status = 'completed'
        `),
      
      // Bookings gần đây (5 bookings mới nhất)
      pool.request()
        .input('hostId', sql.Int, req.userId)
        .query(`
          SELECT TOP 5 
            b.id, b.booking_code, b.check_in, b.check_out, b.guests, 
            b.total_price, b.status, b.payment_status, b.created_at,
            h.name as homestay_name, 
            u.full_name as user_name
          FROM Bookings b
          JOIN Homestays h ON b.homestay_id = h.id
          JOIN Users u ON b.user_id = u.id
          WHERE h.host_id = @hostId
          ORDER BY b.created_at DESC
        `),
      
      // Bookings sắp tới
      pool.request()
        .input('hostId', sql.Int, req.userId)
        .query(`
          SELECT TOP 5 
            b.id, b.booking_code, b.check_in, b.check_out, b.guests, 
            b.total_price, b.status, b.payment_status, b.created_at,
            h.name as homestay_name, 
            u.full_name as user_name
          FROM Bookings b
          JOIN Homestays h ON b.homestay_id = h.id
          JOIN Users u ON b.user_id = u.id
          WHERE h.host_id = @hostId 
          AND b.check_in >= CAST(GETDATE() AS DATE) 
          AND b.status IN ('confirmed', 'pending')
          ORDER BY b.check_in ASC
        `)
    ]);

    res.json({
      success: true,
      data: {
        stats: {
          totalHomestays: homestaysCount.recordset[0].count,
          totalBookings: bookingsCount.recordset[0].count,
          totalRevenue: revenueResult.recordset[0].total_revenue
        },
        recentBookings: recentBookings.recordset,
        upcomingBookings: upcomingBookings.recordset
      }
    });

  } catch (error) {
    console.error('Host stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Host: Cập nhật homestay - THÊM MỚI
router.put('/homestays/:id', protect, requireHost, async (req, res) => {
  try {
    const { id } = req.params;
    const {
      name, description, address, city, price_per_night,
      max_guests, bedrooms, bathrooms, category_id, is_available
    } = req.body;

    const pool = getPool();
    
    // Verify ownership
    const ownershipCheck = await pool.request()
      .input('id', sql.Int, id)
      .input('hostId', sql.Int, req.userId)
      .query('SELECT id FROM Homestays WHERE id = @id AND host_id = @hostId');

    if (ownershipCheck.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Homestay không tồn tại hoặc không có quyền truy cập'
      });
    }

    // Update homestay
    await pool.request()
      .input('id', sql.Int, id)
      .input('name', sql.NVarChar, name)
      .input('description', sql.NText, description)
      .input('address', sql.NVarChar, address)
      .input('city', sql.NVarChar, city)
      .input('price_per_night', sql.Decimal(10, 2), price_per_night)
      .input('max_guests', sql.Int, max_guests)
      .input('bedrooms', sql.Int, bedrooms)
      .input('bathrooms', sql.Int, bathrooms)
      .input('category_id', sql.Int, category_id)
      .input('is_available', sql.Bit, is_available)
      .input('updated_at', sql.DateTime2, new Date())
      .query(`
        UPDATE Homestays 
        SET name = @name, description = @description, address = @address,
            city = @city, price_per_night = @price_per_night, max_guests = @max_guests,
            bedrooms = @bedrooms, bathrooms = @bathrooms, category_id = @category_id,
            is_available = @is_available, updated_at = @updated_at
        WHERE id = @id
      `);

    res.json({
      success: true,
      message: 'Cập nhật homestay thành công'
    });

  } catch (error) {
    console.error('Update homestay error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Host: Xóa homestay - THÊM MỚI
router.delete('/homestays/:id', protect, requireHost, async (req, res) => {
  try {
    const { id } = req.params;

    const pool = getPool();
    
    // Verify ownership
    const ownershipCheck = await pool.request()
      .input('id', sql.Int, id)
      .input('hostId', sql.Int, req.userId)
      .query('SELECT id FROM Homestays WHERE id = @id AND host_id = @hostId');

    if (ownershipCheck.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Homestay không tồn tại hoặc không có quyền truy cập'
      });
    }

    // Delete homestay (cascade delete will handle related records)
    await pool.request()
      .input('id', sql.Int, id)
      .query('DELETE FROM Homestays WHERE id = @id');

    res.json({
      success: true,
      message: 'Xóa homestay thành công'
    });

  } catch (error) {
    console.error('Delete homestay error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Host: Danh sách homestays của host - FIXED
router.get('/homestays', protect, requireHost, async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;
    const offset = (page - 1) * limit;
    
    const pool = getPool();

    // Sử dụng subquery thay vì GROUP BY
    const homestaysQuery = `
      SELECT 
        h.id, h.name, h.slug, h.description, h.address, h.city,
        h.price_per_night, h.max_guests, h.bedrooms, h.bathrooms,
        h.is_available, h.is_featured, h.rating_avg, h.review_count,
        h.created_at, h.updated_at,
        c.name as category_name,
        (SELECT COUNT(*) FROM Bookings b WHERE b.homestay_id = h.id) as total_bookings,
        ISNULL((SELECT SUM(total_price) FROM Bookings b WHERE b.homestay_id = h.id AND b.status = 'completed'), 0) as total_revenue
      FROM Homestays h
      LEFT JOIN Categories c ON h.category_id = c.id
      WHERE h.host_id = @hostId
      ORDER BY h.created_at DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `;

    const countQuery = `
      SELECT COUNT(*) as total
      FROM Homestays
      WHERE host_id = @hostId
    `;

    const [homestaysResult, countResult] = await Promise.all([
      pool.request()
        .input('hostId', sql.Int, req.userId)
        .input('offset', sql.Int, offset)
        .input('limit', sql.Int, parseInt(limit))
        .query(homestaysQuery),
      pool.request()
        .input('hostId', sql.Int, req.userId)
        .query(countQuery)
    ]);

    // Format response data
    const homestays = homestaysResult.recordset.map(homestay => ({
      ...homestay,
      is_available: homestay.is_available === true || homestay.is_available === 1,
      is_featured: homestay.is_featured === true || homestay.is_featured === 1,
      rating_avg: parseFloat(homestay.rating_avg) || 0,
      review_count: homestay.review_count || 0,
      total_bookings: homestay.total_bookings || 0,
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
    console.error('Host homestays error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Host: Tạo homestay mới - FIXED
router.post('/homestays', protect, requireHost, async (req, res) => {
  try {
    const {
      name, description, address, city, price_per_night,
      max_guests, bedrooms, bathrooms, category_id, amenities
    } = req.body;

    // Validate required fields
    if (!name || !address || !city || !price_per_night || !max_guests || !bedrooms || !bathrooms) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng điền đầy đủ thông tin bắt buộc'
      });
    }

    const pool = getPool();

    // Tạo slug từ name
    const slug = name.toLowerCase()
      .replace(/[^a-z0-9 -]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-');

    const result = await pool.request()
      .input('name', sql.NVarChar, name)
      .input('slug', sql.NVarChar, slug)
      .input('description', sql.NText, description)
      .input('address', sql.NVarChar, address)
      .input('city', sql.NVarChar, city)
      .input('price_per_night', sql.Decimal(10, 2), price_per_night)
      .input('max_guests', sql.Int, max_guests)
      .input('bedrooms', sql.Int, bedrooms)
      .input('bathrooms', sql.Int, bathrooms)
      .input('category_id', sql.Int, category_id)
      .input('host_id', sql.Int, req.userId)
      .query(`
        INSERT INTO Homestays (name, slug, description, address, city, price_per_night, 
                              max_guests, bedrooms, bathrooms, category_id, host_id)
        OUTPUT INSERTED.id, INSERTED.name, INSERTED.slug, INSERTED.description, 
               INSERTED.address, INSERTED.city, INSERTED.price_per_night,
               INSERTED.max_guests, INSERTED.bedrooms, INSERTED.bathrooms,
               INSERTED.category_id, INSERTED.host_id, INSERTED.created_at
        VALUES (@name, @slug, @description, @address, @city, @price_per_night, 
                @max_guests, @bedrooms, @bathrooms, @category_id, @host_id)
      `);

    res.status(201).json({
      success: true,
      message: 'Tạo homestay thành công',
      data: {
        homestay: result.recordset[0]
      }
    });

  } catch (error) {
    console.error('Create homestay error:', error);
    
    // Handle duplicate slug error
    if (error.number === 2627 || error.code === 'EREQUEST') {
      return res.status(400).json({
        success: false,
        message: 'Tên homestay đã tồn tại, vui lòng chọn tên khác'
      });
    }
    
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Host: Cập nhật booking status - FIXED
router.patch('/bookings/:id/status', protect, requireHost, async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    // Validate status
    const validStatuses = ['pending', 'confirmed', 'completed', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Trạng thái không hợp lệ'
      });
    }

    const pool = getPool();
    
    // Verify that the booking belongs to host's homestay
    const verifyResult = await pool.request()
      .input('bookingId', sql.Int, id)
      .input('hostId', sql.Int, req.userId)
      .query(`
        SELECT b.id, h.name as homestay_name
        FROM Bookings b
        JOIN Homestays h ON b.homestay_id = h.id
        WHERE b.id = @bookingId AND h.host_id = @hostId
      `);

    if (verifyResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Booking không tồn tại hoặc không có quyền truy cập'
      });
    }

    await pool.request()
      .input('id', sql.Int, id)
      .input('status', sql.NVarChar, status)
      .input('updated_at', sql.DateTime2, new Date())
      .query('UPDATE Bookings SET status = @status, updated_at = @updated_at WHERE id = @id');

    const homestayName = verifyResult.recordset[0].homestay_name;

    res.json({
      success: true,
      message: `Đã cập nhật trạng thái booking cho "${homestayName}" thành "${status}"`
    });

  } catch (error) {
    console.error('Update booking status error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Host: Lấy danh sách bookings - FIXED
router.get('/bookings', protect, requireHost, async (req, res) => {
  try {
    const { page = 1, limit = 10, status = '' } = req.query;
    const offset = (page - 1) * limit;
    
    const pool = getPool();
    
    let whereClause = 'WHERE h.host_id = @hostId';
    let request = pool.request().input('hostId', sql.Int, req.userId);

    if (status && status !== '') {
      whereClause += ' AND b.status = @status';
      request = request.input('status', sql.NVarChar, status);
    }

    const bookingsQuery = `
      SELECT 
        b.id, b.booking_code, b.check_in, b.check_out, b.guests,
        b.total_price, b.status, b.payment_status, b.special_requests,
        b.created_at, b.updated_at,
        h.name as homestay_name, h.id as homestay_id,
        u.full_name as user_name, u.email as user_email, u.phone as user_phone
      FROM Bookings b
      JOIN Homestays h ON b.homestay_id = h.id
      JOIN Users u ON b.user_id = u.id
      ${whereClause}
      ORDER BY b.created_at DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `;

    const countQuery = `
      SELECT COUNT(*) as total
      FROM Bookings b
      JOIN Homestays h ON b.homestay_id = h.id
      ${whereClause}
    `;

    request = request.input('offset', sql.Int, offset);
    request = request.input('limit', sql.Int, parseInt(limit));

    const [bookingsResult, countResult] = await Promise.all([
      request.query(bookingsQuery),
      pool.request().query(countQuery.replace('@hostId', req.userId))
    ]);

    res.json({
      success: true,
      data: {
        bookings: bookingsResult.recordset,
        pagination: {
          current: parseInt(page),
          total: Math.ceil(countResult.recordset[0].total / limit),
          totalRecords: countResult.recordset[0].total
        }
      }
    });

  } catch (error) {
    console.error('Host bookings error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

module.exports = router;