const {
    getQR,
    getPaymentStatus,
    webhookPayment,
    getReceipt,
    updatePaymentStatus,
    cancelRental
} = require('../controllers/payments');
const Rental = require('../models/Rental');
const Notification = require('../models/Notification');

// จำลอง (Mock) โมเดลของ Mongoose เพื่อไม่ให้มีการเชื่อมต่อกับ Database จริง
jest.mock('../models/Rental');
jest.mock('../models/Notification');

// Helper Function: จำลองการทำงานของ Mongoose Query Chain เช่น .populate().select() 
// เพื่อไม่ให้โค้ดใน Controller พังเวลาเรียกใช้ method ต่อกันยาวๆ
const mockQuery = (data, isError = false) => {
    const query = {
        populate: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockImplementation(() => isError ? Promise.reject(data) : Promise.resolve(data))
    };
    query.then = (resolve, reject) => (isError ? reject(data) : resolve(data));
    query.catch = (reject) => (isError ? reject(data) : query);
    return query;
};

describe('Payments Controller (Mock Version)', () => {
    let req, res;

    // สิ่งที่ต้องทำก่อนเริ่มรันแต่ละ Test Case: รีเซ็ต req, res และจำลอง Notification
    beforeEach(() => {
        req = { 
            user: { id: 'user123', _id: 'user123', role: 'user' }, 
            params: { id: 'rental123' }, 
            body: {} 
        };
        res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
        jest.spyOn(console, 'error').mockImplementation(() => {}); // ซ่อน Error log ในหน้าคอนโซล
        Notification.create.mockResolvedValue({});
        Rental.findByIdAndUpdate = jest.fn().mockResolvedValue({});
    });

    afterEach(() => { jest.clearAllMocks(); });

    // สร้างข้อมูลเช่า (Rental) จำลองแบบมี Default values ป้องกันการเกิด error 500 เวลา controller เรียกใช้ property
    const getBaseRental = (overrides = {}) => ({
        _id: { toString: () => 'rental123' },
        id: 'rental123',
        user: { toString: () => 'user123', _id: 'user123' },
        provider: { toString: () => 'prov123', _id: 'prov123' },
        car: 'car123',
        paymentStatus: 'pending',
        refundStatus: 'none',
        totalAmount: 1000,
        rentalDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
        save: jest.fn().mockResolvedValue(true),
        ...overrides
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: getQR (การขอ QR Code เพื่อชำระเงิน)
    // -----------------------------------------------------
    describe('getQR', () => {
        test('404 - Rental not found: หาใบจองไม่เจอ', async () => {
            Rental.findById.mockReturnValue(mockQuery(null));
            await getQR(req, res);
            expect(res.status).toHaveBeenCalledWith(404);
        });

        test('401 - Not authorized: ผู้ใช้ไม่ใช่เจ้าของใบจอง', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ user: { toString: () => 'otherUser' } })));
            await getQR(req, res);
            expect(res.status).toHaveBeenCalledWith(401);
        });

        test('400 - Not pending payment: ใบจองนี้จ่ายเงินไปแล้ว', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ paymentStatus: 'paid' })));
            await getQR(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('200 - Success: ขอ QR Code สำเร็จ', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental()));
            await getQR(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('500 - Internal error: เกิดข้อผิดพลาดในระบบ', async () => {
            Rental.findById.mockReturnValue(mockQuery(new Error('Crash'), true));
            await getQR(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: getPaymentStatus (ตรวจสอบสถานะการจ่ายเงิน)
    // -----------------------------------------------------
    describe('getPaymentStatus', () => {
        test('404 - Rental not found: หาใบจองไม่เจอ', async () => {
            Rental.findById.mockReturnValue(mockQuery(null));
            await getPaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(404);
        });

        test('401 - Not authorized: ไม่ใช่เจ้าของใบจอง', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ user: { toString: () => 'otherUser' } })));
            await getPaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(401);
        });

        test('200 - Success: คืนค่าสถานะได้ถูกต้อง', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental()));
            await getPaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('500 - Internal error: เกิดข้อผิดพลาดในระบบ', async () => {
            Rental.findById.mockReturnValue(mockQuery(new Error('Crash'), true));
            await getPaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: webhookPayment (รับการแจ้งเตือนจากธนาคารจำลอง)
    // -----------------------------------------------------
    describe('webhookPayment', () => {
        test('400 - Missing payload: ข้อมูลที่ส่งมาไม่ครบหรือสถานะไม่ใช่ paid', async () => {
            req.body = { ref: '', status: 'pending' };
            await webhookPayment(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('404 - Rental not found: อ้างอิง ID ใบจองที่ไม่มีในระบบ', async () => {
            req.body = { ref: '123', status: 'paid' };
            Rental.findById.mockResolvedValue(null);
            await webhookPayment(req, res);
            expect(res.status).toHaveBeenCalledWith(404);
        });

        test('400 - Already paid: ใบจองนี้จ่ายเงินไปเรียบร้อยแล้ว', async () => {
            req.body = { ref: '123', status: 'paid' };
            Rental.findById.mockResolvedValue(getBaseRental({ paymentStatus: 'paid' }));
            await webhookPayment(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('200 - Success: อัปเดตการจ่ายเงินสำเร็จ', async () => {
            req.body = { ref: '123', status: 'paid' };
            Rental.findById.mockResolvedValue(getBaseRental());
            await webhookPayment(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('500 - Internal error: เกิดข้อผิดพลาดในระบบ', async () => {
            req.body = { ref: '123', status: 'paid' };
            Rental.findById.mockRejectedValue(new Error('Crash'));
            await webhookPayment(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: getReceipt (ขอดูใบเสร็จ)
    // -----------------------------------------------------
    describe('getReceipt', () => {
        test('404 - Rental not found: หาใบจองไม่เจอ', async () => {
            Rental.findById.mockReturnValue(mockQuery(null));
            await getReceipt(req, res);
            expect(res.status).toHaveBeenCalledWith(404);
        });

        test('401 - Not authorized (object user): ไม่ใช่เจ้าของใบจอง (กรณี user เป็น object)', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ user: { _id: { toString: () => 'otherUser' } } })));
            await getReceipt(req, res);
            expect(res.status).toHaveBeenCalledWith(401);
        });

        test('401 - Not authorized (string user): ไม่ใช่เจ้าของใบจอง (กรณี user เป็น string)', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ user: 'otherUserString' })));
            await getReceipt(req, res);
            expect(res.status).toHaveBeenCalledWith(401);
        });

        test('200 - Success for admin: แอดมินสามารถดูใบเสร็จของใครก็ได้', async () => {
            req.user.role = 'admin';
            req.user.id = 'admin123';
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ user: 'otherUser', paymentStatus: 'paid' })));
            await getReceipt(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('400 - Not paid: ยังไม่จ่ายเงิน จึงดูใบเสร็จไม่ได้', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ paymentStatus: 'pending' })));
            await getReceipt(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('200 - Success: ดูใบเสร็จได้สำเร็จ', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ paymentStatus: 'paid' })));
            await getReceipt(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('500 - Internal error: เกิดข้อผิดพลาดในระบบ', async () => {
            Rental.findById.mockReturnValue(mockQuery(new Error('Crash'), true));
            await getReceipt(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: updatePaymentStatus (แอดมินอัปเดตสถานะเงิน/คืนเงินด้วยตัวเอง)
    // -----------------------------------------------------
    describe('updatePaymentStatus', () => {
        beforeEach(() => { req.user.role = 'admin'; }); // จำลองให้เป็นแอดมิน

        test('404 - Rental not found: หาใบจองไม่เจอ', async () => {
            Rental.findById.mockReturnValue(mockQuery(null));
            await updatePaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(404);
        });

        test('200 - Update paymentStatus to paid: ปรับสถานะเป็นจ่ายแล้ว (ยังไม่มีเวลาจ่าย)', async () => {
            req.body = { paymentStatus: 'paid' };
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ paidAt: null })));
            await updatePaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('200 - Update paymentStatus to paid: ปรับสถานะเป็นจ่ายแล้ว (มีเวลาจ่ายอยู่แล้ว)', async () => {
            req.body = { paymentStatus: 'paid' };
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ paidAt: new Date() })));
            await updatePaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('200 - Update refundStatus to completed: แอดมินยืนยันการคืนเงินเสร็จสิ้น', async () => {
            req.body = { refundStatus: 'completed' };
            Rental.findById.mockReturnValue(mockQuery(getBaseRental()));
            await updatePaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('200 - Update refundStatus to requested: แอดมินปรับสถานะกำลังรอคืนเงิน', async () => {
            req.body = { refundStatus: 'requested' };
            Rental.findById.mockReturnValue(mockQuery(getBaseRental()));
            await updatePaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });
        
        test('200 - Update with no valid status fields: ไม่มีการส่งสถานะมาอัปเดต', async () => {
            req.body = {};
            Rental.findById.mockReturnValue(mockQuery(getBaseRental()));
            await updatePaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('500 - Internal error: เกิดข้อผิดพลาดในระบบ', async () => {
            Rental.findById.mockReturnValue(mockQuery(new Error('Crash'), true));
            await updatePaymentStatus(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: cancelRental (ลูกค้ายกเลิกการเช่า)
    // -----------------------------------------------------
    describe('cancelRental', () => {
        test('404 - Rental not found: หาใบจองไม่เจอ', async () => {
            Rental.findById.mockReturnValue(mockQuery(null));
            await cancelRental(req, res);
            expect(res.status).toHaveBeenCalledWith(404);
        });

        test('401 - Not authorized: ไม่ใช่เจ้าของใบจองมายกเลิกเอง', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ user: { toString: () => 'otherUser' } })));
            await cancelRental(req, res);
            expect(res.status).toHaveBeenCalledWith(401);
        });

        test('400 - Already refunded: ใบจองนี้ถูกคืนเงินไปแล้ว', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ paymentStatus: 'refunded' })));
            await cancelRental(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('400 - Less than 3 days: ยกเลิกกะทันหันเกินไป (น้อยกว่า 3 วันก่อนรับรถ)', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental({ 
                rentalDate: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000) 
            })));
            await cancelRental(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('200 - Success: ยกเลิกใบจองได้สำเร็จตามเงื่อนไขเวลา', async () => {
            Rental.findById.mockReturnValue(mockQuery(getBaseRental()));
            await cancelRental(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('500 - Internal error: เกิดข้อผิดพลาดในระบบ', async () => {
            Rental.findById.mockReturnValue(mockQuery(new Error('Crash'), true));
            await cancelRental(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });
});