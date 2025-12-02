const express = require('express');
const { protect } = require('../middlewares/auth');
const { getPool, sql } = require('../config/database');
const vietqrService = require('../services/vietqrService');

const router = express.Router();

// ==================== TẠO VIETQR CHO BOOKING (CHỈ CẦN 1 ROUTE GET) ====================
router.get('/generate-vietqr/:booking_id', protect, async (req, res) => {
  try {
    const { booking_id } = req.params;
    const pool = getPool();

    // Lấy thông tin booking + homestay + host
    const bookingResult = await pool.request()
      .input('booking_id', sql.Int, booking_id)
      .input('user_id', sql.Int, req.userId)
      .query(`
        SELECT 
          b.id, b.booking_code, b.total_price, b.homestay_id,
          h.name as homestay_name, h.host_id
        FROM Bookings b
        JOIN Homestays h ON b.homestay_id = h.id
        WHERE b.id = @booking_id AND b.user_id = @user_id
      `);

    if (bookingResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Booking không tồn tại hoặc không thuộc về bạn'
      });
    }

    const booking = bookingResult.recordset[0];

    // Lấy phương thức thanh toán chính của host
    const paymentResult = await pool.request()
      .input('host_id', sql.Int, booking.host_id)
      .query(`
        SELECT bank_code, bank_name, account_number, account_holder, qr_code_image
        FROM Host_Payment_Methods 
        WHERE host_id = @host_id AND is_active = 1
        ORDER BY is_primary DESC
      `);

    if (paymentResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Host chưa thiết lập phương thức nhận thanh toán'
      });
    }

    const hostPayment = paymentResult.recordset[0];

    // Nếu ngân hàng KHÔNG hỗ trợ VietQR tự động → trả về thông tin chuyển khoản thủ công
    if (!vietqrService.isBankSupported(hostPayment.bank_code)) {
      return res.status(200).json({
        success: true,
        data: {
          require_manual_transfer: true,
          message: `Ngân hàng ${hostPayment.bank_name || hostPayment.bank_code} chưa hỗ trợ quét QR tự động.`,
          manual_transfer: vietqrService.generateManualTransferInfo(hostPayment, booking)
        }
      });
    }

    // Tạo QR đúng chuẩn vietqr.io 2025
    const qrUrl = vietqrService.generateVietQRCodeUrlFromHostPayment(hostPayment, booking);

    const bankInfo = {
      bank_name: vietqrService.getBankName(hostPayment.bank_code),
      account_number: hostPayment.account_number,
      account_holder: hostPayment.account_holder,
      amount: Math.round(booking.total_price),
      description: vietqrService.formatDescription(`Thanh toán booking ${booking.booking_code}`),
      is_supported: true
    };

    res.json({
      success: true,
      data: {
        require_manual_transfer: false,
        qr_image_url: qrUrl, // Frontend chỉ cần <img src={qr_image_url} />
        bank_info: bankInfo,
        booking: {
          id: booking.id,
          booking_code: booking.booking_code,
          amount: booking.total_price,
          homestay_name: booking.homestay_name
        }
      }
    });

  } catch (error) {
    console.error('Generate VietQR error:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi hệ thống: ' + error.message
    });
  }
});

// ==================== XÁC NHẬN THANH TOÁN THỦ CÔNG ====================
router.post('/confirm-manual-payment', protect, async (req, res) => {
  try {
    const { booking_id, transaction_id, payment_proof } = req.body;
    
    const pool = getPool();
    
    const check = await pool.request()
      .input('booking_id', sql.Int, booking_id)
      .input('user_id', sql.Int, req.userId)
      .query('SELECT id, payment_status FROM Bookings WHERE id = @booking_id AND user_id = @user_id');

    if (check.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Booking không tồn tại' });
    }

    if (check.recordset[0].payment_status === 'paid') {
      return res.status(400).json({ success: false, message: 'Booking đã được thanh toán trước đó' });
    }

    await pool.request()
      .input('booking_id', sql.Int, booking_id)
      .input('payment_status', sql.NVarChar, 'pending_verification')
      .input('transaction_id', sql.NVarChar, transaction_id || null)
      .input('payment_proof', sql.NVarChar, payment_proof || null)
      .input('updated_at', sql.DateTime2, new Date())
      .query(`
        UPDATE Bookings 
        SET payment_status = @payment_status,
            transaction_id = @transaction_id,
            payment_proof = @payment_proof,
            updated_at = @updated_at
        WHERE id = @booking_id
      `);

    res.json({
      success: true,
      message: 'Đã gửi bằng chứng thanh toán. Host sẽ xác nhận trong vòng 24h.'
    });

  } catch (error) {
    console.error('Confirm manual payment error:', error);
    res.status(500).json({ success: false, message: 'Lỗi server' });
  }
});

// ==================== DANH SÁCH NGÂN HÀNG HỖ TRỢ ====================
router.get('/supported-banks', async (req, res) => {
  const rawBanks = vietqrService.getSupportedBanks();
  const banks = Object.keys(rawBanks).map(code => ({
    code,
    name: vietqrService.getBankName(code)
  }));

  res.json({
    success: true,
    data: { banks }
  });
});

// ==================== KIỂM TRA TRẠNG THÁI THANH TOÁN ====================
router.get('/:booking_id/status', protect, async (req, res) => {
  try {
    const { booking_id } = req.params;
    const pool = getPool();

    const result = await pool.request()
      .input('booking_id', sql.Int, booking_id)
      .input('user_id', sql.Int, req.userId)
      .query(`
        SELECT payment_status, transaction_id, status, payment_proof
        FROM Bookings 
        WHERE id = @booking_id AND user_id = @user_id
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Booking không tồn tại' });
    }

    const row = result.recordset[0];

    res.json({
      success: true,
      data: {
        payment_status: row.payment_status || 'pending',
        booking_status: row.status,
        transaction_id: row.transaction_id,
        payment_proof: row.payment_proof
      }
    });
  } catch (error) {
    console.error('Check status error:', error);
    res.status(500).json({ success: false, message: 'Lỗi server' });
  }
});

module.exports = router;