const express = require('express');
const { protect } = require('../middlewares/auth');
const { getPool, sql } = require('../config/database');

const router = express.Router();

// Get user's bookings
router.get('/my-bookings', protect, async (req, res) => {
  try {
    const { page = 1, limit = 10, status = '' } = req.query;
    const offset = (page - 1) * limit;
    
    const pool = getPool();
    
    let whereClause = 'WHERE b.user_id = @userId';
    let request = pool.request().input('userId', sql.Int, req.userId);

    if (status && status !== '') {
      whereClause += ' AND b.status = @status';
      request = request.input('status', sql.NVarChar, status);
    }

    const bookingsQuery = `
      SELECT 
        b.id,
        b.booking_code,
        b.check_in,
        b.check_out,
        b.guests,
        b.total_price,
        b.status,
        b.payment_status,
        b.special_requests,
        b.created_at,
        h.name as homestay_name,
        h.address as homestay_address,
        h.city as homestay_city,
        u.full_name as host_name,
        u.phone as host_phone,
        (
          SELECT TOP 1 image_url 
          FROM Homestay_Images 
          WHERE homestay_id = h.id 
          ORDER BY is_primary DESC
        ) as homestay_image
      FROM Bookings b
      JOIN Homestays h ON b.homestay_id = h.id
      JOIN Users u ON h.host_id = u.id
      ${whereClause}
      ORDER BY b.created_at DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `;

    const countQuery = `
      SELECT COUNT(*) as total
      FROM Bookings b
      ${whereClause}
    `;

    request = request.input('offset', sql.Int, offset);
    request = request.input('limit', sql.Int, parseInt(limit));

    const [bookingsResult, countResult] = await Promise.all([
      request.query(bookingsQuery),
      pool.request().query(countQuery.replace('@userId', req.userId))
    ]);

    // Format response data
    const bookings = bookingsResult.recordset.map(booking => ({
      ...booking,
      status: booking.status || 'pending',
      payment_status: booking.payment_status || 'pending'
    }));

    res.json({
      success: true,
      data: {
        bookings: bookings,
        pagination: {
          current: parseInt(page),
          total: Math.ceil(countResult.recordset[0].total / limit),
          totalRecords: countResult.recordset[0].total
        }
      }
    });

  } catch (error) {
    console.error('Get user bookings error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server: ' + error.message
    });
  }
});

// Cancel booking
router.patch('/:id/cancel', protect, async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();

    // Check if booking exists and belongs to user
    const bookingCheck = await pool.request()
      .input('id', sql.Int, id)
      .input('userId', sql.Int, req.userId)
      .query(`
        SELECT id, status, check_in 
        FROM Bookings 
        WHERE id = @id AND user_id = @userId
      `);

    if (bookingCheck.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Booking không tồn tại hoặc không có quyền truy cập'
      });
    }

    const booking = bookingCheck.recordset[0];

    // Check if booking can be cancelled
    if (booking.status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Booking đã được hủy trước đó'
      });
    }

    if (booking.status === 'completed') {
      return res.status(400).json({
        success: false,
        message: 'Không thể hủy booking đã hoàn thành'
      });
    }

    // Check if check-in date is in the future
    const checkInDate = new Date(booking.check_in);
    const today = new Date();
    if (checkInDate <= today) {
      return res.status(400).json({
        success: false,
        message: 'Không thể hủy booking đã qua ngày nhận phòng'
      });
    }

    // Update booking status to cancelled
    await pool.request()
      .input('id', sql.Int, id)
      .input('updated_at', sql.DateTime2, new Date())
      .query(`
        UPDATE Bookings 
        SET status = 'cancelled', updated_at = @updated_at 
        WHERE id = @id
      `);

    res.json({
      success: true,
      message: 'Đã hủy booking thành công'
    });

  } catch (error) {
    console.error('Cancel booking error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server: ' + error.message
    });
  }
});

// Update payment status
router.patch('/:id/payment', protect, async (req, res) => {
  try {
    const { id } = req.params;
    const { payment_status } = req.body;

    const pool = getPool();

    // Check if booking exists and belongs to user
    const bookingCheck = await pool.request()
      .input('id', sql.Int, id)
      .input('userId', sql.Int, req.userId)
      .query('SELECT id FROM Bookings WHERE id = @id AND user_id = @userId');

    if (bookingCheck.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Booking không tồn tại hoặc không có quyền truy cập'
      });
    }

    // Validate payment status
    const validStatuses = ['pending', 'paid', 'failed', 'refunded'];
    if (!validStatuses.includes(payment_status)) {
      return res.status(400).json({
        success: false,
        message: 'Trạng thái thanh toán không hợp lệ'
      });
    }

    // Update payment status
    await pool.request()
      .input('id', sql.Int, id)
      .input('payment_status', sql.NVarChar, payment_status)
      .input('updated_at', sql.DateTime2, new Date())
      .query(`
        UPDATE Bookings 
        SET payment_status = @payment_status, updated_at = @updated_at 
        WHERE id = @id
      `);

    res.json({
      success: true,
      message: `Đã cập nhật trạng thái thanh toán thành: ${payment_status}`
    });

  } catch (error) {
    console.error('Update payment status error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server: ' + error.message
    });
  }
});

// Create booking (Đã có từ trước, thêm vào đây cho đầy đủ)
router.post('/', protect, async (req, res) => {
  try {
    const { homestay_id, check_in, check_out, guests, special_requests } = req.body;
    
    console.log('📥 Received booking request:', req.body);
    
    const pool = getPool();

    // 1. Check homestay availability
    const availabilityCheck = await pool.request()
      .input('homestay_id', sql.Int, homestay_id)
      .input('check_in', sql.Date, check_in)
      .input('check_out', sql.Date, check_out)
      .query(`
        SELECT CASE 
          WHEN EXISTS (
            SELECT 1 FROM Bookings 
            WHERE homestay_id = @homestay_id 
            AND status IN ('confirmed', 'pending')
            AND (
              (check_in <= @check_out AND check_out >= @check_in)
            )
          ) THEN 0 ELSE 1 
        END as is_available
      `);

    if (!availabilityCheck.recordset[0].is_available) {
      return res.status(400).json({
        success: false,
        message: 'Homestay không khả dụng trong khoảng thời gian này'
      });
    }

    // 2. Get homestay price
    const homestayResult = await pool.request()
      .input('homestay_id', sql.Int, homestay_id)
      .query('SELECT price_per_night FROM Homestays WHERE id = @homestay_id');

    if (homestayResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Homestay không tồn tại'
      });
    }

    const pricePerNight = homestayResult.recordset[0].price_per_night;
    const nights = Math.ceil((new Date(check_out) - new Date(check_in)) / (1000 * 60 * 60 * 24));
    const total_price = pricePerNight * nights;

    // 3. Generate booking code
    const booking_code = 'BK' + Date.now() + Math.random().toString(36).substr(2, 5).toUpperCase();

    // 4. Create booking
    const result = await pool.request()
      .input('booking_code', sql.NVarChar, booking_code)
      .input('homestay_id', sql.Int, homestay_id)
      .input('user_id', sql.Int, req.userId)
      .input('check_in', sql.Date, check_in)
      .input('check_out', sql.Date, check_out)
      .input('guests', sql.Int, guests)
      .input('total_price', sql.Decimal(10, 2), total_price)
      .input('special_requests', sql.NText, special_requests)
      .query(`
        INSERT INTO Bookings (booking_code, homestay_id, user_id, check_in, check_out, guests, total_price, special_requests)
        OUTPUT INSERTED.*
        VALUES (@booking_code, @homestay_id, @user_id, @check_in, @check_out, @guests, @total_price, @special_requests)
      `);

    console.log('✅ Booking created:', result.recordset[0]);

    res.status(201).json({
      success: true,
      message: 'Đặt phòng thành công',
      data: {
        booking: result.recordset[0]
      }
    });

  } catch (error) {
    console.error('❌ Create booking error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server: ' + error.message
    });
  }
});

module.exports = router;