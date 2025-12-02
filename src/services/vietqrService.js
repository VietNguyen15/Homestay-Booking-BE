class VietQRService {
  // Tạo dữ liệu VietQR từ payment của Host - FIXED
  generateVietQRFromHostPayment(hostPayment, booking) {
    const amount = Math.round(booking.total_price);

    return {
      bank: hostPayment.bank_code,
      account: hostPayment.account_number,
      amount: amount,
      desc: this.formatDescription(`Thanh toán booking ${booking.booking_code}`),
      template: 'compact2',
      accountName: this.formatAccountName(hostPayment.account_holder),
    };
  }

  // Tạo URL ảnh QR VietQR - FIXED
 generateVietQRCodeUrlFromHostPayment(hostPayment, booking) {
  const amount = Math.round(booking.total_price);
  const bin = this.getBankCode(hostPayment.bank_code); // ← quan trọng: lấy mã BIN 6 số
  const accountNo = hostPayment.account_number;
  const accountName = this.formatAccountName(hostPayment.account_holder);
  const desc = this.formatDescription(`Thanh toán booking ${booking.booking_code}`);

  // Nếu ngân hàng không hỗ trợ → vẫn cố tạo (một số ngân hàng vẫn quét được nếu có BIN đúng)
  // Nhưng tốt nhất nên kiểm tra trước
  if (!bin || bin.length !== 6) {
    throw new Error(`Ngân hàng ${hostPayment.bank_code} chưa được hỗ trợ VietQR`);
  }

  const params = new URLSearchParams({
    amount: amount,
    addInfo: desc,
    accountName: accountName
    // không cần truyền template, acqId, accountNo ở đây nữa
  });

  return `https://img.vietqr.io/image/${bin}-${accountNo}-compact2.png?${params.toString()}`;
}

  // Format tên chủ tài khoản (bỏ dấu, viết hoa)
  formatAccountName(name) {
    return name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // Bỏ dấu
      .toUpperCase()
      .replace(/[^A-Z\s]/g, '') // Chỉ giữ chữ cái và khoảng trắng
      .trim();
  }

  // Format mô tả (giới hạn ký tự)
  formatDescription(desc) {
    return desc
      .substring(0, 50) // Giới hạn 50 ký tự
      .replace(/[^a-zA-Z0-9\s]/g, '') // Bỏ ký tự đặc biệt
      .trim();
  }

  // Danh sách ngân hàng VN được VietQR hỗ trợ
  getSupportedBanks() {
  return {
    'VCB': '970436',
    'BIDV': '970418',
    'MB': '970422',
    'TCB': '970407',
    'VPB': '970432',
    'ACB': '970416',
    'VIB': '970441',
    'TPB': '970423',
    'HDB': '970437',
    'MSB': '970426',
    'OCB': '970448',
    'SHB': '970443',
    'STB': '970403',
    'EIB': '970431',
    'LPB': '970449',
    'SEA': '970440',
    'ABB': '970425',
    'NAB': '970428',
    'BAB': '970409',
    'PGB': '970430',
    'CBB': '970444',
    'IVB': '970434',
    'NCB': '970419',
    'VAB': '970427',
    // Thêm mới/hot 2024-2025
    'CAKE': '970471',    // Cake by VPBank
    'Ubank': '970458',   // Ubank by VPBank
    'TIMO': '970456',    // Timo by BVBank
    'VNPT': '970468',    // VNPT Pay
    'MOMO': '970466',    // MoMo (nếu cần)
  };
}

  // Lấy mã ngân hàng theo chuẩn VietQR
  getBankCode(bankCode) {
    const supportedBanks = this.getSupportedBanks();
    return supportedBanks[bankCode] || bankCode;
  }

  // Kiểm tra ngân hàng có được hỗ trợ không
  isBankSupported(bankCode) {
    const supportedBanks = this.getSupportedBanks();
    return !!supportedBanks[bankCode];
  }

  getBankName(bankCode) {
    const banks = {
      'VCB': 'Vietcombank',
      'BIDV': 'BIDV',
      'VIB': 'VIB',
      'ACB': 'ACB',
      'MB': 'MB Bank',
      'TCB': 'Techcombank',
      'VPB': 'VPBank',
      'MSB': 'MSB',
      'HDB': 'HDBank',
      'TPB': 'TPBank',
      'SCB': 'SCB',
      'OCB': 'OCB',
      'SHB': 'SHB',
      'EIB': 'Eximbank',
      'STB': 'Sacombank',
    };
    return banks[bankCode] || bankCode;
  }

  // Tạo thông tin chuyển khoản thủ công
  generateManualTransferInfo(hostPayment, booking) {
    const amount = Math.round(booking.total_price);
    
    return {
      bank_name: this.getBankName(hostPayment.bank_code),
      bank_code: hostPayment.bank_code,
      account_number: hostPayment.account_number,
      account_holder: hostPayment.account_holder,
      amount: amount,
      description: `THANH TOAN BOOKING ${booking.booking_code}`,
      is_supported: this.isBankSupported(hostPayment.bank_code)
    };
  }
}

module.exports = new VietQRService();