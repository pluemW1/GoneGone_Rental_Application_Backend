const {
    getAllReviews,
    getProviderReviews,
    createReview,
    updateReview,
    deleteReview,
    canReview
} = require('../controllers/reviews');
const Review = require('../models/Review');
const Rental = require('../models/Rental');

// จำลอง (Mock) โมเดลของ Mongoose
jest.mock('../models/Review');
jest.mock('../models/Rental');

// Helper Function: จำลอง Mongoose Query Chain สำหรับ .populate().select()
const mockQuery = (data, isError = false) => {
    const query = {
        populate: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis()
    };
    query.then = (resolve, reject) => (isError ? reject(data) : resolve(data));
    query.catch = (reject) => (isError ? reject(data) : query);
    // เพิ่ม .distinct สำหรับดักการเช็ค array ในฟังก์ชัน canReview
    query.distinct = jest.fn().mockImplementation(() => isError ? Promise.reject(data) : Promise.resolve(data));
    return query;
};

describe('Reviews Controller (Mock Version)', () => {
    let req, res;

    beforeEach(() => {
        req = { 
            user: { id: 'user123', role: 'user' }, 
            params: { providerId: 'prov1', reviewId: 'rev1' }, 
            body: {} 
        };
        res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => { jest.clearAllMocks(); });

    // ข้อมูลจำลองสำหรับ Review พื้นฐาน
    const getBaseReview = (overrides = {}) => ({
        _id: 'rev1',
        user: { toString: () => 'user123' },
        provider: 'prov1',
        rental: 'rent1',
        rating: 3,
        comment: 'Nice',
        save: jest.fn().mockResolvedValue(true),
        deleteOne: jest.fn().mockResolvedValue(true),
        populate: jest.fn().mockResolvedValue(true),
        ...overrides
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: getAllReviews (ดึงรีวิวทั้งหมดสำหรับแอดมิน)
    // -----------------------------------------------------
    describe('getAllReviews', () => {
        test('200 - Success: ดึงข้อมูลสำเร็จ', async () => {
            Review.find.mockReturnValue(mockQuery([{ _id: 'rev1' }]));
            await getAllReviews(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });
        test('500 - Error: มีข้อผิดพลาดในระบบ', async () => {
            Review.find.mockReturnValue(mockQuery(new Error('Crash'), true));
            await getAllReviews(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: getProviderReviews (ดึงรีวิวของ Provider นั้นๆ)
    // -----------------------------------------------------
    describe('getProviderReviews', () => {
        test('200 - Success: ดึงข้อมูลสำเร็จ', async () => {
            Review.find.mockReturnValue(mockQuery([{ _id: 'rev1' }]));
            await getProviderReviews(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });
        test('500 - Error: มีข้อผิดพลาดในระบบ', async () => {
            Review.find.mockReturnValue(mockQuery(new Error('Crash'), true));
            await getProviderReviews(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: createReview (การเขียนรีวิว)
    // -----------------------------------------------------
    describe('createReview', () => {
        test('400 - Missing rating: ไม่ได้ให้ดาว (rating)', async () => {
            req.body = { comment: 'Nice' };
            await createReview(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('403 - No completed rental found (with rentalId): ระบุใบจองมาแต่ใบจองนั้นยังไม่เสร็จสมบูรณ์', async () => {
            req.body = { rating: 5, rentalId: 'rent1' };
            Rental.findOne.mockResolvedValue(null);
            await createReview(req, res);
            expect(res.status).toHaveBeenCalledWith(403);
        });

        test('403 - No completed rental found (fallback to helper): ไม่เคยเช่ารถเจ้านี้เลย (ไม่ระบุ ID)', async () => {
            req.body = { rating: 5 }; 
            Rental.findOne.mockResolvedValue(null);
            await createReview(req, res);
            expect(res.status).toHaveBeenCalledWith(403);
        });

        test('400 - Already reviewed: เคยเขียนรีวิวให้ใบจองนี้ไปแล้ว', async () => {
            req.body = { rating: 5, rentalId: 'rent1' };
            Rental.findOne.mockResolvedValue({ _id: 'rent1' });
            Review.findOne.mockResolvedValue({ _id: 'rev1' }); // จำลองว่าเจอรีวิวเก่า
            await createReview(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('201 - Success: สร้างรีวิวสำเร็จ', async () => {
            req.body = { rating: 5 };
            Rental.findOne.mockResolvedValue({ _id: 'rent1' });
            Review.findOne.mockResolvedValue(null);
            Review.create.mockResolvedValue(getBaseReview());
            await createReview(req, res);
            expect(res.status).toHaveBeenCalledWith(201);
        });

        test('500 - Error: เกิดข้อผิดพลาดในระบบ', async () => {
            req.body = { rating: 5 };
            Rental.findOne.mockRejectedValue(new Error('Crash'));
            await createReview(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: updateReview (แก้ไขรีวิวเดิม)
    // -----------------------------------------------------
    describe('updateReview', () => {
        test('400 - Missing rating: ไม่ได้ระบุดาวที่จะอัปเดต', async () => {
            req.body = { comment: 'Nice' };
            await updateReview(req, res);
            expect(res.status).toHaveBeenCalledWith(400);
        });

        test('404 - Not found: หาตัวรีวิวไม่เจอ', async () => {
            req.body = { rating: 5 };
            Review.findById.mockResolvedValue(null);
            await updateReview(req, res);
            expect(res.status).toHaveBeenCalledWith(404);
        });

        test('401 - Not authorized: ไม่ใช่คนเขียนรีวิว จะแก้ไขไม่ได้', async () => {
            req.body = { rating: 5 };
            Review.findById.mockResolvedValue(getBaseReview({ user: { toString: () => 'otherUser' } }));
            await updateReview(req, res);
            expect(res.status).toHaveBeenCalledWith(401);
        });

        test('200 - Success with comment: อัปเดตดาวพร้อมคอมเมนต์สำเร็จ', async () => {
            req.body = { rating: 5, comment: 'New Comment' };
            Review.findById.mockResolvedValue(getBaseReview());
            await updateReview(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('200 - Success without comment: อัปเดตดาวอย่างเดียว (คอมเมนต์เป็นค่าว่าง)', async () => {
            req.body = { rating: 5 };
            Review.findById.mockResolvedValue(getBaseReview());
            await updateReview(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('500 - Error: เกิดข้อผิดพลาดในระบบ', async () => {
            req.body = { rating: 5 };
            Review.findById.mockRejectedValue(new Error('Crash'));
            await updateReview(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: deleteReview (ลบรีวิว)
    // -----------------------------------------------------
    describe('deleteReview', () => {
        test('404 - Not found: หารีวิวที่จะลบไม่เจอ', async () => {
            Review.findById.mockResolvedValue(null);
            await deleteReview(req, res);
            expect(res.status).toHaveBeenCalledWith(404);
        });

        test('401 - Not authorized: ไม่ใช่เจ้าของและไม่ใช่แอดมิน', async () => {
            Review.findById.mockResolvedValue(getBaseReview({ user: { toString: () => 'otherUser' } }));
            await deleteReview(req, res);
            expect(res.status).toHaveBeenCalledWith(401);
        });

        test('200 - Success (Admin): แอดมินสามารถลบรีวิวใครก็ได้', async () => {
            req.user.role = 'admin'; // กำหนดให้เป็นแอดมิน
            Review.findById.mockResolvedValue(getBaseReview({ user: { toString: () => 'otherUser' } }));
            await deleteReview(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('200 - Success (Owner): ผู้ใช้ลบรีวิวของตัวเอง', async () => {
            Review.findById.mockResolvedValue(getBaseReview());
            await deleteReview(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
        });

        test('500 - Error: เกิดข้อผิดพลาดในระบบ', async () => {
            Review.findById.mockRejectedValue(new Error('Crash'));
            await deleteReview(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    // -----------------------------------------------------
    // กลุ่มการทดสอบ: canReview (เช็คว่าผู้ใช้มีสิทธิ์รีวิวเจ้านี้ไหม)
    // -----------------------------------------------------
    describe('canReview', () => {
        // ใบจองจำลอง
        const mockRentals = [
            { _id: { toString: () => 'rent1' } },
            { _id: { toString: () => 'rent2' } }
        ];

        test('200 - Cannot review (0 rentals): ไม่เคยเช่าสำเร็จเลย ไม่มีสิทธิ์รีวิว', async () => {
            Rental.find.mockReturnValue(mockQuery([]));
            await canReview(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ 
                data: expect.objectContaining({ canReview: false }) 
            }));
        });

        test('200 - Can review (has rentals, no reviews): มีใบจองที่สำเร็จ และยังไม่ได้รีวิว (รีวิวได้)', async () => {
            Rental.find.mockReturnValue(mockQuery(mockRentals));
            Review.find.mockReturnValue(mockQuery([]));
            await canReview(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ 
                data: expect.objectContaining({ canReview: true, availableRentals: mockRentals }) 
            }));
        });

        test('200 - Cannot review (all reviewed): เช่ารถสำเร็จ แต่รีวิวครบทุกใบจองแล้ว (รีวิวเพิ่มไม่ได้)', async () => {
            Rental.find.mockReturnValue(mockQuery(mockRentals));
            // ส่งรายชื่อ ID กลับไปให้เหมือนหาเจอว่าถูกรีวิวไปหมดแล้ว
            Review.find.mockReturnValue(mockQuery([{ toString: () => 'rent1' }, { toString: () => 'rent2' }]));
            await canReview(req, res);
            expect(res.status).toHaveBeenCalledWith(200);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ 
                data: expect.objectContaining({ canReview: false, availableRentals: [] }) 
            }));
        });

        test('500 - Error: เกิดข้อผิดพลาดในระบบ', async () => {
            Rental.find.mockReturnValue(mockQuery(new Error('Crash'), true));
            await canReview(req, res);
            expect(res.status).toHaveBeenCalledWith(500);
        });
    });
});