// routes/homestays.js
const express = require('express');
const { protect, optionalAuth } = require('../middlewares/auth');
const { getPool, sql } = require('../config/database');

const router = express.Router();

// Get all homestays with filters
// routes/homestays.js - SỬA QUERY THEO ĐÚNG DATABASE
// routes/homestays.js - SỬA HOÀN TOÀN
router.get('/', optionalAuth, async (req, res) => {
  try {
    const {
      city,
      check_in,
      check_out,
      guests,
      min_price,
      max_price,
      category,
      page = 1,
      limit = 12
    } = req.query;

    const pool = getPool();
    
    // XÂY DỰNG WHERE CONDITIONS VÀ INPUTS
    let whereConditions = ['h.is_available = 1'];
    const inputs = [];

    // City filter
    if (city && city.trim() !== '') {
      inputs.push({ name: 'city', type: sql.NVarChar, value: `%${city}%` });
      whereConditions.push('h.city LIKE @city');
    }

    // Guests filter - LUÔN THÊM VÀO DÙ CÓ GIÁ TRỊ HAY KHÔNG
    inputs.push({ name: 'guests', type: sql.Int, value: parseInt(guests) || 1 });
    whereConditions.push('h.max_guests >= @guests');

    // Price filters - LUÔN THÊM VÀO
    inputs.push({ name: 'min_price', type: sql.Decimal, value: parseFloat(min_price) || 0 });
    inputs.push({ name: 'max_price', type: sql.Decimal, value: parseFloat(max_price) || 5000000 });
    whereConditions.push('h.price_per_night >= @min_price AND h.price_per_night <= @max_price');

    // Category filter
    if (category && category !== '') {
      inputs.push({ name: 'category', type: sql.Int, value: parseInt(category) });
      whereConditions.push('h.category_id = @category');
    }

    // Blocked dates check
    if (check_in && check_out && check_in.trim() !== '' && check_out.trim() !== '') {
      whereConditions.push(`
        NOT EXISTS (
          SELECT 1 FROM Bookings b 
          WHERE b.homestay_id = h.id 
          AND b.status IN ('confirmed', 'pending')
          AND (
            (b.check_in <= @check_out AND b.check_out >= @check_in)
          )
        )
      `);
      inputs.push({ name: 'check_in', type: sql.Date, value: check_in });
      inputs.push({ name: 'check_out', type: sql.Date, value: check_out });
    }

    const offset = (page - 1) * limit;
    inputs.push({ name: 'limit', type: sql.Int, value: parseInt(limit) });
    inputs.push({ name: 'offset', type: sql.Int, value: offset });

    // TẠO REQUEST VÀ BIND TẤT CẢ PARAMETERS
    let request = pool.request();
    inputs.forEach(input => {
      request = request.input(input.name, input.type, input.value);
    });

    // THÊM userId parameter nếu có user authenticated
    if (req.userId) {
      request = request.input('userId', sql.Int, req.userId);
    }

    // QUERY CHÍNH
    const query = `
      SELECT 
        h.id,
        h.name,
        h.address as location,
        h.price_per_night,
        h.rating_avg,
        h.review_count,
        h.max_guests,
        h.bedrooms,
        h.bathrooms,
        h.is_featured,
        c.name as category_name,
        u.full_name as host_name,
        (
          SELECT TOP 1 image_url 
          FROM Homestay_Images 
          WHERE homestay_id = h.id 
          ORDER BY is_primary DESC
        ) as primary_image,
        (
          SELECT COUNT(*) 
          FROM Favorites f 
          WHERE f.homestay_id = h.id 
          ${req.userId ? `AND f.user_id = @userId` : 'AND 1=0'}
        ) as is_favorite
      FROM Homestays h
      LEFT JOIN Categories c ON h.category_id = c.id
      LEFT JOIN Users u ON h.host_id = u.id
      WHERE ${whereConditions.join(' AND ')}
      ORDER BY h.is_featured DESC, h.rating_avg DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `;

    // COUNT QUERY - SỬ DỤNG CÙNG PARAMETERS
    const countQuery = `
      SELECT COUNT(*) as total
      FROM Homestays h
      WHERE ${whereConditions.join(' AND ')}
    `;

    console.log('Executing main query...');
    const homestaysResult = await request.query(query);
    
    console.log('Executing count query...');
    const countResult = await request.query(countQuery);

    const total = countResult.recordset[0].total;
    const totalPages = Math.ceil(total / limit);

    // Format response data
    const homestays = homestaysResult.recordset.map(homestay => ({
      ...homestay,
      is_featured: homestay.is_featured === true || homestay.is_featured === 1,
      rating_avg: parseFloat(homestay.rating_avg) || 0,
      review_count: homestay.review_count || 0,
      is_favorite: homestay.is_favorite > 0
    }));

    console.log(`✅ Successfully loaded ${homestays.length} homestays`);

    res.json({
      success: true,
      data: {
        homestays: homestays,
        pagination: {
          current: parseInt(page),
          total: totalPages,
          count: homestays.length,
          totalRecords: total
        }
      }
    });

  } catch (error) {
    console.error('❌ Get homestays error:', error.message);
    console.error('Error details:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server: ' + error.message
    });
  }
});
// Get single homestay
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();

    const homestayRequest = pool.request()
      .input('id', sql.Int, id);

    const homestayQuery = `
      SELECT 
        h.*,
        c.name as category_name,
        u.full_name as host_name,
        u.avatar as host_avatar,
        u.phone as host_phone
      FROM Homestays h
      LEFT JOIN Categories c ON h.category_id = c.id
      LEFT JOIN Users u ON h.host_id = u.id
      WHERE h.id = @id
    `;

    const imagesQuery = `
      SELECT image_url, is_primary 
      FROM Homestay_Images 
      WHERE homestay_id = @id 
      ORDER BY is_primary DESC
    `;

    const amenitiesQuery = `
      SELECT a.id, a.name, a.icon
      FROM Homestay_Amenities ha
      JOIN Amenities a ON ha.amenity_id = a.id
      WHERE ha.homestay_id = @id
    `;

    const reviewsQuery = `
      SELECT r.*, u.full_name, u.avatar
      FROM Reviews r
      JOIN Users u ON r.user_id = u.id
      WHERE r.homestay_id = @id
      ORDER BY r.created_at DESC
    `;

    const [homestayResult, imagesResult, amenitiesResult, reviewsResult] = await Promise.all([
      homestayRequest.query(homestayQuery),
      homestayRequest.query(imagesQuery),
      homestayRequest.query(amenitiesQuery),
      homestayRequest.query(reviewsQuery)
    ]);

    if (homestayResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Homestay không tồn tại'
      });
    }

    const homestay = homestayResult.recordset[0];
    homestay.images = imagesResult.recordset;
    homestay.amenities = amenitiesResult.recordset;
    homestay.reviews = reviewsResult.recordset;

    // Check if favorite for authenticated user
    if (req.userId) {
      const favoriteResult = await pool.request()
        .input('userId', sql.Int, req.userId)
        .input('homestayId', sql.Int, id)
        .query('SELECT 1 as is_favorite FROM Favorites WHERE user_id = @userId AND homestay_id = @homestayId');
      
      homestay.is_favorite = favoriteResult.recordset.length > 0;
    }

    res.json({
      success: true,
      data: { homestay }
    });

  } catch (error) {
    console.error('Get homestay error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

// Toggle favorite
router.post('/:id/favorite', protect, async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();

    // Check if already favorited
    const existing = await pool.request()
      .input('userId', sql.Int, req.userId)
      .input('homestayId', sql.Int, id)
      .query('SELECT 1 FROM Favorites WHERE user_id = @userId AND homestay_id = @homestayId');

    if (existing.recordset.length > 0) {
      // Remove favorite
      await pool.request()
        .input('userId', sql.Int, req.userId)
        .input('homestayId', sql.Int, id)
        .query('DELETE FROM Favorites WHERE user_id = @userId AND homestay_id = @homestayId');
      
      res.json({
        success: true,
        message: 'Đã xóa khỏi yêu thích',
        data: { is_favorite: false }
      });
    } else {
      // Add favorite
      await pool.request()
        .input('userId', sql.Int, req.userId)
        .input('homestayId', sql.Int, id)
        .query('INSERT INTO Favorites (user_id, homestay_id) VALUES (@userId, @homestayId)');
      
      res.json({
        success: true,
        message: 'Đã thêm vào yêu thích',
        data: { is_favorite: true }
      });
    }

  } catch (error) {
    console.error('Toggle favorite error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi server'
    });
  }
});

module.exports = router;