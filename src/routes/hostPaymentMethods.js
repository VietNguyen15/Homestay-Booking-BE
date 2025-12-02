const express = require('express');
const { protect } = require('../middlewares/auth');
const { getPool, sql } = require('../config/database');
const vietqrService = require('../services/vietqrService');

const router = express.Router();

// Middleware kiểm tra là host hoặc admin
const requireHost = async (req, res, next) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('userId', sql.Int, req.userId)
      .query('SELECT role FROM Users WHERE id = @userId');
    
    if (!result.recordset.length || !['host', 'admin'].includes(result.recordset[0].role)) {
      return res.status(403).json({ success: false, message: 'Không có quyền truy cập' });
    }
    next();
  } catch (error) {
    res.status(500).json({ success: false, message: 'Lỗi server' });
  }
};

// LẤY DANH SÁCH PHƯƠNG THỨC THANH TOÁN
router.get('/', protect, requireHost, async (req, res) => {
  try {
    const pool = getPool();
    const result = await pool.request()
      .input('host_id', sql.Int, req.userId)
      .query(`
        SELECT 
          id, bank_code, bank_name, account_number, account_holder,
          qr_code_image, is_active, is_primary, created_at, updated_at
        FROM Host_Payment_Methods 
        WHERE host_id = @host_id
        ORDER BY is_primary DESC, created_at DESC
      `);

    res.json({
      success: true,
      data: { payment_methods: result.recordset }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Lỗi server' });
  }
});

// THÊM MỚI
router.post('/', protect, requireHost, async (req, res) => {
  try {
    const { bank_code, bank_name, account_number, account_holder, is_primary = false } = req.body;

    if (!bank_code || !bank_name || !account_number || !account_holder) {
      return res.status(400).json({ success: false, message: 'Vui lòng điền đầy đủ thông tin' });
    }

    const pool = getPool();

    if (is_primary) {
      await pool.request()
        .input('host_id', sql.Int, req.userId)
        .query(`UPDATE Host_Payment_Methods SET is_primary = 0 WHERE host_id = @host_id`);
    }

    const bin = vietqrService.getBankCode(bank_code);
    const accountNameFormatted = vietqrService.formatAccountName(account_holder);
    const addInfo = 'Thanh toan homestay';

    const staticQrUrl = bin 
      ? `https://img.vietqr.io/image/${bin}-${account_number}-compact2.png?accountName=${encodeURIComponent(accountNameFormatted)}&addInfo=${encodeURIComponent(addInfo)}`
      : null;

    const result = await pool.request()
      .input('host_id', sql.Int, req.userId)
      .input('bank_code', sql.NVarChar, bank_code)
      .input('bank_name', sql.NVarChar, bank_name)
      .input('account_number', sql.NVarChar, account_number)
      .input('account_holder', sql.NVarChar, account_holder)
      .input('qr_code_image', sql.NVarChar, staticQrUrl || '')
      .input('is_primary', sql.Bit, is_primary ? 1 : 0)
      .input('is_active', sql.Bit, 1)
      .query(`
        INSERT INTO Host_Payment_Methods 
          (host_id, bank_code, bank_name, account_number, account_holder, qr_code_image, is_primary, is_active)
        OUTPUT INSERTED.*
        VALUES 
          (@host_id, @bank_code, @bank_name, @account_number, @account_holder, @qr_code_image, @is_primary, @is_active)
      `);

    res.status(201).json({
      success: true,
      message: 'Thêm phương thức thanh toán thành công',
      data: { payment_method: result.recordset[0] }
    });

  } catch (error) {
    console.error('Add payment method error:', error);
    res.status(500).json({ success: false, message: 'Lỗi server' });
  }
});

// CẬP NHẬT
router.put('/:id', protect, requireHost, async (req, res) => {
  try {
    const { id } = req.params;
    const { bank_code, bank_name, account_number, account_holder, is_primary = false } = req.body;

    const pool = getPool();

    // Kiểm tra quyền sở hữu
    const check = await pool.request()
      .input('id', sql.Int, id)
      .input('host_id', sql.Int, req.userId)
      .query('SELECT id FROM Host_Payment_Methods WHERE id = @id AND host_id = @host_id');

    if (check.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phương thức thanh toán' });
    }

    if (is_primary) {
      await pool.request()
        .input('host_id', sql.Int, req.userId)
        .query(`UPDATE Host_Payment_Methods SET is_primary = 0 WHERE host_id = @host_id`);
    }

    const bin = vietqrService.getBankCode(bank_code);
    const accountNameFormatted = vietqrService.formatAccountName(account_holder);
    const staticQrUrl = bin 
      ? `https://img.vietqr.io/image/${bin}-${account_number}-compact2.png?accountName=${encodeURIComponent(accountNameFormatted)}&addInfo=Thanh%20toan%20homestay`
      : '';

    await pool.request()
      .input('id', sql.Int, id)
      .input('bank_code', sql.NVarChar, bank_code)
      .input('bank_name', sql.NVarChar, bank_name)
      .input('account_number', sql.NVarChar, account_number)
      .input('account_holder', sql.NVarChar, account_holder)
      .input('qr_code_image', sql.NVarChar, staticQrUrl)
      .input('is_primary', sql.Bit, is_primary ? 1 : 0)
      .input('updated_at', sql.DateTime2, new Date())
      .query(`
        UPDATE Host_Payment_Methods 
        SET bank_code = @bank_code,
            bank_name = @bank_name,
            account_number = @account_number,
            account_holder = @account_holder,
            qr_code_image = @qr_code_image,
            is_primary = @is_primary,
            updated_at = @updated_at
        WHERE id = @id
      `);

    res.json({
      success: true,
      message: 'Cập nhật thành công'
    });

  } catch (error) {
    console.error('Update payment method error:', error);
    res.status(500).json({ success: false, message: 'Lỗi server' });
  }
});

// XÓA (không cho xóa cái primary)
router.delete('/:id', protect, requireHost, async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();

    const check = await pool.request()
      .input('id', sql.Int, id)
      .input('host_id', sql.Int, req.userId)
      .query('SELECT is_primary FROM Host_Payment_Methods WHERE id = @id AND host_id = @host_id');

    if (check.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy' });
    }

    if (check.recordset[0].is_primary) {
      return res.status(400).json({ success: false, message: 'Không thể xóa phương thức chính. Hãy chọn phương thức khác làm chính trước.' });
    }

    await pool.request()
      .input('id', sql.Int, id)
      .query('DELETE FROM Host_Payment_Methods WHERE id = @id');

    res.json({ success: true, message: 'Đã xóa thành công' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Lỗi server' });
  }
});

// ĐẶT LÀM PHƯƠNG THỨC CHÍNH
router.patch('/:id/set-primary', protect, requireHost, async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();

    const check = await pool.request()
      .input('id', sql.Int, id)
      .input('host_id', sql.Int, req.userId)
      .query('SELECT id FROM Host_Payment_Methods WHERE id = @id AND host_id = @host_id');

    if (check.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy' });
    }

    await pool.request()
      .input('host_id', sql.Int, req.userId)
      .query('UPDATE Host_Payment_Methods SET is_primary = 0 WHERE host_id = @host_id');

    await pool.request()
      .input('id', sql.Int, id)
      .query('UPDATE Host_Payment_Methods SET is_primary = 1 WHERE id = @id');

    res.json({ success: true, message: 'Đã đặt làm phương thức chính' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'Lỗi server' });
  }
});

module.exports = router;